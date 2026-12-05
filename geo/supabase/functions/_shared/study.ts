// Monta o estudo de ponto: geocodifica, consulta a base (CNEFE/Censo), OSM,
// TomTom e Google Places, junta os concorrentes e calcula a nota.
// Sem dependência de Deno: rede e banco entram por `deps` (testável).

import {
  classifyCompetitor,
  normalizeName,
  scoreStudy,
  type CompetitorClass,
  type Feedback,
  type RoadClass,
  type StudyScore,
} from "./score.ts";

export interface StudyRequest {
  addresses: ({ text: string } | { lat: number; lng: number })[];
  radius: number;
  /** cidade digitada no formulário, ajuda o geocodificador */
  city?: string;
}

export interface AreaPlace {
  id: number;
  kind: "lavanderia" | "ensino" | "superior" | "saude";
  name: string | null;
  source_id: string;
  lat: number;
  lng: number;
  dist_m: number;
}

export interface AreaRow {
  households: number;
  houses: number;
  apartments: number;
  pop_est: number;
  cells: number;
  municipalities: number[];
  nearest_municipality: number | null;
  nearest_km: number | null;
  places: AreaPlace[];
}

export interface CityRow {
  code: number;
  name: string;
  uf: string;
  households: number;
  apartments: number;
  cell_households_median: number;
  cell_households_p90: number;
}

export interface SourceRow {
  id: string;
  name: string;
  publisher: string;
  url: string;
  license: string;
  ref_date: string | null;
  loaded_at: string | null;
}

export type CnefeGeocode =
  | { status: "ok"; lat: number; lng: number; number: number; street: string; similarity: number; city: string; uf: string }
  | { status: "cidade_sem_dados" | "rua_nao_encontrada" };

export interface StudyDeps {
  fetch: typeof fetch;
  /** geocodificador pelo endereço do CNEFE (rua parecida + número mais próximo) */
  geocodeCnefe?(city: string, uf: string | null, street: string, number: number | null): Promise<CnefeGeocode>;
  studyArea(lat: number, lng: number, radius: number): Promise<AreaRow>;
  municipality(code: number): Promise<CityRow | null>;
  feedback(keys: string[]): Promise<Record<string, Feedback>>;
  sources(ids: string[]): Promise<SourceRow[]>;
  cacheGet(key: string): Promise<unknown | null>;
  cacheSet(key: string, payload: unknown, ttlSeconds: number): Promise<void>;
  env: { tomtomKey?: string; googleKey?: string };
  sleep?: (ms: number) => Promise<void>;
}

export interface Competitor {
  key: string;
  name: string;
  lat: number;
  lng: number;
  dist_m: number;
  class: CompetitorClass;
  sources: string[];
  reviews: number | null;
  rating: number | null;
}

export type AddressStatus = "ok" | "endereco_nao_encontrado" | "municipio_sem_dados";

export interface AddressResult {
  input: string;
  status: AddressStatus;
  location: { lat: number; lng: number; label: string } | null;
  city: { code: number; name: string; uf: string } | null;
  score: StudyScore | null;
  area: { households: number; houses: number; apartments: number; pop_est: number } | null;
  competitors: Competitor[];
  movement: { roadClass: RoadClass; roadName: string | null; magnets: number; congestion: number | null } | null;
  students: { superior: number; schools: number } | null;
  points: { kind: "ensino" | "superior"; name: string | null; lat: number; lng: number }[];
  warnings: string[];
  sources: SourceRow[];
}

const DAY = 86_400;
const NO_DATA_KM = 1.5;
const USER_AGENT = "SuaLavanderia3D-Geolocalizador/1.0";

const EXTERNAL_SOURCES: Record<string, SourceRow> = {
  osm: { id: "osm", name: "OpenStreetMap (Overpass API)", publisher: "Colaboradores do OpenStreetMap", url: "https://www.openstreetmap.org/copyright", license: "ODbL", ref_date: null, loaded_at: null },
  nominatim: { id: "nominatim", name: "Nominatim (geocodificação)", publisher: "OpenStreetMap", url: "https://nominatim.org", license: "ODbL", ref_date: null, loaded_at: null },
  tomtom_flow: { id: "tomtom_flow", name: "TomTom Traffic Flow", publisher: "TomTom", url: "https://developer.tomtom.com/traffic-api", license: "Termos TomTom", ref_date: null, loaded_at: null },
  google_places: { id: "google_places", name: "Google Places", publisher: "Google", url: "https://developers.google.com/maps/documentation/places/web-service", license: "Termos Google Maps Platform", ref_date: null, loaded_at: null },
};

