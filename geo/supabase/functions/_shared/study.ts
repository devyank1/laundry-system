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

/** Município do IBGE já identificado (código de 7 dígitos). */
export interface CityRef {
  code: number;
  name: string;
  uf: string;
}

export interface CityState {
  status: "loading" | "ready" | "failed";
}

export interface StudyDeps {
  fetch: typeof fetch;
  studyArea(lat: number, lng: number, radius: number): Promise<AreaRow>;
  /** células de domicílios em volta ([lng, lat, domicílios]) para a mancha no mapa */
  studyCells?(lat: number, lng: number, radius: number): Promise<[number, number, number][]>;
  municipality(code: number): Promise<CityRow | null>;
  feedback(keys: string[]): Promise<Record<string, Feedback>>;
  sources(ids: string[]): Promise<SourceRow[]>;
  cacheGet(key: string): Promise<unknown | null>;
  cacheSet(key: string, payload: unknown, ttlSeconds: number): Promise<void>;
  /** situação da cidade na base (null = nunca carregada ou já esquecida) */
  cityState?(code: number): Promise<CityState | null>;
  /** marca a carga como pedida; true = quem chamou deve disparar o carregador */
  requestCityLoad?(city: CityRef): Promise<boolean>;
  /** dispara o carregador (GitHub Actions); false = não configurado */
  dispatchCityLoad?(code: number): Promise<boolean>;
  /** marca a cidade como usada agora (adia o esquecimento de 30 dias) */
  touchCity?(code: number): Promise<void>;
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
  /** false = só o Google achou: os termos do Google Maps não deixam mostrar num mapa que não seja dele */
  onMap: boolean;
}

export type AddressStatus = "ok" | "endereco_nao_encontrado" | "municipio_sem_dados" | "preparando_cidade" | "cidade_nao_encontrada";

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
  /** [lng, lat, domicílios] em volta, para a mancha de moradias */
  cells: [number, number, number][];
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
  google_geocoding: { id: "google_geocoding", name: "Google Geocoding", publisher: "Google", url: "https://developers.google.com/maps/documentation/geocoding", license: "Termos Google Maps Platform", ref_date: null, loaded_at: null },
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

const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));

