import { describe, expect, it } from "vitest";
import { planPdfPlacement, rasterScale } from "./export2d";

describe("planPdfPlacement", () => {
  it("planta mais alta que larga vai em folha A3 em pé e ocupa quase toda a folha", () => {
    const p = planPdfPlacement(640, 926);
    expect(p.orientation).toBe("portrait");
    expect([p.pageW, p.pageH]).toEqual([297, 420]);
    expect(p.h).toBeGreaterThan(380);
    expect(p.w / p.h).toBeCloseTo(640 / 926, 5);
  });

  it("planta mais larga que alta vai em A3 deitada", () => {
    const p = planPdfPlacement(1200, 690);
    expect(p.orientation).toBe("landscape");
    expect([p.pageW, p.pageH]).toEqual([420, 297]);
    expect(p.w).toBeGreaterThan(390);
  });

  it("fica dentro das margens, abaixo do cabeçalho e centrada", () => {
    for (const [w, h] of [[640, 706], [560, 1726], [1200, 814]]) {
      const p = planPdfPlacement(w, h);
      expect(p.x).toBeGreaterThanOrEqual(10);
      expect(p.y).toBeGreaterThanOrEqual(p.headerY + 4);
      expect(p.x + p.w).toBeLessThanOrEqual(p.pageW - 10 + 1e-9);
      expect(p.y + p.h).toBeLessThanOrEqual(p.pageH - 10 + 1e-9);
      expect(p.x - 10).toBeCloseTo(p.pageW - 10 - (p.x + p.w), 5);
    }
  });

  it("é bem maior que a A4 deitada de antes", () => {
    // antes: A4 deitada, altura útil 267 mm → 640×926 saía com ~185 mm de altura
    expect(planPdfPlacement(640, 926).h).toBeGreaterThan(185 * 2);
  });
});

describe("rasterScale", () => {
  it("mira 300 dpi no tamanho impresso", () => {
    const r = rasterScale(640, 926, 270);
    expect(640 * r).toBeCloseTo((270 / 25.4) * 300, 0);
  });

  it("não passa de 16 milhões de pixels (limite de canvas do celular)", () => {
    const r = rasterScale(560, 1726, 400);
    expect(560 * r * 1726 * r).toBeLessThanOrEqual(16_000_000);
  });

  it("nunca fica abaixo da nitidez de antes (3x)", () => {
    expect(rasterScale(640, 706, 10)).toBeGreaterThanOrEqual(3);
  });
});
