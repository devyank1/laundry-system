import { describe, expect, it, vi } from "vitest";
import { runStudy, validateRequest, type AreaRow, type StudyDeps } from "./study.ts";

const CENTER = { lat: -20.8197, lng: -49.3794 };

function area(over: Partial<AreaRow> = {}): AreaRow {
  return {
    households: 1800, houses: 1000, apartments: 800, pop_est: 4000, cells: 30,
    municipalities: [3549805], nearest_municipality: 3549805, nearest_km: 0.03,
    places: [
      { id: 1, kind: "lavanderia", name: "LAVANDERIA VITORIA", source_id: "ibge_cnefe_2022", lat: -20.8200, lng: -49.3794, dist_m: 35 },
      { id: 2, kind: "superior", name: "FACULDADE X", source_id: "ibge_cnefe_2022", lat: -20.8210, lng: -49.3794, dist_m: 140 },
      { id: 3, kind: "ensino", name: "EMEF Y", source_id: "ibge_cnefe_2022", lat: -20.8220, lng: -49.3794, dist_m: 250 },
    ],
    ...over,
  };
}

type Route = (url: string, init?: RequestInit) => unknown;

function deps(routes: Record<string, Route>, over: Partial<StudyDeps> = {}): StudyDeps {
  const cache = new Map<string, unknown>();
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) throw new Error("sem rota: " + url);
    const body = routes[key](url, init);
    if (body instanceof Error) return new Response("erro", { status: 503 });
    return new Response(JSON.stringify(body), { status: 200 });
  });
  return {
    fetch: fetchMock as unknown as typeof fetch,
    studyArea: async () => area(),
    municipality: async () => ({ code: 3549805, name: "São José do Rio Preto", uf: "SP", households: 220032, apartments: 50722, cell_households_median: 19, cell_households_p90: 87 }),
    feedback: async () => ({}),
    sources: async (ids) => ids.map((id) => ({ id, name: id, publisher: "IBGE", url: "https://ibge", license: "pública", ref_date: "2022-07-31", loaded_at: "2026-12-05" })),
    cacheGet: async (k) => cache.get(k) ?? null,
    cacheSet: async (k, v) => void cache.set(k, v),
    env: {},
    ...over,
  };
}

const overpassOk = () => ({
  elements: [
    { type: "way", tags: { highway: "primary", name: "Av. Alberto Andaló" } },
    { type: "node", tags: { shop: "supermarket" } },
    { type: "node", tags: { amenity: "pharmacy" } },
    { type: "node", tags: { shop: "laundry", name: "Lavateria Centro" }, lat: -20.8190, lon: -49.3794 },
  ],
});

describe("validateRequest", () => {
  it("aceita 1 a 3 endereços e raio 500 ou 1000", () => {
    expect(validateRequest({ addresses: [{ text: "Rua A, 10" }], radius: 500 })).toBeNull();
    expect(validateRequest({ addresses: [], radius: 500 })).toMatch(/1 a 3/);
    expect(validateRequest({ addresses: [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }], radius: 500 })).toMatch(/1 a 3/);
    expect(validateRequest({ addresses: [{ text: "a" }], radius: 300 })).toMatch(/raio/i);
    expect(validateRequest({ addresses: [{ text: "x".repeat(301) }], radius: 500 })).toMatch(/longo/);
  });
});