export function validateRequest(body: unknown): string | null {
  const b = body as Partial<StudyRequest> | null;
  if (!b || !Array.isArray(b.addresses) || b.addresses.length < 1 || b.addresses.length > 3) return "Informe de 1 a 3 endereços.";
  if (b.radius !== 500 && b.radius !== 1000) return "O raio deve ser 500 ou 1000 metros.";
  if (b.city !== undefined && (typeof b.city !== "string" || b.city.length > 100)) return "Cidade inválida.";
  for (const a of b.addresses) {
    if (a && "text" in a) {
      if (typeof a.text !== "string" || !a.text.trim()) return "Endereço vazio.";
      if (a.text.length > 300) return "Endereço muito longo.";
    } else if (!a || typeof (a as { lat: unknown }).lat !== "number" || typeof (a as { lng: unknown }).lng !== "number") {
      return "Endereço inválido.";
    } else if (Math.abs((a as { lat: number }).lat) > 90 || Math.abs((a as { lng: number }).lng) > 180) {
      return "Coordenada inválida.";
    }
  }
  return null;
}

export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function placeKey(name: string, lat: number, lng: number): string {
  return `${normalizeName(name)}@${lat.toFixed(4)},${lng.toFixed(4)}`;
}

const GENERIC = new Set(["lavanderia", "lavanderias", "lav", "de", "da", "do", "das", "dos", "e", "&", "ltda", "me"]);
function tokens(name: string): string[] {
  return normalizeName(name).split(/[^a-z0-9&]+/).filter((t) => t && !GENERIC.has(t));
}
function sameBusiness(a: { name: string; lat: number; lng: number }, b: { name: string; lat: number; lng: number }): boolean {
  const d = distanceM(a, b);
  if (d < 25) return true;
  if (d >= 60) return false;
  const ta = tokens(a.name);
  const tb = tokens(b.name);
  if (ta.length === 0 || tb.length === 0) return true;
  return ta.some((t) => tb.includes(t));
}

async function cached<T>(deps: StudyDeps, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = await deps.cacheGet(key);
  if (hit !== null && hit !== undefined) return hit as T;
  const value = await load();
  await deps.cacheSet(key, value, ttl);
  return value;
}

async function getJson(deps: StudyDeps, url: string, init?: RequestInit): Promise<unknown> {
  const res = await deps.fetch(url, init);
  if (!res.ok) throw new Error(`${url.split("?")[0]} respondeu ${res.status}`);
  return res.json();
}

const ABBREV: Record<string, string> = {
  av: "avenida", avda: "avenida", r: "rua", al: "alameda", tv: "travessa", trav: "travessa", pc: "praca", pca: "praca",
  rod: "rodovia", est: "estrada", pres: "presidente", dr: "doutor", prof: "professor", profa: "professora",
  cel: "coronel", gen: "general", mal: "marechal", eng: "engenheiro", sen: "senador", dep: "deputado",
  gov: "governador", sta: "santa", sto: "santo", n: "", no: "", nº: "",
};
const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));

function normalizeStreet(s: string): string {
  return normalizeName(s.replace(/\./g, " "))
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w in ABBREV ? ABBREV[w] : w))
    .filter(Boolean)
    .join(" ");
}

function splitCity(raw: string): { city: string | null; uf: string | null } {
  const m = raw.trim().match(/^(.*?)(?:\s*[-/,]\s*([A-Za-z]{2}))?\s*$/);
  const uf = m?.[2]?.toUpperCase() ?? null;
  const city = normalizeName((uf && UFS.has(uf) ? m![1] : raw).replace(/[^\p{L}\s]/gu, " ")).replace(/\s+/g, " ").trim();
  return { city: city || null, uf: uf && UFS.has(uf) ? uf : null };
}

/** "Av. Pres. Castelo Branco, 1000 - Centro, Rio Preto/SP" → rua, número, cidade, UF. */
export function parseAddress(text: string, cityField?: string): { street: string; number: number | null; city: string | null; uf: string | null } {
  const m = text.match(/^(.*?)[,\s]+(?:n[º°o.]?\s*)?(\d{1,6})\b(.*)$/i);
  const streetRaw = m ? m[1] : text.split(/[,-]/)[0];
  const number = m ? Number(m[2]) : null;
  let place = cityField ? splitCity(cityField) : { city: null as string | null, uf: null as string | null };
  if (!place.city && m) {
    const tail = m[3].split(",").map((s) => s.trim()).filter(Boolean);
    if (tail.length) place = splitCity(tail[tail.length - 1]);
  }
  return { street: normalizeStreet(streetRaw), number, city: place.city, uf: place.uf };
}

