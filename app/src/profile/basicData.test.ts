import { describe, expect, it } from "vitest";
import { ageFrom, birthDateProblem, JOB_TITLES, accountSubtitle } from "./basicData";

const today = new Date(2026, 11, 3); // 3 de dezembro de 2026

describe("dados básicos", () => {
  it("lista de cargos tem os da equipe", () => {
    expect(JOB_TITLES).toContain("Representante de vendas");
    expect(JOB_TITLES).toContain("Líder técnico");
  });

  it("idade conta o aniversário do ano", () => {
    expect(ageFrom("1990-12-03", today)).toBe(36);
    expect(ageFrom("1990-12-04", today)).toBe(35);
    expect(ageFrom(null, today)).toBeNull();
  });

  it("data de nascimento: obrigatória, 16 a 100 anos", () => {
    expect(birthDateProblem("", today)).toBe("Informe sua data de nascimento.");
    expect(birthDateProblem("2015-01-01", today)).toBe("Data de nascimento inválida (16 a 100 anos).");
    expect(birthDateProblem("1900-01-01", today)).toBe("Data de nascimento inválida (16 a 100 anos).");
    expect(birthDateProblem("1990-05-10", today)).toBeNull();
  });

  it("subtítulo da conta junta cargo e empresa", () => {
    expect(accountSubtitle({ jobTitle: "Líder técnico", companyName: "Lavanderia Azul", isAdmin: false })).toBe("Líder técnico · Lavanderia Azul");
    expect(accountSubtitle({ jobTitle: "Líder técnico", companyName: null, isAdmin: true })).toBe("Líder técnico · Sua Lavanderia 3D");
    expect(accountSubtitle({ jobTitle: null, companyName: null, isAdmin: true })).toBe("Sua Lavanderia 3D");
  });
});