/** "São José do Rio Preto - SP" → nome normalizado e UF (se houver). */
export function splitCity(raw: string): { name: string; uf: string | null } {
  const m = raw.trim().match(/^(.*?)(?:\s*[-/,]\s*([A-Za-z]{2}))?\s*$/);
  const uf = m?.[2]?.toUpperCase() ?? null;
  const base = uf && UFS.has(uf) ? m![1] : raw;
  const name = normalizeName(base.replace(/[^\p{L}\s']/gu, " ")).replace(/\s+/g, " ").trim();
  return { name, uf: uf && UFS.has(uf) ? uf : null };
}

const IBGE_MUNICIPIOS = "https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado";

/** Lista dos municípios do IBGE (código, nome, UF), guardada 30 dias. */
async function municipalities(deps: StudyDeps): Promise<[number, string, string][]> {
  return cached(deps, "ibge:municipios", 30 * DAY, async () => {
    const rows = (await getJson(deps, IBGE_MUNICIPIOS)) as Record<string, unknown>[];
    return rows.map((r) => [Number(r["municipio-id"]), String(r["municipio-nome"]), String(r["UF-sigla"])] as [number, string, string]);
  });
}

export type CityMatch = { city: CityRef } | { error: string };

/** Acha o município digitado: nome exato; senão, nome que contém o digitado, se só um bater. */
export async function resolveCity(deps: StudyDeps, raw: string): Promise<CityMatch> {
  const typed = splitCity(raw);
  if (typed.name.length < 3) return { error: "Informe a cidade." };
  const all = (await municipalities(deps)).filter(([, , uf]) => !typed.uf || uf === typed.uf);
  const named = all.map(([code, name, uf]) => ({ code, name, uf, norm: normalizeName(name) }));
  const exact = named.filter((m) => m.norm === typed.name);
  const pick = exact.length > 0 ? exact : named.filter((m) => ` ${m.norm} `.includes(` ${typed.name} `));
  if (pick.length === 1) return { city: { code: pick[0].code, name: pick[0].name, uf: pick[0].uf } };
  if (pick.length > 1) {
    const options = pick.slice(0, 4).map((m) => `${m.name}/${m.uf}`).join(", ");
    return { error: `Mais de uma cidade com esse nome (${options}). Escreva o nome completo e o estado, como "${pick[0].name} - ${pick[0].uf}".` };
  }
  return { error: `Cidade "${raw.trim()}" não encontrada. Escreva o nome completo e o estado, como "São José do Rio Preto - SP".` };
}

type Located = { lat: number; lng: number; label: string; note?: string; via?: string };

/** Endereço → coordenada. Google Geocoding quando há chave; senão Nominatim (OpenStreetMap). */
async function geocode(deps: StudyDeps, text: string, city: CityRef | null, cityText?: string): Promise<Located | null> {
  if (deps.env.googleKey) return googleGeocode(deps, text, city, cityText);
  const exact = await nominatim(deps, text, city, cityText);
  if (exact) return exact;
  // O OpenStreetMap quase não tem numeração no Brasil: tenta só a rua.
  const streetOnly = text.replace(/[,\s]+(?:n[º°o.]?\s*)?\d{1,6}\b.*$/i, "").trim();
  if (!streetOnly || streetOnly === text.trim()) return null;
  const approx = await nominatim(deps, streetOnly, city, cityText);
  return approx && { ...approx, note: "Localização aproximada: o número não foi encontrado no mapa, usamos um ponto da rua." };
}

async function nominatim(deps: StudyDeps, text: string, city: CityRef | null, cityText?: string): Promise<Located | null> {
  const where = city ? `${city.name} - ${city.uf}` : cityText;
  const q = where && !normalizeName(text).includes(normalizeName(where.split(" - ")[0])) ? `${text}, ${where}` : text;
  const r = await cached(deps, `geo:${normalizeName(q)}`, 30 * DAY, async () => {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=br&limit=1&q=${encodeURIComponent(q)}`;
    const rows = (await getJson(deps, url, { headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR" } })) as {
      lat: string;
      lon: string;
      display_name: string;
    }[];
    const first = rows[0];
    return first ? { lat: Number(first.lat), lng: Number(first.lon), label: first.display_name } : null;
  });
  return r && { ...r, via: "nominatim" };
}

async function googleGeocode(deps: StudyDeps, text: string, city: CityRef | null, cityText?: string): Promise<Located | null> {
  const where = city ? `${city.name} - ${city.uf}` : cityText;
  const address = where ? `${text}, ${where}` : text;
  const components = ["country:BR", ...(city ? [`administrative_area:${city.uf}`] : [])].join("|");
  const r = await cached(deps, `gg:${normalizeName(address)}`, 30 * DAY, async () => {
    const url =
      `https://maps.googleapis.com/maps/api/geocode/json?language=pt-BR&region=br` +
      `&address=${encodeURIComponent(address)}&components=${encodeURIComponent(components)}&key=${encodeURIComponent(deps.env.googleKey!)}`;
    const d = (await getJson(deps, url)) as {
      status: string;
      results?: { formatted_address: string; geometry: { location: { lat: number; lng: number }; location_type: string } }[];
    };
    if (d.status === "ZERO_RESULTS") return null;
    if (d.status !== "OK" || !d.results?.length) throw new Error(`Geocoding: ${d.status}`);
    const g = d.results[0];
    return { lat: g.geometry.location.lat, lng: g.geometry.location.lng, label: g.formatted_address, precise: g.geometry.location_type === "ROOFTOP" || g.geometry.location_type === "RANGE_INTERPOLATED" };
  });
  if (!r) return null;
  return {
    lat: r.lat,
    lng: r.lng,
    label: r.label,
    via: "google_geocoding",
    note: r.precise ? undefined : "Localização aproximada: o número não foi encontrado, usamos o centro da rua ou do bairro.",
  };
}

/** Ponto marcado no mapa: nome da rua mais próxima pelo Google (reverso), se houver chave. */
async function reverseLabel(deps: StudyDeps, lat: number, lng: number): Promise<string> {
  const coords = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  if (!deps.env.googleKey) return `Ponto marcado no mapa (${coords})`;
  const label = await cached(deps, `ggr:${lat.toFixed(5)},${lng.toFixed(5)}`, 30 * DAY, async () => {
    const url =
      `https://maps.googleapis.com/maps/api/geocode/json?language=pt-BR&result_type=street_address|route` +
      `&latlng=${lat},${lng}&key=${encodeURIComponent(deps.env.googleKey!)}`;
    const d = (await getJson(deps, url)) as { status: string; results?: { formatted_address: string }[] };
    if (d.status === "ZERO_RESULTS") return null;
    if (d.status !== "OK" || !d.results?.length) throw new Error(`Geocoding: ${d.status}`);
    return d.results[0].formatted_address;
  }).catch(() => null);
  return label ? `Ponto marcado · próximo a ${label}` : `Ponto marcado no mapa (${coords})`;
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
          signal: AbortSignal.timeout(15_000),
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

/** Categoria de via da TomTom (FRC0 = rodovia … FRC6 = rua local) no mesmo vocabulário do OSM. */
const FRC_ROAD: Record<string, RoadClass> = {
  FRC0: "motorway",
  FRC1: "trunk",
  FRC2: "primary",
  FRC3: "secondary",
  FRC4: "tertiary",
  FRC5: "unclassified",
  FRC6: "residential",
};
/** A TomTom só tem as vias com trânsito medido: se a via devolvida está longe do ponto, ele fica numa rua local. */
const ROAD_SNAP_M = 40;

/** Menor distância (m) de um ponto até uma linha (aproximação plana, boa para dezenas de metros). */
export function distanceToLineM(p: { lat: number; lng: number }, line: { lat: number; lng: number }[]): number {
  if (line.length === 0) return Infinity;
  if (line.length === 1) return distanceM(p, line[0]);
  const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110_574;
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1].lng - p.lng) * kx, ay = (line[i - 1].lat - p.lat) * ky;
    const bx = (line[i].lng - p.lng) * kx, by = (line[i].lat - p.lat) * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const s = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + s * dx, ay + s * dy));
  }
  return best;
}

