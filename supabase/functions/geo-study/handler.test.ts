import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleGeoStudy, type GeoStudyDeps } from "./handler.ts";
import type { Caller } from "../_shared/http.ts";

const seller: Caller = { id: "u1", role: "empresa", companyId: "c1", isOwner: false };
const admin: Caller = { id: "a1", role: "admin", companyId: null, isOwner: false };
const post = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const STUDY = { addresses: [{ text: "Av. Bady Bassitt, 4000" }], radius: 500, city: "São José do Rio Preto - SP" };
let deps: GeoStudyDeps;

beforeEach(() => {
  deps = {
    allowedOrigin: "http://localhost:5173",
    getCaller: vi.fn(async () => seller),
    callGeo: vi.fn(async () => ({ status: 200, body: { results: [{ status: "ok" }] } })),
  };
});

describe("geo-study", () => {
  it("vendedor pede estudo: repassa ao geo com a empresa como cliente", async () => {
    const res = await handleGeoStudy(post(STUDY), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ results: [{ status: "ok" }] });
    expect(deps.callGeo).toHaveBeenCalledWith(STUDY, "company:c1");
  });

  it("admin usa o próprio id como cliente", async () => {
    deps.getCaller = vi.fn(async () => admin);
    await handleGeoStudy(post(STUDY), deps);
    expect(deps.callGeo).toHaveBeenCalledWith(STUDY, "admin:a1");
  });

  it("repassa só os campos conhecidos (nada de campo extra chega ao geo)", async () => {
    await handleGeoStudy(post({ ...STUDY, evil: "x" }), deps);
    expect(deps.callGeo).toHaveBeenCalledWith(STUDY, "company:c1");
    await handleGeoStudy(post({ action: "feedback", key: "lavanderia@1,2", verdict: "nao_existe", other: 1 }), deps);
    expect(deps.callGeo).toHaveBeenLastCalledWith({ action: "feedback", key: "lavanderia@1,2", verdict: "nao_existe" }, "company:c1");
    await handleGeoStudy(post({ action: "goto", q: "Rio Preto", radius: 9 }), deps);
    expect(deps.callGeo).toHaveBeenLastCalledWith({ action: "goto", q: "Rio Preto" }, "company:c1");
  });

  it("sem login 401; corpo inválido 400; preflight 200", async () => {
    deps.getCaller = vi.fn(async () => null);
    expect((await handleGeoStudy(post(STUDY), deps)).status).toBe(401);
    deps.getCaller = vi.fn(async () => seller);
    expect((await handleGeoStudy(new Request("http://x", { method: "POST", body: "{" }), deps)).status).toBe(400);
    expect((await handleGeoStudy(new Request("http://x", { method: "OPTIONS" }), deps)).status).toBe(200);
    expect(deps.callGeo).not.toHaveBeenCalled();
  });

  it("limite do dia e erro do geo chegam com mensagem amigável", async () => {
    deps.callGeo = vi.fn(async () => ({ status: 429, body: { error: "Limite de 30 estudos por dia atingido." } }));
    const res = await handleGeoStudy(post(STUDY), deps);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/30 estudos/);

    deps.callGeo = vi.fn(async () => {
      throw new Error("ECONNREFUSED 10.0.0.1 secret=abc");
    });
    const down = await handleGeoStudy(post(STUDY), deps);
    expect(down.status).toBe(502);
    expect(JSON.stringify(await down.json())).not.toMatch(/secret|ECONN/);
  });
});