async function geocodeByCnefe(deps: StudyDeps, text: string, city?: string): Promise<{ lat: number; lng: number; label: string; note?: string } | null> {
  if (!deps.geocodeCnefe) return null;
  const a = parseAddress(text, city);
  if (!a.city || a.street.length < 3) return null;
  const r = await deps.geocodeCnefe(a.city, a.uf, a.street, a.number);
  if (r.status !== "ok") return null;
  const note = a.number !== null && Math.abs(r.number - a.number) > 10 ? `Número ${a.number} não está no cadastro do IBGE; número mais próximo encontrado: ${r.number}.` : undefined;
  return { lat: r.lat, lng: r.lng, label: `${r.street}, ${r.number} · ${r.city}/${r.uf}`, note };
}

async function geocode(deps: StudyDeps, text: string, city?: string): Promise<{ lat: number; lng: number; label: string } | null> {
  const q = city && !normalizeName(text).includes(normalizeName(city)) ? `${text}, ${city}` : text;
  return cached(deps, `geo:${normalizeName(q)}`, 30 * DAY, async () => {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=br&limit=1&q=${encodeURIComponent(q)}`;
    const rows = (await getJson(deps, url, { headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR" } })) as {
      lat: string;
      lon: string;
      display_name: string;
    }[];
    const r = rows[0];
    return r ? { lat: Number(r.lat), lng: Number(r.lon), label: r.display_name } : null;
  });
}

/** Servidores públicos do Overpass, em ordem; o próximo entra se um falhar ou demorar. */
const OVERPASS_SERVERS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];

const ROAD_RANK: RoadClass[] = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service"];

interface OsmResult {
  roadClass: RoadClass;
  roadName: string | null;
  magnets: number;
  laundries: { name: string; lat: number; lng: number }[];
}

async function overpass(deps: StudyDeps, lat: number, lng: number, radius: number): Promise<OsmResult> {
  return cached(deps, `osm:${lat.toFixed(4)},${lng.toFixed(4)}:${radius}`, 30 * DAY, async () => {
    const q = `[out:json][timeout:25];
(way(around:40,${lat},${lng})[highway~"^(${ROAD_RANK.join("|")})$"];)->.r;
.r out tags;
(
  nwr(around:${radius},${lat},${lng})[shop~"^(supermarket|convenience|bakery|mall|department_store)$"];
  nwr(around:${radius},${lat},${lng})[amenity~"^(pharmacy|marketplace)$"];
  nwr(around:${radius},${lat},${lng})[leisure="fitness_centre"];
  nwr(around:${radius},${lat},${lng})[shop="laundry"];
);
out tags center;`;
    let data: unknown = null;
    let lastErr: unknown = null;
    for (const server of OVERPASS_SERVERS) {
      try {
        data = await getJson(deps, server, {
          method: "POST",
          headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
          body: "data=" + encodeURIComponent(q),
          signal: AbortSignal.timeout(20_000),
        });
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!data) throw lastErr ?? new Error("Overpass indisponível");
    const parsed = data as { elements: { type: string; tags?: Record<string, string>; lat?: number; lon?: number; center?: { lat: number; lon: number } }[] };
    let best = ROAD_RANK.length;
    let roadName: string | null = null;
    let magnets = 0;
    const laundries: OsmResult["laundries"] = [];
    for (const el of parsed.elements ?? []) {
      const t = el.tags ?? {};
      if (t.highway) {
        const rank = ROAD_RANK.indexOf(t.highway as RoadClass);
        if (rank >= 0 && rank < best) {
          best = rank;
          roadName = t.name ?? null;
        }
      } else if (t.shop === "laundry") {
        const p = el.center ?? (el.lat !== undefined && el.lon !== undefined ? { lat: el.lat, lon: el.lon } : null);
        if (p) laundries.push({ name: t.name ?? "Lavanderia", lat: p.lat, lng: p.lon });
      } else {
        magnets++;
      }
    }
    return { roadClass: best < ROAD_RANK.length ? ROAD_RANK[best] : "other", roadName, magnets, laundries };
  });
}

async function tomtom(deps: StudyDeps, lat: number, lng: number): Promise<number | null> {
  const key = deps.env.tomtomKey;
  if (!key) return null;
  return cached(deps, `tt:${lat.toFixed(4)},${lng.toFixed(4)}`, 3600, async () => {
    const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${lat},${lng}&key=${encodeURIComponent(key)}`;
    const d = (await getJson(deps, url)) as { flowSegmentData?: { currentSpeed: number; freeFlowSpeed: number } };
    const f = d.flowSegmentData;
    if (!f || !f.freeFlowSpeed) return null;
    return Math.max(0, Math.min(1, 1 - f.currentSpeed / f.freeFlowSpeed));
  });
}