interface TomTomRoad {
  roadClass: RoadClass;
  /** 0 a 1; null quando a via medida não é a do endereço */
  congestion: number | null;
}

/** Tipo da via do endereço e trânsito agora (TomTom Traffic Flow; uma chamada, cache de 1 hora). */
async function tomtomRoad(deps: StudyDeps, lat: number, lng: number): Promise<TomTomRoad | null> {
  const key = deps.env.tomtomKey;
  if (!key) return null;
  return cached(deps, `tt2:${lat.toFixed(4)},${lng.toFixed(4)}`, 3600, async () => {
    // Zoom 18: considera também as ruas de bairro, não só as grandes avenidas.
    const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/18/json?point=${lat},${lng}&key=${encodeURIComponent(key)}`;
    const d = (await getJson(deps, url)) as {
      flowSegmentData?: { frc?: string; currentSpeed: number; freeFlowSpeed: number; coordinates?: { coordinate?: { latitude: number; longitude: number }[] } };
    };
    const f = d.flowSegmentData;
    if (!f) return null;
    const line = (f.coordinates?.coordinate ?? []).map((c) => ({ lat: c.latitude, lng: c.longitude }));
    const onRoad = line.length === 0 || distanceToLineM({ lat, lng }, line) <= ROAD_SNAP_M;
    if (!onRoad) return { roadClass: "residential", congestion: null };
    const congestion = f.freeFlowSpeed ? Math.max(0, Math.min(1, 1 - f.currentSpeed / f.freeFlowSpeed)) : null;
    return { roadClass: FRC_ROAD[f.frc ?? ""] ?? "other", congestion };
  });
}

/** Tipos do Google que atraem gente a pé (mercado, padaria, farmácia, academia…). */
const MAGNET_TYPES = ["supermarket", "grocery_store", "convenience_store", "bakery", "pharmacy", "drugstore", "gym", "shopping_mall"];

/** Quantos comércios que atraem movimento há no raio (Google Places; até 20 por busca; cache de 30 dias). */
async function googleMagnets(deps: StudyDeps, lat: number, lng: number, radius: number): Promise<number | null> {
  const key = deps.env.googleKey;
  if (!key) return null;
  // Só a contagem é guardada, e por 1 dia.
  return cached(deps, `gm:${lat.toFixed(4)},${lng.toFixed(4)}:${radius}`, DAY, async () => {
    const d = (await getJson(deps, "https://places.googleapis.com/v1/places:searchNearby", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.id" },
      body: JSON.stringify({
        includedTypes: MAGNET_TYPES,
        maxResultCount: 20,
        locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
      }),
    })) as { places?: { id: string }[] };
    return (d.places ?? []).length;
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
  // Sem cache: os termos do Google Maps só deixam guardar o place_id; nome, nota e avaliações
  // são buscados a cada estudo e nunca vão para o banco.
  {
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
  }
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
  /** place_id do Google, quando o Google achou */
  placeId?: string;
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
  same.placeId ??= c.placeId;
}

async function studyOne(
  deps: StudyDeps,
  input: StudyRequest["addresses"][number],
  req: StudyRequest,
  geocoded: Located | null,
  cityRef: CityRef | null,
): Promise<AddressResult> {
  const inputText = "text" in input ? input.text : `${input.lat}, ${input.lng}`;
  const empty: AddressResult = {
    input: inputText, status: "ok", location: null, city: null, score: null, area: null,
    competitors: [], movement: null, students: null, points: [], cells: [], warnings: [], sources: [],
  };
  if (!geocoded) return { ...empty, status: "endereco_nao_encontrado", warnings: ["Endereço não encontrado. Confira rua, número e cidade."] };
  const { lat, lng } = geocoded;
  const usedSources = new Set<string>();
  if (geocoded.via) usedSources.add(geocoded.via);

  const radius = req.radius;
  const [areaRow, cells, road, magnets, google] = await Promise.all([
    deps.studyArea(lat, lng, radius),
    deps.studyCells ? deps.studyCells(lat, lng, radius).catch(() => []) : Promise.resolve([] as [number, number, number][]),
    tomtomRoad(deps, lat, lng).catch(() => null),
    googleMagnets(deps, lat, lng, radius).catch(() => null),
    googlePlaces(deps, lat, lng, radius).catch(() => undefined),
  ]);
  // OpenStreetMap (Overpass) só como reserva: os servidores públicos caem com frequência.
  const osm = road === null || magnets === null ? await overpass(deps, lat, lng, radius).catch(() => null) : null;
  const warnings: string[] = geocoded.note ? [geocoded.note] : [];

  const location = { lat: geocoded.lat, lng: geocoded.lng, label: geocoded.label };
  const outside =
    areaRow.nearest_km === null || areaRow.nearest_km > NO_DATA_KM || areaRow.nearest_municipality === null ||
    (cityRef !== null && !areaRow.municipalities.includes(cityRef.code) && areaRow.nearest_municipality !== cityRef.code);
  if (outside) {
    return {
      ...empty,
      status: "municipio_sem_dados",
      location,
      warnings: [
        cityRef
          ? `O endereço encontrado fica fora de ${cityRef.name}/${cityRef.uf}. Confira a rua e o número.`
          : "Ainda não temos os dados do IBGE deste município.",
      ],
    };
  }
  const city = await deps.municipality(cityRef?.code ?? areaRow.nearest_municipality!);
  if (!city) return { ...empty, status: "municipio_sem_dados", location, warnings: ["Município sem dados carregados."] };
  usedSources.add("ibge_cnefe_2022");
  usedSources.add("ibge_setores_2022");
  if (areaRow.municipalities.length > 1) warnings.push("O raio passa por mais de um município; os números somam os dois.");

  // Concorrentes: CNEFE (observado em campo em 2022), OSM e Google Places.
  const candidates: Candidate[] = [];
  for (const p of areaRow.places.filter((p) => p.kind === "lavanderia")) {
    merge(candidates, { name: p.name ?? "Lavanderia", lat: p.lat, lng: p.lng, sources: [p.source_id], confirmed: false, closed: false, reviews: null, rating: null });
  }
  if (osm) {
    for (const l of osm.laundries) {
      if (distanceM(geocoded, l) <= radius) merge(candidates, { ...l, sources: ["osm"], confirmed: false, closed: false, reviews: null, rating: null });
    }
  }
  if (google === undefined) warnings.push("Google Places indisponível agora: concorrentes não foram confirmados.");
  if (google) {
    usedSources.add("google_places");
    for (const g of google) {
      merge(candidates, {
        name: g.name, lat: g.lat, lng: g.lng, sources: ["google_places"],
        confirmed: g.status === "OPERATIONAL" && g.reviews > 0,
        closed: g.status === "CLOSED_PERMANENTLY" || g.status === "CLOSED_TEMPORARILY",
        reviews: g.reviews, rating: g.rating, placeId: g.id,
      });
    }
  }
  // Lugar só do Google: a correção do vendedor fica presa ao place_id (o único dado do Google que pode ser guardado).
  const googleOnly = (c: Candidate) => c.sources.every((s) => s === "google_places");
  const keys = candidates.map((c) => (googleOnly(c) && c.placeId ? `gpid:${c.placeId}` : placeKey(c.name, c.lat, c.lng)));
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
      onMap: !googleOnly(c),
    }))
    .sort((a, b) => a.dist_m - b.dist_m);

  // Movimento: tipo da via (TomTom, senão OSM) + comércios em volta (Google, senão OSM).
  const roadClass = road?.roadClass ?? osm?.roadClass ?? null;
  const magnetCount = magnets ?? osm?.magnets ?? null;
  const movement =
    roadClass !== null && magnetCount !== null
      ? { roadClass, roadName: osm?.roadName ?? null, magnets: magnetCount, congestion: road?.congestion ?? null }
      : null;
  if (movement) {
    if (road) usedSources.add("tomtom_flow");
    if (magnets !== null) usedSources.add("google_places");
    if (osm) usedSources.add("osm");
  } else {
    warnings.push("Dados de movimento da rua indisponíveis agora: ficou de fora da nota.");
  }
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
    location,
    city: { code: city.code, name: city.name, uf: city.uf },
    score,
    area,
    competitors,
    movement,
    students,
    points: [...superior, ...schools].map((p) => ({ kind: p.kind as "ensino" | "superior", name: p.name, lat: p.lat, lng: p.lng })),
    cells,
    warnings,
    sources,
  };
}

/**
 * Antes do estudo: acha a cidade digitada e confere se os dados dela estão na
 * base. Se não estão, pede a carga (uma só vez) e devolve "preparando_cidade"
 * para todos os endereços; o estudo não conta no limite do dia.
 */
export async function prepareCity(req: StudyRequest, deps: StudyDeps): Promise<{ city: CityRef } | { results: AddressResult[] }> {
  const blank = (input: string, status: AddressStatus, warning: string): AddressResult => ({
    input, status, location: null, city: null, score: null, area: null,
    competitors: [], movement: null, students: null, points: [], cells: [], warnings: [warning], sources: [],
  });
  const inputs = req.addresses.map((a) => ("text" in a ? a.text : `${a.lat}, ${a.lng}`));
  if (!req.city) return { results: inputs.map((i) => blank(i, "cidade_nao_encontrada", "Informe a cidade.")) };
  const match = await resolveCity(deps, req.city);
  if ("error" in match) return { results: inputs.map((i) => blank(i, "cidade_nao_encontrada", match.error)) };
  const { city } = match;

  const state = deps.cityState ? await deps.cityState(city.code) : { status: "ready" as const };
  if (state?.status === "ready") return { city };

  const mustDispatch = deps.requestCityLoad ? await deps.requestCityLoad(city) : false;
  let dispatched = true;
  if (mustDispatch) dispatched = deps.dispatchCityLoad ? await deps.dispatchCityLoad(city.code).catch(() => false) : false;
  const msg = dispatched
    ? `Preparando os dados de ${city.name}/${city.uf} (IBGE). É a primeira busca nesta cidade: leva cerca de 2 minutos e o estudo continua sozinho.`
    : `Os dados de ${city.name}/${city.uf} ainda não estão carregados e a carga automática não está ligada. Avise o administrador.`;
  const results = inputs.map((i) => blank(i, "preparando_cidade", msg));
  for (const r of results) r.city = city;
  return { results };
}

export async function runStudy(req: StudyRequest, deps: StudyDeps, city: CityRef | null = null): Promise<AddressResult[]> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  // Nominatim pede no máximo 1 requisição por segundo: geocodifica em sequência.
  const located: (Located | null)[] = [];
  let first = true;
  for (const a of req.addresses) {
    if ("text" in a) {
      if (!first && !deps.env.googleKey) await sleep(1100);
      first = false;
      located.push(await geocode(deps, a.text.trim(), city, req.city).catch(() => null));
    } else {
      located.push({ lat: a.lat, lng: a.lng, label: await reverseLabel(deps, a.lat, a.lng) });
    }
  }
  const results = await Promise.all(req.addresses.map((a, i) => studyOne(deps, a, req, located[i], city)));
  if (city && deps.touchCity && results.some((r) => r.status === "ok")) await deps.touchCity(city.code).catch(() => {});
  return results;
}
