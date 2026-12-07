import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { AddressResult, CompetitorClass } from "../geo/geoStudy";

// Mapa do estudo: MapLibre com o mapa gratuito do OpenFreeMap (sem chave).
// É a tela principal do estudo: raios, população no raio, concorrentes e escolas
// viram camadas que se ligam e desligam. Também serve para marcar o ponto da
// lavanderia com um clique. A biblioteca carrega sob demanda.
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
export const ADDRESS_COLORS = ["#2563eb", "#7c3aed", "#0d9488"];
export const CLASS_COLOR: Record<CompetitorClass, string> = {
  direto: "#dc2626",
  indireto: "#f59e0b",
  nao_confirmado: "#94a3b8",
  ignorado: "#cbd5e1",
};
const BRAZIL: [number, number] = [-51.9, -14.2];

// Chave do Google Maps só para o navegador (trava de domínio no Google Cloud).
// Com ela, o mapa é o do Google e pode mostrar o que só o Google achou;
// sem ela, fica o mapa gratuito (MapLibre) e esses lugares só aparecem na lista.
export const GOOGLE_MAPS_BROWSER_KEY: string = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY ?? "";
/** O mapa em uso pode mostrar lugares que só o Google achou (termos do Google Maps). */
export const MAP_SHOWS_GOOGLE_PLACES = GOOGLE_MAPS_BROWSER_KEY !== "";

export interface MapLayers {
  raios: boolean;
  populacao: boolean;
  concorrentes: boolean;
  pontos: boolean;
}

export type LatLng = { lat: number; lng: number };

/** Texto da população estimada dentro do raio. */
export const fmtPeople = (n: number) => `≈ ${Math.round(n).toLocaleString("pt-BR")} pessoas`;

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
export function studyGeoJson(results: AddressResult[], radius: number, opts: { googleMap?: boolean } = {}) {
  const raios: Feature[] = [];
  const concorrentes: Feature[] = [];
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
      // Só o Google achou: os termos do Google Maps não deixam mostrar num mapa que não seja do Google.
      if (c.class === "ignorado" || (c.onMap === false && !opts.googleMap) || seen.has(`c${c.key}`)) continue;
      seen.add(`c${c.key}`);
      concorrentes.push(point(c.lng, c.lat, { color: CLASS_COLOR[c.class], label: `${c.name} · ${c.dist_m} m` }));
    }
    for (const p of r.points) {
      const k = `p${p.lng},${p.lat}`;
      if (seen.has(k)) continue;
      seen.add(k);
      pontos.push(point(p.lng, p.lat, { kind: p.kind, label: p.name ?? (p.kind === "superior" ? "Faculdade" : "Escola") }));
    }
  });
  return { raios: collection(raios), concorrentes: collection(concorrentes), pontos: collection(pontos) };
}

type MapLib = typeof import("maplibre-gl");
type MapInstance = import("maplibre-gl").Map;
type MarkerInstance = import("maplibre-gl").Marker;

const LAYER_IDS: Record<"raios" | "concorrentes" | "pontos", string[]> = {
  raios: ["raios-fill", "raios-line"],
  concorrentes: ["concorrentes"],
  pontos: ["pontos"],
};

export function pinElement(n: number, color: string, label: string, onClick?: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "geo-map-pin";
  el.style.background = color;
  el.textContent = String(n);
  el.setAttribute("aria-label", label);
  if (onClick) el.addEventListener("click", onClick);
  return el;
}

export interface GeoStudyMapProps {
  results: AddressResult[];
  radius: number;
  selected: number | null;
  onSelect: (i: number) => void;
  layers: MapLayers;
  /** pontos marcados no formulário, antes do estudo (índice = número do endereço - 1) */
  draft?: (LatLng | null)[];
  /** endereço sendo marcado com um clique no mapa, ou null */
  picking?: number | null;
  onPick?: (p: LatLng) => void;
  /** caixa "Ir para…": leva o mapa até o lugar (n muda a cada busca) */
  focus?: { lat: number; lng: number; bounds: [[number, number], [number, number]] | null; n: number } | null;
}

const GoogleStudyMap = lazy(() => import("./GoogleStudyMap"));

/** Mapa do estudo: o do Google quando há chave do navegador; senão o gratuito. */
export function GeoStudyMap(props: GeoStudyMapProps) {
  if (!MAP_SHOWS_GOOGLE_PLACES) return <FreeStudyMap {...props} />;
  return (
    <Suspense fallback={<div className="geo-map" data-testid="geo-map" />}>
      <GoogleStudyMap {...props} apiKey={GOOGLE_MAPS_BROWSER_KEY} />
    </Suspense>
  );
}