interface GooglePlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  status: string;
  reviews: number;
  rating: number | null;
}

async function googlePlaces(deps: StudyDeps, lat: number, lng: number, radius: number): Promise<GooglePlace[] | null> {
  const key = deps.env.googleKey;
  if (!key) return null;
  return cached(deps, `gp:${lat.toFixed(4)},${lng.toFixed(4)}:${radius}`, 30 * DAY, async () => {
    const d = (await getJson(deps, "https://places.googleapis.com/v1/places:searchNearby", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "places.id,places.displayName,places.location,places.businessStatus,places.userRatingCount,places.rating",
      },
      body: JSON.stringify({
        includedTypes: ["laundry"],
        maxResultCount: 20,
        languageCode: "pt-BR",
        locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
      }),
    })) as {
      places?: {
        id: string;
        displayName?: { text: string };
        location: { latitude: number; longitude: number };
        businessStatus?: string;
        userRatingCount?: number;
        rating?: number;
      }[];
    };
    return (d.places ?? []).map((p) => ({
      id: p.id,
      name: p.displayName?.text ?? "Lavanderia",
      lat: p.location.latitude,
      lng: p.location.longitude,
      status: p.businessStatus ?? "UNKNOWN",
      reviews: p.userRatingCount ?? 0,
      rating: p.rating ?? null,
    }));
  });
}

interface Candidate {
  name: string;
  lat: number;
  lng: number;
  sources: string[];
  confirmed: boolean;
  closed: boolean;
  reviews: number | null;
  rating: number | null;
}

function merge(list: Candidate[], c: Candidate): void {
  const same = list.find((x) => sameBusiness(x, c));
  if (!same) {
    list.push(c);
    return;
  }
  for (const s of c.sources) if (!same.sources.includes(s)) same.sources.push(s);
  same.confirmed ||= c.confirmed;
  same.closed ||= c.closed;
  same.reviews = c.reviews ?? same.reviews;
  same.rating = c.rating ?? same.rating;
}