describe("runStudy", () => {
  it("geocodifica pelo Nominatim, junta concorrentes do CNEFE e do OSM e dá a nota", async () => {
    const d = deps({
      "nominatim.openstreetmap.org": () => [{ lat: String(CENTER.lat), lon: String(CENTER.lng), display_name: "Av. Alberto Andaló, Rio Preto" }],
      "overpass": overpassOk,
    });
    const [r] = await runStudy({ addresses: [{ text: "Av. Alberto Andaló, 3000, Rio Preto" }], radius: 500 }, d);
    expect(r.status).toBe("ok");
    expect(r.location).toMatchObject({ lat: CENTER.lat, lng: CENTER.lng });
    expect(r.competitors.map((c) => [c.name, c.class])).toEqual([
      ["LAVANDERIA VITORIA", "nao_confirmado"],
      ["Lavateria Centro", "direto"],
    ]);
    expect(r.score!.total).toBeGreaterThan(0);
    expect(r.movement?.roadClass).toBe("primary");
    expect(r.movement?.magnets).toBe(2);
    expect(r.students).toEqual({ superior: 1, schools: 1 });
    expect(r.sources.map((s) => s.id)).toEqual(expect.arrayContaining(["ibge_cnefe_2022", "ibge_setores_2022", "osm", "nominatim"]));
    expect(r.cells).toEqual([]);
  });

  it("ponto marcado no mapa ganha o endereço mais próximo pelo Google", async () => {
    const d = deps(
      { overpass: overpassOk, "latlng=": () => ({ status: "OK", results: [{ formatted_address: "Av. Bady Bassitt, 4000 - Centro" }] }) },
      { env: { googleKey: "k" } },
    );
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.location?.label).toBe("Ponto marcado · próximo a Av. Bady Bassitt, 4000 - Centro");
  });

  it("ponto marcado sem chave do Google fica com as coordenadas", async () => {
    const d = deps({ overpass: overpassOk });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.location?.label).toBe(`Ponto marcado no mapa (${CENTER.lat.toFixed(5)}, ${CENTER.lng.toFixed(5)})`);
  });

  it("traz as células de domicílios para a mancha do mapa", async () => {
    const d = deps({ overpass: overpassOk }, { studyCells: async () => [[-49.38, -20.82, 40]] });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.cells).toEqual([[-49.38, -20.82, 40]]);
  });

  it("coordenada direta não chama o geocodificador", async () => {
    const d = deps({ overpass: overpassOk });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.status).toBe("ok");
    expect(String((d.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c[0]))).not.toMatch(/nominatim[^ ]*search/);
  });

  it("endereço não encontrado e município sem dados viram avisos, não nota zero", async () => {
    const d = deps({ "nominatim.openstreetmap.org": () => [], overpass: overpassOk });
    const [notFound] = await runStudy({ addresses: [{ text: "Rua Inexistente 0" }], radius: 500 }, d);
    expect(notFound.status).toBe("endereco_nao_encontrado");
    expect(notFound.score).toBeNull();

    const far = deps({ overpass: overpassOk }, { studyArea: async () => area({ nearest_km: 350, households: 0, cells: 0 }) });
    const [noData] = await runStudy({ addresses: [{ lat: -10, lng: -40 }], radius: 500 }, far);
    expect(noData.status).toBe("municipio_sem_dados");
    expect(noData.score).toBeNull();
  });

  it("Google Places confirma, acha sem CNPJ e marca fechados; deduplica com o CNEFE", async () => {
    const d = deps(
      {
        overpass: overpassOk,
        "places.googleapis.com": () => ({
          places: [
            { id: "g1", displayName: { text: "Lavanderia Vitória" }, location: { latitude: -20.82002, longitude: -49.37942 }, businessStatus: "OPERATIONAL", userRatingCount: 40 },
            { id: "g2", displayName: { text: "Lav Hub Rio Preto" }, location: { latitude: -20.8230, longitude: -49.3794 }, businessStatus: "OPERATIONAL", userRatingCount: 12 },
            { id: "g3", displayName: { text: "Lavanderia Antiga" }, location: { latitude: -20.8240, longitude: -49.3794 }, businessStatus: "CLOSED_PERMANENTLY", userRatingCount: 3 },
          ],
        }),
      },
      { env: { googleKey: "k" } },
    );
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    const byName = Object.fromEntries(r.competitors.map((c) => [c.name, c]));
    expect(byName["LAVANDERIA VITORIA"].class).toBe("indireto");
    expect(byName["LAVANDERIA VITORIA"].sources.sort()).toEqual(["google_places", "ibge_cnefe_2022"]);
    expect(byName["LAVANDERIA VITORIA"].reviews).toBe(40);
    expect(byName["Lav Hub Rio Preto"].class).toBe("direto");
    expect(byName["Lavanderia Antiga"].class).toBe("ignorado");
    expect(r.competitors).toHaveLength(4);
  });

  it("termos do Google: lugar só do Google fica fora do mapa e nada dele é guardado", async () => {
    const sets: [string, unknown, number][] = [];
    const cache = new Map<string, unknown>();
    const d = deps(
      {
        overpass: overpassOk,
        "places.googleapis.com": () => ({
          places: [
            { id: "g1", displayName: { text: "Lavanderia Vitória" }, location: { latitude: -20.82002, longitude: -49.37942 }, businessStatus: "OPERATIONAL", userRatingCount: 40 },
            { id: "g2", displayName: { text: "Lav Hub Rio Preto" }, location: { latitude: -20.8230, longitude: -49.3794 }, businessStatus: "OPERATIONAL", userRatingCount: 12 },
          ],
        }),
      },
      {
        env: { googleKey: "k" },
        cacheGet: async (k) => cache.get(k) ?? null,
        cacheSet: async (k, v, ttl) => {
          sets.push([k, v, ttl]);
          cache.set(k, v);
        },
      },
    );
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    const byName = Object.fromEntries(r.competitors.map((c) => [c.name, c]));
    // CNEFE + Google: posição e nome do IBGE, vai para o mapa.
    expect(byName["LAVANDERIA VITORIA"]).toMatchObject({ onMap: true, lat: -20.82, lng: -49.3794 });
    // Só Google: fica fora do mapa e a chave de correção usa o place_id.
    expect(byName["Lav Hub Rio Preto"]).toMatchObject({ onMap: false, key: "gpid:g2" });
    // Nada do Places de lavanderias vai para o cache; contagem de comércios só por 1 dia.
    expect(sets.some(([k]) => k.startsWith("gp:"))).toBe(false);
    const gm = sets.find(([k]) => k.startsWith("gm:"));
    expect(typeof gm?.[1]).toBe("number");
    expect(gm?.[2]).toBeLessThanOrEqual(86400);
  });

  it("OSM fora do ar: estudo sai sem movimento, com aviso", async () => {
    const d = deps({ overpass: () => new Error("down") });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.status).toBe("ok");
    expect(r.movement).toBeNull();
    expect(r.score!.missing).toContain("movimento");
    expect(r.warnings.join(" ")).toMatch(/movimento da rua indisponíveis/);
  });

  it("TomTom só com chave; vira congestionamento de 0 a 1", async () => {
    const d = deps(
      { overpass: overpassOk, "api.tomtom.com": () => ({ flowSegmentData: { currentSpeed: 30, freeFlowSpeed: 50 } }) },
      { env: { tomtomKey: "t" } },
    );
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.movement?.congestion).toBeCloseTo(0.4);
    expect(r.sources.map((s) => s.id)).toContain("tomtom_flow");
  });

  it("com TomTom e Google, o movimento sai deles e o OpenStreetMap nem é consultado", async () => {
    const seg = (dLat: number) => ({
      flowSegmentData: {
        frc: "FRC2",
        currentSpeed: 40,
        freeFlowSpeed: 50,
        coordinates: { coordinate: [{ latitude: CENTER.lat + dLat, longitude: CENTER.lng - 0.001 }, { latitude: CENTER.lat + dLat, longitude: CENTER.lng + 0.001 }] },
      },
    });
    const places = (_: string, init?: RequestInit) =>
      String(init?.body).includes("supermarket") ? { places: Array.from({ length: 7 }, (_, i) => ({ id: "m" + i })) } : { places: [] };
    const overpass = vi.fn(overpassOk);
    const d = deps({ overpass, "api.tomtom.com": () => seg(0.0001), "places.googleapis.com": places }, { env: { tomtomKey: "t", googleKey: "k" } });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(overpass).not.toHaveBeenCalled();
    expect(r.movement).toMatchObject({ roadClass: "primary", magnets: 7 });
    expect(r.movement?.congestion).toBeCloseTo(0.2);
    expect(r.sources.map((s) => s.id)).toEqual(expect.arrayContaining(["tomtom_flow", "google_places"]));
    expect(r.sources.map((s) => s.id)).not.toContain("osm");
  });

  it("via da TomTom longe do ponto (rua sem trânsito medido): conta como rua residencial", async () => {
    const far = {
      flowSegmentData: {
        frc: "FRC1",
        currentSpeed: 20,
        freeFlowSpeed: 60,
        coordinates: { coordinate: [{ latitude: CENTER.lat + 0.002, longitude: CENTER.lng - 0.001 }, { latitude: CENTER.lat + 0.002, longitude: CENTER.lng + 0.001 }] },
      },
    };
    const d = deps(
      { "api.tomtom.com": () => far, "places.googleapis.com": () => ({ places: [{ id: "a" }] }) },
      { env: { tomtomKey: "t", googleKey: "k" } },
    );
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.movement).toMatchObject({ roadClass: "residential", congestion: null });
  });

  it("TomTom fora do ar: tipo da via vem do OpenStreetMap", async () => {
    const d = deps(
      { overpass: overpassOk, "api.tomtom.com": () => new Error("down"), "places.googleapis.com": () => ({ places: [] }) },
      { env: { tomtomKey: "t", googleKey: "k" } },
    );
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.movement?.roadClass).toBe("primary");
    expect(r.movement?.magnets).toBe(0);
    expect(r.sources.map((s) => s.id)).toEqual(expect.arrayContaining(["osm", "google_places"]));
  });

  it("correção do vendedor muda a classe do concorrente", async () => {
    const d = deps({ overpass: overpassOk }, { feedback: async (keys) => Object.fromEntries(keys.filter((k) => k.startsWith("lavanderia vitoria")).map((k) => [k, "nao_existe" as const])) });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.competitors.find((c) => c.name === "LAVANDERIA VITORIA")!.class).toBe("ignorado");
  });

  it("Overpass principal fora do ar: usa o espelho", async () => {
    const d = deps({ "overpass-api.de": () => new Error("down"), "maps.mail.ru": overpassOk });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.movement?.roadClass).toBe("primary");
  });

  it("usa o cache: o mesmo endereço não consulta o Overpass duas vezes", async () => {
    const d = deps({ overpass: overpassOk });
    await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    const calls = (d.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => String(c[0]).includes("overpass"));
    expect(calls).toHaveLength(1);
  });
});

