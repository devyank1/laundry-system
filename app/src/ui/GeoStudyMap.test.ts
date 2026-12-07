import { describe, expect, it } from "vitest";
import type { AddressResult } from "../geo/geoStudy";
import { ADDRESS_COLORS, circlePolygon, fmtPeople, studyGeoJson } from "./GeoStudyMap";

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
  it("monta raios por endereço, sem repetir concorrentes e pontos compartilhados", () => {
    const comp = { key: "k1", name: "LAVA", lat: -20.8, lng: -49.38, dist_m: 100, class: "direto", sources: [], reviews: null, rating: null };
    const a = {
      ...base,
      input: "a",
      location: { lat: -20.8, lng: -49.38, label: "A" },
      competitors: [comp, { ...comp, key: "k2", class: "ignorado" }],
      points: [{ kind: "superior", name: null, lat: -20.81, lng: -49.38 }],
    } as unknown as AddressResult;
    const b = { ...a, input: "b", location: { lat: -20.81, lng: -49.37, label: "B" } } as AddressResult;
    const g = studyGeoJson([a, b, { ...base, input: "c", location: null, competitors: [], points: [] } as unknown as AddressResult], 500);
    expect(g.raios.features.map((f) => f.properties.color)).toEqual([ADDRESS_COLORS[0], ADDRESS_COLORS[1]]);
    expect(g.concorrentes.features).toHaveLength(1);
    expect(g.concorrentes.features[0].properties).toMatchObject({ color: "#dc2626", label: "LAVA · 100 m" });
    expect(g.pontos.features).toHaveLength(1);
    // Concorrente só do Google não vai para o mapa (termos do Google Maps).
    const onlyGoogle = { ...a, competitors: [{ ...comp, key: "gpid:x", onMap: false }] } as unknown as AddressResult;
    expect(studyGeoJson([onlyGoogle], 500).concorrentes.features).toHaveLength(0);
    // No mapa do Google, o que só o Google achou pode aparecer.
    expect(studyGeoJson([onlyGoogle], 500, { googleMap: true }).concorrentes.features).toHaveLength(1);
    expect(g.pontos.features[0].properties).toEqual({ kind: "superior", label: "Faculdade" });
  });

  it("população no raio em texto curto", () => {
    expect(fmtPeople(5341.4)).toBe("≈ 5.341 pessoas");
  });
});
