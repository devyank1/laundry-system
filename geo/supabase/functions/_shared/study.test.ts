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
  });

  it("coordenada direta não chama o geocodificador", async () => {
    const d = deps({ overpass: overpassOk });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.status).toBe("ok");
    expect(String((d.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c[0]))).not.toMatch(/nominatim/);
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

  it("OSM fora do ar: estudo sai sem movimento, com aviso", async () => {
    const d = deps({ overpass: () => new Error("down") });
    const [r] = await runStudy({ addresses: [{ lat: CENTER.lat, lng: CENTER.lng }], radius: 500 }, d);
    expect(r.status).toBe("ok");
    expect(r.movement).toBeNull();
    expect(r.score!.missing).toContain("movimento");
    expect(r.warnings.join(" ")).toMatch(/OpenStreetMap/);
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

import { parseAddress } from "./study.ts";

describe("parseAddress", () => {
  it("separa rua, número e cidade; expande abreviações", () => {
    expect(parseAddress("Av. Pres. Castelo Branco, 1000", "São José do Rio Preto - SP")).toEqual({
      street: "avenida presidente castelo branco", number: 1000, city: "sao jose do rio preto", uf: "SP",
    });
    expect(parseAddress("R. São Paulo 55 - Centro, Rio Preto/SP")).toMatchObject({ street: "rua sao paulo", number: 55, city: "rio preto", uf: "SP" });
    expect(parseAddress("Rua Sem Numero", "Campinas")).toMatchObject({ street: "rua sem numero", number: null, city: "campinas", uf: null });
  });
});

describe("runStudy com geocodificador do CNEFE", () => {
  it("usa o CNEFE quando acha a rua e não chama o Nominatim", async () => {
    const d = deps(
      { overpass: overpassOk },
      { geocodeCnefe: async () => ({ status: "ok", lat: CENTER.lat, lng: CENTER.lng, number: 3628, street: "AVENIDA ALBERTO ANDALO", similarity: 1, city: "São José do Rio Preto", uf: "SP" }) },
    );
    const [r] = await runStudy({ addresses: [{ text: "Av Alberto Andaló, 3000" }], radius: 500, city: "São José do Rio Preto - SP" }, d);
    expect(r.status).toBe("ok");
    expect(r.location!.label).toBe("AVENIDA ALBERTO ANDALO, 3628 · São José do Rio Preto/SP");
    expect(r.warnings.join(" ")).toMatch(/número mais próximo encontrado: 3628/);
    expect(r.sources.map((s) => s.id)).not.toContain("nominatim");
  });

  it("rua não encontrada no CNEFE cai no Nominatim", async () => {
    const d = deps(
      { "nominatim.openstreetmap.org": () => [{ lat: String(CENTER.lat), lon: String(CENTER.lng), display_name: "Rua X" }], overpass: overpassOk },
      { geocodeCnefe: async () => ({ status: "rua_nao_encontrada" }) },
    );
    const [r] = await runStudy({ addresses: [{ text: "Rua X, 10" }], radius: 500, city: "Rio Preto" }, d);
    expect(r.status).toBe("ok");
    expect(r.sources.map((s) => s.id)).toContain("nominatim");
  });
});
