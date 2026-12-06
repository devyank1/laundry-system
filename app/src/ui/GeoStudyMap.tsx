import { useEffect, useRef, useState } from "react";
import type { AddressResult, CompetitorClass } from "../geo/geoStudy";

// Mapa do estudo: MapLibre com o mapa gratuito do OpenFreeMap (sem chave).
// É a tela principal do estudo: raios, concorrentes, mancha de moradias e
// escolas viram camadas que se ligam e desligam. A biblioteca carrega sob demanda.
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
export const ADDRESS_COLORS = ["#2563eb", "#7c3aed", "#0d9488"];
const CLASS_COLOR: Record<CompetitorClass, string> = {
  direto: "#dc2626",
  indireto: "#f59e0b",
  nao_confirmado: "#94a3b8",
  ignorado: "#cbd5e1",
};
const BRAZIL: [number, number] = [-51.9, -14.2];

export interface MapLayers {
  raios: boolean;
  concorrentes: boolean;
  moradias: boolean;
  pontos: boolean;
}

/** Polígono aproximado de um círculo (para mostrar o raio). */
export function circlePolygon(lat: number, lng: number, radiusM: number, steps = 64): [number, number][] {
  const out: [number, number][] = [];
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    out.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return out;
}

type Feature = { type: "Feature"; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } };
const collection = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });
const point = (lng: number, lat: number, properties: Record<string, unknown>): Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "Point", coordinates: [lng, lat] },
});

/** Monta as camadas do estudo em GeoJSON (sem o mapa: testável). */
export function studyGeoJson(results: AddressResult[], radius: number) {
  const raios: Feature[] = [];
  const concorrentes: Feature[] = [];
  const moradias: Feature[] = [];
  const pontos: Feature[] = [];
  const seen = new Set<string>();
  results.forEach((r, i) => {
    if (!r.location) return;
    raios.push({
      type: "Feature",
      properties: { color: ADDRESS_COLORS[i % ADDRESS_COLORS.length] },
      geometry: { type: "Polygon", coordinates: [circlePolygon(r.location.lat, r.location.lng, radius)] },
    });
    for (const c of r.competitors) {
      if (c.class === "ignorado" || seen.has(`c${c.key}`)) continue;
      seen.add(`c${c.key}`);
      concorrentes.push(point(c.lng, c.lat, { color: CLASS_COLOR[c.class], label: `${c.name} · ${c.dist_m} m` }));
    }
    for (const [lng, lat, households] of r.cells ?? []) {
      const k = `m${lng},${lat}`;
      if (seen.has(k)) continue;
      seen.add(k);
      moradias.push(point(lng, lat, { households }));
    }
    for (const p of r.points) {
      const k = `p${p.lng},${p.lat}`;
      if (seen.has(k)) continue;
      seen.add(k);
      pontos.push(point(p.lng, p.lat, { kind: p.kind, label: p.name ?? (p.kind === "superior" ? "Faculdade" : "Escola") }));
    }
  });
  return {
    raios: collection(raios),
    concorrentes: collection(concorrentes),
    moradias: collection(moradias),
    pontos: collection(pontos),
  };
}

type MapLib = typeof import("maplibre-gl");
type MapInstance = import("maplibre-gl").Map;
type MarkerInstance = import("maplibre-gl").Marker;

const LAYER_IDS: Record<keyof MapLayers, string[]> = {
  raios: ["raios-fill", "raios-line"],
  concorrentes: ["concorrentes"],
  moradias: ["moradias"],
  pontos: ["pontos"],
};

