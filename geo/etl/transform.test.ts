import { describe, expect, it } from "vitest";
import {
  CELL_DEG,
  aggregateCells,
  cellId,
  classifyEstablishment,
  householdKind,
  parseCsvLine,
  popPerHousehold,
  setorKey,
} from "./transform.ts";

describe("parseCsvLine", () => {
  it("separa por ; e por , com aspas", () => {
    expect(parseCsvLine("a;b;;c", ";")).toEqual(["a", "b", "", "c"]);
    expect(parseCsvLine('1,"São Paulo, SP",3', ",")).toEqual(["1", "São Paulo, SP", "3"]);
  });
});

describe("setorKey", () => {
  it("tira o sufixo P do código de setor do CNEFE", () => {
    expect(setorKey("354980505000781P")).toBe("354980505000781");
    expect(setorKey("354980505000781")).toBe("354980505000781");
  });
});

describe("cellId", () => {
  it("pontos a menos de uma célula caem juntos; vizinhos separam", () => {
    expect(cellId(-20.8201, -49.3801)).toBe(cellId(-20.8202, -49.3802));
    expect(cellId(-20.8201, -49.3801)).not.toBe(cellId(-20.8201 + CELL_DEG, -49.3801));
  });
});

describe("householdKind", () => {
  it("lê o tipo de domicílio do CNEFE", () => {
    expect(householdKind("1", "101")).toBe("houses");
    expect(householdKind("1", "102")).toBe("condo_houses");
    expect(householdKind("1", "103")).toBe("apartments");
    expect(householdKind("1", "104")).toBe("other");
    expect(householdKind("6", "")).toBeNull();
  });
});

describe("classifyEstablishment", () => {
  it("lavanderia pelo nome, ensino superior pelo nome, escola e saúde pela espécie", () => {
    expect(classifyEstablishment("6", "LAVO LAVANDERIA")).toBe("lavanderia");
    expect(classifyEstablishment("6", "Lavanderia Self Service")).toBe("lavanderia");
    expect(classifyEstablishment("4", "UNIVERSIDADE PAULISTA")).toBe("superior");
    expect(classifyEstablishment("4", "FACULDADE DE MEDICINA")).toBe("superior");
    expect(classifyEstablishment("4", "EMEF JOAO")).toBe("ensino");
    expect(classifyEstablishment("5", "UBS VILA")).toBe("saude");
    expect(classifyEstablishment("6", "PADARIA")).toBeNull();
    expect(classifyEstablishment("1", "")).toBeNull();
  });
});

describe("popPerHousehold", () => {
  it("pessoas por domicílio particular do setor; sigilo ou zero vira null", () => {
    expect(popPerHousehold("928", "376")).toBeCloseTo(928 / 376);
    expect(popPerHousehold("x", "376")).toBeNull();
    expect(popPerHousehold("10", "0")).toBeNull();
    expect(popPerHousehold("", "")).toBeNull();
  });
});

describe("aggregateCells", () => {
  it("soma por célula, centróide dos domicílios e população pelo setor (média da cidade se faltar)", () => {
    const pop = new Map([["S1", 3]]);
    const cells = aggregateCells(
      [
        { lat: -20.8201, lng: -49.3801, setor: "S1", kind: "apartments" },
        { lat: -20.8203, lng: -49.3803, setor: "S1", kind: "houses" },
        { lat: -20.8202, lng: -49.3802, setor: "S2", kind: "houses" },
      ],
      pop,
      2.5,
    );
    expect(cells).toHaveLength(1);
    const c = cells[0];
    expect([c.houses, c.apartments, c.condo_houses, c.other]).toEqual([2, 1, 0, 0]);
    expect(c.pop_est).toBeCloseTo(3 + 3 + 2.5);
    expect(c.lat).toBeCloseTo(-20.8202);
    expect(c.lng).toBeCloseTo(-49.3802);
  });
});

import { normalizeText, streetPoints } from "./transform.ts";

describe("streetPoints", () => {
  it("um ponto por rua a cada 10 números; ignora sem número", () => {
    const base = { tipo: "AVENIDA", titulo: "PRESIDENTE", nome: "CASTELO BRANCO", lat: -20.8, lng: -49.3 };
    const pts = streetPoints([
      { ...base, numero: "1001" },
      { ...base, numero: "1005" },
      { ...base, numero: "1012" },
      { ...base, numero: "0" },
      { ...base, numero: "" },
      { tipo: "RUA", titulo: "", nome: "SÃO PAULO", numero: "7", lat: 1, lng: 2 },
    ]);
    expect(pts.map((p) => [p.street, p.number])).toEqual([
      ["avenida presidente castelo branco", 1001],
      ["avenida presidente castelo branco", 1012],
      ["rua sao paulo", 7],
    ]);
    expect(pts[2].street_label).toBe("RUA SÃO PAULO");
  });
  it("normalizeText", () => {
    expect(normalizeText("  São José do Rio-Preto ")).toBe("sao jose do rio preto");
  });
});