async function studyOne(
  deps: StudyDeps,
  input: StudyRequest["addresses"][number],
  req: StudyRequest,
  geocoded: { lat: number; lng: number; label: string; note?: string; via?: string } | null,
): Promise<AddressResult> {
  const inputText = "text" in input ? input.text : `${input.lat}, ${input.lng}`;
  const empty: AddressResult = {
    input: inputText, status: "ok", location: null, city: null, score: null, area: null,
    competitors: [], movement: null, students: null, points: [], warnings: [], sources: [],
  };
  if (!geocoded) return { ...empty, status: "endereco_nao_encontrado", warnings: ["Endereço não encontrado. Confira rua, número e cidade."] };
  const { lat, lng } = geocoded;
  const usedSources = new Set<string>();
  if (geocoded.via === "nominatim") usedSources.add("nominatim");

  const radius = req.radius;
  const [areaRow, osm, congestion, google] = await Promise.all([
    deps.studyArea(lat, lng, radius),
    overpass(deps, lat, lng, radius).catch(() => null),
    tomtom(deps, lat, lng).catch(() => null),
    googlePlaces(deps, lat, lng, radius).catch(() => undefined),
  ]);
  const warnings: string[] = geocoded.note ? [geocoded.note] : [];

  if (areaRow.nearest_km === null || areaRow.nearest_km > NO_DATA_KM || areaRow.nearest_municipality === null) {
    return {
      ...empty,
      status: "municipio_sem_dados",
      location: geocoded,
      warnings: ["Ainda não temos os dados do IBGE deste município. Peça a carga da cidade ao administrador."],
    };
  }
  const city = await deps.municipality(areaRow.nearest_municipality);
  if (!city) return { ...empty, status: "municipio_sem_dados", location: geocoded, warnings: ["Município sem dados carregados."] };
  usedSources.add("ibge_cnefe_2022");
  usedSources.add("ibge_setores_2022");
  if (areaRow.municipalities.length > 1) warnings.push("O raio passa por mais de um município; os números somam os dois.");

  // Concorrentes: CNEFE (observado em campo em 2022), OSM e Google Places.
  const candidates: Candidate[] = [];
  for (const p of areaRow.places.filter((p) => p.kind === "lavanderia")) {
    merge(candidates, { name: p.name ?? "Lavanderia", lat: p.lat, lng: p.lng, sources: [p.source_id], confirmed: false, closed: false, reviews: null, rating: null });
  }
  if (osm) {
    usedSources.add("osm");
    for (const l of osm.laundries) {
      if (distanceM(geocoded, l) <= radius) merge(candidates, { ...l, sources: ["osm"], confirmed: false, closed: false, reviews: null, rating: null });
    }
  } else {
    warnings.push("OpenStreetMap indisponível agora: movimento da rua ficou de fora da nota.");
  }
  if (google === undefined) warnings.push("Google Places indisponível agora: concorrentes não foram confirmados.");
  if (google) {
    usedSources.add("google_places");
    for (const g of google) {
      merge(candidates, {
        name: g.name, lat: g.lat, lng: g.lng, sources: ["google_places"],
        confirmed: g.status === "OPERATIONAL" && g.reviews > 0,
        closed: g.status === "CLOSED_PERMANENTLY" || g.status === "CLOSED_TEMPORARILY",
        reviews: g.reviews, rating: g.rating,
      });
    }
  }
  const keys = candidates.map((c) => placeKey(c.name, c.lat, c.lng));
  const fb = keys.length ? await deps.feedback(keys) : {};
  const competitors: Competitor[] = candidates
    .map((c, i) => ({
      key: keys[i],
      name: c.name,
      lat: c.lat,
      lng: c.lng,
      dist_m: Math.round(distanceM(geocoded, c)),
      class: classifyCompetitor({ name: c.name, confirmed: c.confirmed, closed: c.closed, feedback: fb[keys[i]] }),
      sources: c.sources,
      reviews: c.reviews,
      rating: c.rating,
    }))
    .sort((a, b) => a.dist_m - b.dist_m);

  if (congestion !== null) usedSources.add("tomtom_flow");
  const movement = osm ? { roadClass: osm.roadClass, roadName: osm.roadName, magnets: osm.magnets, congestion } : null;
  const superior = areaRow.places.filter((p) => p.kind === "superior");
  const schools = areaRow.places.filter((p) => p.kind === "ensino");
  const students = { superior: superior.length, schools: schools.length };
  const area = { households: areaRow.households, houses: areaRow.houses, apartments: areaRow.apartments, pop_est: areaRow.pop_est };

  const score = scoreStudy({
    radiusM: radius,
    area,
    city,
    competitors: competitors.map((c) => ({ name: c.name, dist_m: c.dist_m, class: c.class })),
    movement: movement && { roadClass: movement.roadClass, magnets: movement.magnets, congestion: movement.congestion },
    students,
  });

  const dbIds = [...usedSources].filter((id) => !EXTERNAL_SOURCES[id]);
  const sources = [...(await deps.sources(dbIds)), ...[...usedSources].filter((id) => EXTERNAL_SOURCES[id]).map((id) => EXTERNAL_SOURCES[id])];

  return {
    input: inputText,
    status: "ok",
    location: { lat: geocoded.lat, lng: geocoded.lng, label: geocoded.label },
    city: { code: city.code, name: city.name, uf: city.uf },
    score,
    area,
    competitors,
    movement,
    students,
    points: [...superior, ...schools].map((p) => ({ kind: p.kind as "ensino" | "superior", name: p.name, lat: p.lat, lng: p.lng })),
    warnings,
    sources,
  };
}

export async function runStudy(req: StudyRequest, deps: StudyDeps): Promise<AddressResult[]> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  // Nominatim pede no máximo 1 requisição por segundo: geocodifica em sequência.
  const located: ({ lat: number; lng: number; label: string; note?: string; via?: string } | null)[] = [];
  let calledNominatim = false;
  for (const a of req.addresses) {
    if ("text" in a) {
      const byCnefe = await geocodeByCnefe(deps, a.text.trim(), req.city).catch(() => null);
      if (byCnefe) {
        located.push({ ...byCnefe, via: "cnefe" });
        continue;
      }
      if (calledNominatim) await sleep(1100);
      calledNominatim = true;
      const r = await geocode(deps, a.text.trim(), req.city).catch(() => null);
      located.push(r && { ...r, via: "nominatim" });
    } else {
      located.push({ lat: a.lat, lng: a.lng, label: `${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}` });
    }
  }
  return Promise.all(req.addresses.map((a, i) => studyOne(deps, a, req, located[i])));
}
