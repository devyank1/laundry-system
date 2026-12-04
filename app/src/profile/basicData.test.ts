import { describe, expect, it } from "vitest";
import { accountSubtitle } from "./basicData";

describe("subtítulo da conta", () => {
  it("junta cargo e empresa", () => {
    expect(accountSubtitle({ jobTitle: "Líder técnico", companyName: "Lavanderia Azul", isAdmin: false })).toBe("Líder técnico · Lavanderia Azul");
    expect(accountSubtitle({ jobTitle: "Líder técnico", companyName: null, isAdmin: true })).toBe("Líder técnico · Sua Lavanderia 3D");
    expect(accountSubtitle({ jobTitle: null, companyName: null, isAdmin: true })).toBe("Sua Lavanderia 3D");
  });
});
