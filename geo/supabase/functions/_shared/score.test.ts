import { describe, expect, it } from "vitest";
import { classifyCompetitor, normalizeName, scoreStudy, type StudyFacts } from "./score.ts";

const city = { households: 220032, apartments: 50722, cell_households_median: 19, cell_households_p90: 87 };

function facts(over: Partial<StudyFacts> = {}): StudyFacts {
  return {
    radiusM: 500,
    area: { households: 1800, houses: 1000, apartments: 800, pop_est: 4000 },
    city,
    competitors: [],
    movement: { roadClass: "secondary", magnets: 6, congestion: null },
    students: { superior: 0, schools: 3 },
    ...over,
  };
}

describe("normalizeName", () => {
  it("sem acento, minúsculo, sem espaços extras", () => {
    expect(normalizeName("  LAVÔ  Lavanderia ")).toBe("lavo lavanderia");
  });
});

describe("classifyCompetitor", () => {
  it("rede de autosserviço é direto", () => {
    expect(classifyCompetitor({ name: "LAVO LAVANDERIA", confirmed: false })).toBe("direto");
    expect(classifyCompetitor({ name: "Lavateria Centro", confirmed: false })).toBe("direto");
    expect(classifyCompetitor({ name: "60 Minutos Lavanderia", confirmed: false })).toBe("direto");
    expect(classifyCompetitor({ name: "Lavanderia Self Service Bom Jardim", confirmed: false })).toBe("direto");
  });
  it("industrial/hospitalar é ignorado", () => {
    expect(classifyCompetitor({ name: "JC MASTER CLEAN LAVANDERIA INDUSTRIAL", confirmed: true })).toBe("ignorado");
    expect(classifyCompetitor({ name: "Lavanderia Hospitalar SP", confirmed: true })).toBe("ignorado");
  });
  it("sem marca: confirmado funcionando = indireto, sem confirmação = não confirmado", () => {
    expect(classifyCompetitor({ name: "LAVANDERIA VITORIA", confirmed: true })).toBe("indireto");
    expect(classifyCompetitor({ name: "LAVANDERIA VITORIA", confirmed: false })).toBe("nao_confirmado");
  });
  it("fechado no Google e correção do vendedor mandam", () => {
    expect(classifyCompetitor({ name: "Lavateria", confirmed: true, closed: true })).toBe("ignorado");
    expect(classifyCompetitor({ name: "LAVANDERIA", confirmed: false, feedback: "direto" })).toBe("direto");
    expect(classifyCompetitor({ name: "Lavateria", confirmed: true, feedback: "nao_existe" })).toBe("ignorado");
  });
});

describe("scoreStudy", () => {
  it("4 de Março (3 concorrentes perto) perde para Castelo Branco (nenhum, muitos apartamentos)", () => {
    const quatroDeMarco = scoreStudy(
      facts({
        competitors: [
          { name: "Lavateria", dist_m: 120, class: "direto" },
          { name: "LAVANDERIA", dist_m: 300, class: "indireto" },
          { name: "60 Minutos", dist_m: 450, class: "direto" },
        ],
      }),
    );
    const casteloBranco = scoreStudy(facts({ area: { households: 2600, houses: 900, apartments: 1700, pop_est: 6000 } }));
    expect(casteloBranco.total).toBeGreaterThan(quatroDeMarco.total + 25);
    const comp = quatroDeMarco.parts.find((p) => p.key === "concorrencia")!;
    expect(comp.score).toBeLessThan(30);
    expect(comp.reasons.join(" ")).toMatch(/2 concorrentes diretos/);
  });

  it("sem concorrente = 100 em concorrência", () => {
    expect(scoreStudy(facts()).parts.find((p) => p.key === "concorrencia")!.score).toBe(100);
  });

  it("concorrente entre 500 m e 1 km pesa menos que um a 200 m", () => {
    const longe = scoreStudy(facts({ radiusM: 1000, competitors: [{ name: "x", dist_m: 800, class: "direto" }] }));
    const perto = scoreStudy(facts({ radiusM: 1000, competitors: [{ name: "x", dist_m: 200, class: "direto" }] }));
    const c = (r: ReturnType<typeof scoreStudy>) => r.parts.find((p) => p.key === "concorrencia")!.score;
    expect(c(longe)).toBeGreaterThan(c(perto));
  });

  it("ignorado não conta", () => {
    const r = scoreStudy(facts({ competitors: [{ name: "industrial", dist_m: 50, class: "ignorado" }] }));
    expect(r.parts.find((p) => p.key === "concorrencia")!.score).toBe(100);
  });

  it("mais domicílios e mais apartamentos que a cidade = demanda maior", () => {
    const pouco = scoreStudy(facts({ area: { households: 300, houses: 290, apartments: 10, pop_est: 800 } }));
    const muito = scoreStudy(facts({ area: { households: 2600, houses: 900, apartments: 1700, pop_est: 6000 } }));
    const d = (r: ReturnType<typeof scoreStudy>) => r.parts.find((p) => p.key === "demanda")!.score;
    expect(d(muito)).toBeGreaterThan(d(pouco) + 30);
    expect(d(muito)).toBeLessThanOrEqual(100);
  });

  it("movimento: avenida principal com ímãs = Alto; rua local sem nada = Baixo", () => {
    const alto = scoreStudy(facts({ movement: { roadClass: "primary", magnets: 12, congestion: 0.4 } }));
    const baixo = scoreStudy(facts({ movement: { roadClass: "residential", magnets: 0, congestion: null } }));
    expect(alto.parts.find((p) => p.key === "movimento")!.label).toBe("Alto");
    expect(baixo.parts.find((p) => p.key === "movimento")!.label).toBe("Baixo");
  });

  it("parte faltando (sem movimento) redistribui o peso e avisa", () => {
    const r = scoreStudy(facts({ movement: null }));
    expect(r.parts.find((p) => p.key === "movimento")).toBeUndefined();
    const weights = r.parts.reduce((s, p) => s + p.weight, 0);
    expect(weights).toBeCloseTo(1);
    expect(r.missing).toContain("movimento");
  });

  it("nota total entre 0 e 100 e pesos iniciais 35/35/20/10", () => {
    const r = scoreStudy(facts());
    expect(r.total).toBeGreaterThanOrEqual(0);
    expect(r.total).toBeLessThanOrEqual(100);
    expect(r.parts.map((p) => [p.key, p.weight])).toEqual([
      ["concorrencia", 0.35],
      ["demanda", 0.35],
      ["movimento", 0.2],
      ["estudantes", 0.1],
    ]);
  });
});