import { findPlace, locateAll, mentionsCity, prepareStudy, resolveCity, type CityRef, type StudyRequest } from "./study.ts";

/** Estudo com a cidade já identificada (como depois do prepareStudy). */
async function studyIn(req: StudyRequest, d: StudyDeps, city: CityRef) {
  return runStudy(req, d, await locateAll(req, d, city));
}

const IBGE = [
  { "municipio-id": 3549805, "municipio-nome": "São José do Rio Preto", "UF-sigla": "SP" },
  { "municipio-id": 3155900, "municipio-nome": "Rio Preto", "UF-sigla": "MG" },
  { "municipio-id": 1303569, "municipio-nome": "Rio Preto da Eva", "UF-sigla": "AM" },
  { "municipio-id": 3509502, "municipio-nome": "Campinas", "UF-sigla": "SP" },
  { "municipio-id": 5208707, "municipio-nome": "Goiânia", "UF-sigla": "GO" },
  { "municipio-id": 3304557, "municipio-nome": "Rio de Janeiro", "UF-sigla": "RJ" },
  { "municipio-id": 3304201, "municipio-nome": "Resende", "UF-sigla": "RJ" },
  { "municipio-id": 2111300, "municipio-nome": "São José de Ribamar", "UF-sigla": "MA" },
  { "municipio-id": 4216602, "municipio-nome": "São José", "UF-sigla": "SC" },
];
const RIO_PRETO: CityRef = { code: 3549805, name: "São José do Rio Preto", uf: "SP" };