export function GeoStudyMap({
  results,
  radius,
  selected,
  onSelect,
  layers,
}: {
  results: AddressResult[];
  radius: number;
  selected: number | null;
  onSelect: (i: number) => void;
  layers: MapLayers;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lib = useRef<MapLib | null>(null);
  const map = useRef<MapInstance | null>(null);
  const markers = useRef<MarkerInstance[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Cria o mapa uma vez, com as fontes vazias.
  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        const maplibre = (await import("maplibre-gl")).default;
        await import("maplibre-gl/dist/maplibre-gl.css");
        if (disposed || !ref.current) return;
        lib.current = maplibre;
        const m = new maplibre.Map({ container: ref.current, style: STYLE_URL, center: BRAZIL, zoom: 3.4, attributionControl: { compact: true } });
        map.current = m;
        m.addControl(new maplibre.NavigationControl({ showCompass: false }), "bottom-right");
        m.on("load", () => {
          const empty = collection([]);
          for (const id of ["raios", "concorrentes", "moradias", "pontos"]) m.addSource(id, { type: "geojson", data: empty });
          m.addLayer({
            id: "moradias",
            type: "heatmap",
            source: "moradias",
            paint: {
              "heatmap-weight": ["interpolate", ["linear"], ["get", "households"], 0, 0, 120, 1],
              "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 12, 14, 16, 40],
              "heatmap-opacity": 0.55,
              "heatmap-color": [
                "interpolate", ["linear"], ["heatmap-density"],
                0, "rgba(0,0,0,0)",
                0.2, "#fde68a",
                0.5, "#fb923c",
                0.8, "#ea580c",
                1, "#9a3412",
              ],
            },
          });
          m.addLayer({ id: "raios-fill", type: "fill", source: "raios", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.07 } });
          m.addLayer({ id: "raios-line", type: "line", source: "raios", paint: { "line-color": ["get", "color"], "line-width": 2 } });
          m.addLayer({
            id: "pontos",
            type: "circle",
            source: "pontos",
            paint: {
              "circle-radius": ["match", ["get", "kind"], "superior", 6, 4],
              "circle-color": ["match", ["get", "kind"], "superior", "#4f46e5", "#16a34a"],
              "circle-stroke-color": "#fff",
              "circle-stroke-width": 1.5,
            },
          });
          m.addLayer({
            id: "concorrentes",
            type: "circle",
            source: "concorrentes",
            paint: { "circle-radius": 7, "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-stroke-width": 2 },
          });
          for (const id of ["concorrentes", "pontos"]) {
            m.on("click", id, (e) => {
              const f = e.features?.[0];
              if (!f) return;
              new maplibre.Popup({ offset: 10 }).setLngLat(e.lngLat).setText(String(f.properties?.label ?? "")).addTo(m);
            });
            m.on("mouseenter", id, () => (m.getCanvas().style.cursor = "pointer"));
            m.on("mouseleave", id, () => (m.getCanvas().style.cursor = ""));
          }
          if (!disposed) setReady(true);
        });
      } catch {
        if (!disposed) setFailed(true);
      }
    })();
    return () => {
      disposed = true;
      markers.current.forEach((mk) => mk.remove());
      markers.current = [];
      map.current?.remove();
      map.current = null;
    };
  }, []);

  // Novos resultados: atualiza as camadas, os pinos numerados e o enquadramento.
  useEffect(() => {
    const m = map.current;
    const maplibre = lib.current;
    if (!ready || !m || !maplibre) return;
    const data = studyGeoJson(results, radius);
    for (const id of ["raios", "concorrentes", "moradias", "pontos"] as const) {
      (m.getSource(id) as { setData(d: unknown): void } | undefined)?.setData(data[id]);
    }
    markers.current.forEach((mk) => mk.remove());
    markers.current = [];
    const bounds = new maplibre.LngLatBounds();
    results.forEach((r, i) => {
      if (!r.location) return;
      const el = document.createElement("button");
      el.type = "button";
      el.className = "geo-map-pin";
      el.style.background = ADDRESS_COLORS[i % ADDRESS_COLORS.length];
      el.textContent = String(i + 1);
      el.setAttribute("aria-label", `Endereço ${i + 1}: ${r.location.label}`);
      el.addEventListener("click", () => onSelectRef.current(i));
      markers.current.push(new maplibre.Marker({ element: el }).setLngLat([r.location.lng, r.location.lat]).addTo(m));
      circlePolygon(r.location.lat, r.location.lng, radius).forEach((p) => bounds.extend(p));
    });
    if (!bounds.isEmpty()) m.fitBounds(bounds, { padding: 48, duration: 600 });
  }, [ready, results, radius]);

  // Liga e desliga as camadas.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    for (const key of Object.keys(LAYER_IDS) as (keyof MapLayers)[]) {
      for (const id of LAYER_IDS[key]) if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", layers[key] ? "visible" : "none");
    }
  }, [ready, layers]);

  // Endereço escolhido na lista: centra o mapa nele.
  useEffect(() => {
    const m = map.current;
    const loc = selected !== null ? results[selected]?.location : null;
    if (!ready || !m || !loc) return;
    const ring = circlePolygon(loc.lat, loc.lng, radius);
    const lngs = ring.map((p) => p[0]);
    const lats = ring.map((p) => p[1]);
    m.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: 48, duration: 600 },
    );
    markers.current.forEach((mk, i) => mk.getElement().classList.toggle("geo-map-pin-active", i === selected));
  }, [ready, selected, results, radius]);

  if (failed) return <p className="cd-muted geo-map-failed">Não foi possível carregar o mapa agora.</p>;
  return <div ref={ref} className="geo-map" data-testid="geo-map" />;
}