function FreeStudyMap({
  results,
  radius,
  selected,
  onSelect,
  layers,
  draft = [],
  picking = null,
  onPick,
  focus = null,
}: GeoStudyMapProps) {
  const ref = useRef<HTMLDivElement>(null);
  const lib = useRef<MapLib | null>(null);
  const map = useRef<MapInstance | null>(null);
  const markers = useRef<MarkerInstance[]>([]);
  const labels = useRef<MarkerInstance[]>([]);
  const drafts = useRef<MarkerInstance[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = useRef({ onSelect, picking, onPick });
  live.current = { onSelect, picking, onPick };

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
          for (const id of ["raios", "concorrentes", "pontos"]) m.addSource(id, { type: "geojson", data: empty });
          m.addLayer({ id: "raios-fill", type: "fill", source: "raios", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.08 } });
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
              if (live.current.picking !== null) return;
              const f = e.features?.[0];
              if (!f) return;
              new maplibre.Popup({ offset: 10, className: "geo-popup" }).setLngLat(e.lngLat).setText(String(f.properties?.label ?? "")).addTo(m);
            });
            m.on("mouseenter", id, () => {
              if (live.current.picking === null) m.getCanvas().style.cursor = "pointer";
            });
            m.on("mouseleave", id, () => {
              if (live.current.picking === null) m.getCanvas().style.cursor = "";
            });
          }
          m.on("click", (e) => {
            const { picking: p, onPick: cb } = live.current;
            if (p !== null && cb) cb({ lat: e.lngLat.lat, lng: e.lngLat.lng });
          });
          if (!disposed) setReady(true);
        });
      } catch {
        if (!disposed) setFailed(true);
      }
    })();
    return () => {
      disposed = true;
      for (const list of [markers, labels, drafts]) {
        list.current.forEach((mk) => mk.remove());
        list.current = [];
      }
      map.current?.remove();
      map.current = null;
    };
  }, []);

  // Novos resultados: camadas, pinos numerados, população no raio e enquadramento.
  useEffect(() => {
    const m = map.current;
    const maplibre = lib.current;
    if (!ready || !m || !maplibre) return;
    const data = studyGeoJson(results, radius);
    for (const id of ["raios", "concorrentes", "pontos"] as const) {
      (m.getSource(id) as { setData(d: unknown): void } | undefined)?.setData(data[id]);
    }
    for (const list of [markers, labels]) {
      list.current.forEach((mk) => mk.remove());
      list.current = [];
    }
    const bounds = new maplibre.LngLatBounds();
    results.forEach((r, i) => {
      if (!r.location) return;
      const color = ADDRESS_COLORS[i % ADDRESS_COLORS.length];
      const el = pinElement(i + 1, color, `Endereço ${i + 1}: ${r.location.label}`, () => live.current.onSelect(i));
      markers.current.push(new maplibre.Marker({ element: el }).setLngLat([r.location.lng, r.location.lat]).addTo(m));
      const ring = circlePolygon(r.location.lat, r.location.lng, radius);
      ring.forEach((p) => bounds.extend(p));
      if (r.area) {
        // Etiqueta na borda de cima do raio: quantas pessoas moram dentro dele.
        const tag = document.createElement("div");
        tag.className = "geo-pop-tag";
        tag.style.borderColor = color;
        tag.textContent = fmtPeople(r.area.pop_est);
        const top = ring[Math.round(ring.length / 4)];
        labels.current.push(new maplibre.Marker({ element: tag, anchor: "bottom" }).setLngLat(top).addTo(m));
      }
    });
    if (!bounds.isEmpty()) m.fitBounds(bounds, { padding: 64, duration: 600 });
  }, [ready, results, radius]);

  // Pontos marcados no formulário (antes do estudo).
  useEffect(() => {
    const m = map.current;
    const maplibre = lib.current;
    if (!ready || !m || !maplibre) return;
    drafts.current.forEach((mk) => mk.remove());
    drafts.current = [];
    if (results.length) return;
    draft.forEach((p, i) => {
      if (!p) return;
      const el = pinElement(i + 1, ADDRESS_COLORS[i % ADDRESS_COLORS.length], `Ponto marcado ${i + 1}`);
      el.classList.add("geo-map-pin-draft");
      drafts.current.push(new maplibre.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(m));
    });
  }, [ready, draft, results]);

  // Caixa "Ir para…": enquadra o lugar achado.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !focus) return;
    if (focus.bounds) m.fitBounds(focus.bounds, { padding: 32, duration: 800, maxZoom: 16 });
    else m.flyTo({ center: [focus.lng, focus.lat], zoom: 15, duration: 800 });
  }, [ready, focus]);

  // Modo de marcar ponto: cursor em cruz.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    m.getCanvas().style.cursor = picking !== null ? "crosshair" : "";
  }, [ready, picking]);

  // Liga e desliga as camadas.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    for (const key of Object.keys(LAYER_IDS) as (keyof typeof LAYER_IDS)[]) {
      for (const id of LAYER_IDS[key]) if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", layers[key] ? "visible" : "none");
    }
    labels.current.forEach((mk) => (mk.getElement().style.display = layers.populacao ? "" : "none"));
  }, [ready, layers, results]);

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
      { padding: 64, duration: 600 },
    );
    markers.current.forEach((mk, i) => mk.getElement().classList.toggle("geo-map-pin-active", i === selected));
  }, [ready, selected, results, radius]);

  if (failed) return <p className="cd-muted geo-map-failed">Não foi possível carregar o mapa agora.</p>;
  return <div ref={ref} className="geo-map" data-testid="geo-map" />;
}