describe("resolveCity", () => {
  it("acha pelo nome completo, com ou sem UF; nome curto só se único no estado", async () => {
    const d = deps({ "servicodados.ibge.gov.br": () => IBGE });
    expect(await resolveCity(d, "São José do Rio Preto - SP")).toEqual({ city: RIO_PRETO });
    expect(await resolveCity(d, "sao jose do rio preto")).toEqual({ city: RIO_PRETO });
    expect(await resolveCity(d, "Rio Preto/SP")).toEqual({ city: RIO_PRETO });
    expect(await resolveCity(d, "Goiania")).toEqual({ city: { code: 5208707, name: "Goiânia", uf: "GO" } });
    expect(await resolveCity(d, "Rio Preto")).toEqual({ city: { code: 3155900, name: "Rio Preto", uf: "MG" } });
  });
  it("ambíguo ou inexistente vira erro com exemplo", async () => {
    const d = deps({ "servicodados.ibge.gov.br": () => IBGE });
    expect(await resolveCity(d, "São José")).toEqual({ city: { code: 4216602, name: "São José", uf: "SC" } });
    const amb = await resolveCity(d, "José");
    expect("error" in amb && amb.error).toMatch(/Mais de uma cidade/);
    const none = await resolveCity(d, "Cidade Que Não Existe - SP");
    expect("error" in none && none.error).toMatch(/não encontrada/);
  });
  it("lista do IBGE vem do cache na segunda vez", async () => {
    const d = deps({ "servicodados.ibge.gov.br": () => IBGE });
    await resolveCity(d, "Campinas");
    await resolveCity(d, "Goiânia");
    const calls = (d.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => String(c[0]).includes("ibge"));
    expect(calls).toHaveLength(1);
  });
});

