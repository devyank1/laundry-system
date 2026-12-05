import { describe, expect, it } from "vitest";
import { circlePolygon } from "./GeoStudyMap";

describe("circlePolygon", () => {
  it("fecha o anel e fica a ~500 m do centro", () => {
    const ring = circlePolygon(-20.8, -49.38, 500, 8);
    expect(ring).toHaveLength(9);
    expect(ring[0]).toEqual(ring[8]);
    const [lng, lat] = ring[2]; // 90°: só latitude muda
    expect((lat + 20.8) * 111_320).toBeCloseTo(500, 0);
    expect(lng).toBeCloseTo(-49.38, 6);
  });
});
