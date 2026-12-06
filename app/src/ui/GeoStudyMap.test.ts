import { describe, expect, it } from "vitest";
import type { AddressResult } from "../geo/geoStudy";
import { ADDRESS_COLORS, circlePolygon, studyGeoJson } from "./GeoStudyMap";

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

const base = {
  status: "ok",
  city: null,
  score: null,
  area: null,
  movement: null,
  students: null,
  warnings: [],
  sources: [],
} as unknown as AddressResult;

describe("studyGeoJson", () => {
  it("monta raios por endereço, sem repetir concorrentes, células e pontos compartilhados", () => {
    const comp = { key: "k1", name: "LAVA", lat: -20.8, lng: -49.38, dist_m: 100, class: "direto", sources: [], reviews: null, rating: null };
    const a = {
      ...base,
      input: "a",
      location: { lat: -20.8, lng: -49.38, label: "A" },
      competitors: [comp, { ...comp, key: "k2", class: "ignorado" }],
      cells: [[-49.38, -20.8, 40]],
      points: [{ kind: "superior", name: null, lat: -20.81, lng: -49.38 }],
    } as unknown as AddressResult;
    const b = { ...a, input: "b", location: { lat: -20.81, lng: -49.37, label: "B" } } as AddressResult;
    const g = studyGeoJson([a, b, { ...base, input: "c", location: null, competitors: [], points: [] } as unknown as AddressResult], 500);
    expect(g.raios.features.map((f) => f.properties.color)).toEqual([ADDRESS_COLORS[0], ADDRESS_COLORS[1]]);
    expect(g.concorrentes.features).toHaveLength(1);
    expect(g.concorrentes.features[0].properties).toMatchObject({ color: "#dc2626", label: "LAVA · 100 m" });
    expect(g.moradias.features).toEqual([{ type: "Feature", properties: { households: 40 }, geometry: { type: "Point", coordinates: [-49.38, -20.8] } }]);
    expect(g.pontos.features[0].properties).toEqual({ kind: "superior", label: "Faculdade" });
  });

  it("aceita resultado sem células (versão antiga do servidor)", () => {
    const r = { ...base, input: "a", location: { lat: 0, lng: 0, label: "A" }, competitors: [], points: [] } as unknown as AddressResult;
    expect(studyGeoJson([r], 500).moradias.features).toEqual([]);
  });
});