const RP_COMPONENTS = [
  { long_name: "São José do Rio Preto", short_name: "São José do Rio Preto", types: ["administrative_area_level_2", "political"] },
  { long_name: "São Paulo", short_name: "SP", types: ["administrative_area_level_1", "political"] },
];
const googleHit = (label = "Av. Bady Bassitt, 4000 - Centro, São José do Rio Preto - SP", more = 0) => ({
  status: "OK",
  results: Array.from({ length: 1 + more }, () => ({
    formatted_address: label,
    types: ["street_address"],
    address_components: RP_COMPONENTS,
    geometry: { location: { lat: CENTER.lat, lng: CENTER.lng }, location_type: "ROOFTOP" },
  })),
});

describe("prepareStudy: a cidade vem do endereço", () => {
  const pins = { addresses: [{ lat: CENTER.lat, lng: CENTER.lng }, { lat: CENTER.lat + 0.01, lng: CENTER.lng }], radius: 500 };
  const routes = { "servicodados.ibge.gov.br": () => IBGE, "maps.googleapis.com/maps/api/geocode": () => googleHit() };

  it("pino em cidade pronta: segue para o estudo com a cidade achada pelo Google", async () => {
    const d = deps(routes, { env: { googleKey: "k" }, cityState: async () => ({ status: "ready" }) });
    const r = await prepareStudy(pins, d);
    if (!("located" in r)) throw new Error("devia seguir");
    expect(r.located.map((l) => l?.city)).toEqual([RIO_PRETO, RIO_PRETO]);
    expect(r.located[0]?.label).toBe("Ponto marcado · próximo a Av. Bady Bassitt, 4000 - Centro, São José do Rio Preto - SP");
  });

  it("cidade nova: pede a carga uma vez, dispara o carregador e avisa que está preparando", async () => {
    const dispatch = vi.fn(async () => true);
    const request = vi.fn(async () => true);
    const d = deps(routes, { env: { googleKey: "k" }, cityState: async () => null, requestCityLoad: request, dispatchCityLoad: dispatch });
    const r = await prepareStudy(pins, d);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(RIO_PRETO);
    expect(dispatch).toHaveBeenCalledWith(3549805);
    if (!("results" in r)) throw new Error("devia preparar");
    expect(r.results.map((x) => x.status)).toEqual(["preparando_cidade", "preparando_cidade"]);
    expect(r.results[0].warnings[0]).toMatch(/São José do Rio Preto\/SP.*cerca de 2 minutos/);
    expect(r.results[0].city).toEqual(RIO_PRETO);
  });

  it("carga já em andamento não dispara de novo", async () => {
    const dispatch = vi.fn(async () => true);
    const d = deps(routes, { env: { googleKey: "k" }, cityState: async () => ({ status: "loading" }), requestCityLoad: async () => false, dispatchCityLoad: dispatch });
    const r = await prepareStudy(pins, d);
    expect(dispatch).not.toHaveBeenCalled();
    expect("results" in r && r.results[0].status).toBe("preparando_cidade");
  });

  it("carregador não configurado: avisa para chamar o administrador", async () => {
    const d = deps(routes, { env: { googleKey: "k" }, cityState: async () => null, requestCityLoad: async () => true, dispatchCityLoad: async () => false });
    const r = await prepareStudy(pins, d);
    expect("results" in r && r.results[0].warnings[0]).toMatch(/administrador/);
  });

  it("sem Google: a cidade do pino vem do OpenStreetMap", async () => {
    const d = deps(
      {
        "servicodados.ibge.gov.br": () => IBGE,
        "nominatim.openstreetmap.org/reverse": () => ({ address: { city: "São José do Rio Preto", "ISO3166-2-lvl4": "BR-SP" } }),
      },
      { cityState: async () => ({ status: "ready" }) },
    );
    const r = await prepareStudy({ addresses: [pins.addresses[0]], radius: 500 }, d);
    expect("located" in r && r.located[0]?.city).toEqual(RIO_PRETO);
  });

  it("endereço digitado sem a cidade no texto: acha a cidade e pede para conferir", async () => {
    const d = deps(routes, { env: { googleKey: "k" }, cityState: async () => ({ status: "ready" }) });
    const r = await prepareStudy({ addresses: [{ text: "Av. Bady Bassitt, 4000" }], radius: 500 }, d);
    if (!("located" in r)) throw new Error("devia seguir");
    expect(r.located[0]?.city).toEqual(RIO_PRETO);
    expect(r.located[0]?.note).toMatch(/Confira se a cidade está certa/);
  });

  it("endereço com a cidade no texto e um só resultado: sem aviso", async () => {
    const d = deps(routes, { env: { googleKey: "k" }, cityState: async () => ({ status: "ready" }) });
    const r = await prepareStudy({ addresses: [{ text: "Av. Bady Bassitt, 4000, Rio Preto" }], radius: 500 }, d);
    expect("located" in r && r.located[0]?.note).toBeUndefined();
  });

  it("Google achou mais de um lugar: pede para conferir mesmo com a cidade no texto", async () => {
    const d = deps(
      { ...routes, "maps.googleapis.com/maps/api/geocode": () => googleHit(undefined, 1) },
      { env: { googleKey: "k" }, cityState: async () => ({ status: "ready" }) },
    );
    const r = await prepareStudy({ addresses: [{ text: "Rua Bernardino, Rio Preto" }], radius: 500 }, d);
    expect("located" in r && r.located[0]?.note).toMatch(/Confira se a cidade/);
  });

  it("versão antiga do app (com cidade digitada) continua funcionando", async () => {
    const request = vi.fn(async () => true);
    const d = deps({ "servicodados.ibge.gov.br": () => IBGE }, { requestCityLoad: request });
    const r = await prepareStudy({ ...pins, city: "Atlantida" }, d);
    expect("results" in r && r.results[0].status).toBe("cidade_nao_encontrada");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("mentionsCity", () => {
  it("aceita o nome inteiro ou o pedaço final; ignora rua e número", () => {
    expect(mentionsCity("Av. Bady Bassitt, 4000, Rio Preto", "São José do Rio Preto")).toBe(true);
    expect(mentionsCity("Rua A, 10 - São José do Rio Preto/SP", "São José do Rio Preto")).toBe(true);
    expect(mentionsCity("Av. Bady Bassitt, 4000", "São José do Rio Preto")).toBe(false);
  });
});

describe("findPlace (Ir para…)", () => {
  it("devolve o centro e o enquadramento do Google", async () => {
    const d = deps(
      {
        "maps.googleapis.com/maps/api/geocode": () => ({
          status: "OK",
          results: [{ formatted_address: "São José do Rio Preto - SP", geometry: { location: { lat: -20.81, lng: -49.38 }, viewport: { northeast: { lat: -20.7, lng: -49.3 }, southwest: { lat: -20.9, lng: -49.5 } } } }],
        }),
      },
      { env: { googleKey: "k" } },
    );
    expect(await findPlace(d, "Rio Preto")).toEqual({
      lat: -20.81, lng: -49.38, label: "São José do Rio Preto - SP", bounds: [[-49.5, -20.9], [-49.3, -20.7]],
    });
  });

  it("nada encontrado ou texto curto: null", async () => {
    const d = deps({ "maps.googleapis.com/maps/api/geocode": () => ({ status: "ZERO_RESULTS" }) }, { env: { googleKey: "k" } });
    expect(await findPlace(d, "xyzxyz")).toBeNull();
    expect(await findPlace(d, "ab")).toBeNull();
  });
});

describe("runStudy com a cidade identificada", () => {
  it("usa o Google Geocoding com a UF, marca a cidade como usada e cita a fonte", async () => {
    const touch = vi.fn(async () => {});
    const d = deps(
      {
        "maps.googleapis.com/maps/api/geocode": (url) => {
          expect(url).toContain("administrative_area%3ASP");
          return { status: "OK", results: [{ formatted_address: "Av. Bady Bassitt, 4000 - Rio Preto - SP", geometry: { location: { lat: CENTER.lat, lng: CENTER.lng }, location_type: "ROOFTOP" } }] };
        },
        overpass: overpassOk,
        "places.googleapis.com": () => ({ places: [] }),
      },
      { env: { googleKey: "k" }, touchCity: touch },
    );
    const [r] = await studyIn({ addresses: [{ text: "Av. Bady Bassitt, 4000" }], radius: 500, city: "Rio Preto - SP" }, d, RIO_PRETO);
    expect(r.status).toBe("ok");
    expect(r.location!.label).toBe("Av. Bady Bassitt, 4000 - Rio Preto - SP");
    expect(r.warnings).toEqual([]);
    expect(r.sources.map((s) => s.id)).toContain("google_geocoding");
    expect(touch).toHaveBeenCalledWith(3549805);
  });

  it("número não achado pelo Google: avisa que a posição é aproximada", async () => {
    const d = deps(
      {
        "maps.googleapis.com/maps/api/geocode": () => ({ status: "OK", results: [{ formatted_address: "Rua X - Rio Preto", geometry: { location: { lat: CENTER.lat, lng: CENTER.lng }, location_type: "GEOMETRIC_CENTER" } }] }),
        overpass: overpassOk,
        "places.googleapis.com": () => ({ places: [] }),
      },
      { env: { googleKey: "k" } },
    );
    const [r] = await studyIn({ addresses: [{ text: "Rua X, 99999" }], radius: 500, city: "Rio Preto - SP" }, d, RIO_PRETO);
    expect(r.warnings.join(" ")).toMatch(/aproximada/);
  });

  it("endereço que cai em outra cidade é recusado com aviso", async () => {
    const d = deps({ overpass: overpassOk }, { studyArea: async () => area({ municipalities: [3509502], nearest_municipality: 3509502 }) });
    const [r] = await studyIn({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d, RIO_PRETO);
    expect(r.status).toBe("municipio_sem_dados");
    expect(r.warnings[0]).toMatch(/fora de São José do Rio Preto\/SP/);
  });
});

describe("Nominatim sem número", () => {
  it("tenta só a rua e avisa que é aproximado", async () => {
    const d = deps({
      "nominatim.openstreetmap.org": (url) =>
        decodeURIComponent(url).includes("100") ? [] : [{ lat: String(CENTER.lat), lon: String(CENTER.lng), display_name: "Rua Antonio de Godoy, Mirassol" }],
      overpass: overpassOk,
    });
    const [r] = await studyIn({ addresses: [{ text: "Rua Antonio de Godoy, 100" }], radius: 500, city: "Mirassol - SP" }, d, RIO_PRETO);
    expect(r.status).toBe("ok");
    expect(r.warnings.join(" ")).toMatch(/aproximada/);
  });
});
