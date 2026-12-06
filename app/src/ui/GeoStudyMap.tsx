import { useEffect, useRef, useState } from "react";
import type { AddressResult, CompetitorClass } from "../geo/geoStudy";

// Mapa do estudo: MapLibre com o mapa gratuito do OpenFreeMap (sem chave).
// A biblioteca é carregada só quando o mapa aparece.
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const ADDRESS_COLORS = ["#2563eb", "#7c3aed", "#0d9488"];
const CLASS_COLOR: Record<CompetitorClass, string> = {
  direto: "#dc2626",
  indireto: "#f59e0b",
  nao_confirmado: "#94a3b8",
  ignorado: "#cbd5e1",
};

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

export function GeoStudyMap({ results, radius }: { results: AddressResult[]; radius: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let disposed = false;
    let map: { remove(): void } | null = null;
    void (async () => {
      try {
        const maplibre = (await import("maplibre-gl")).default;
        await import("maplibre-gl/dist/maplibre-gl.css");
        if (disposed || !ref.current) return;
        const located = results.filter((r) => r.location);
        const m = new maplibre.Map({ container: ref.current, style: STYLE_URL, attributionControl: { compact: true } });
        map = m;
        m.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-right");
        const bounds = new maplibre.LngLatBounds();
        located.forEach((r, i) => {
          const ring = circlePolygon(r.location!.lat, r.location!.lng, radius);
          ring.forEach((p) => bounds.extend(p));
          const color = ADDRESS_COLORS[i % ADDRESS_COLORS.length];
          m.on("load", () => {
            m.addSource(`raio-${i}`, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } } });
            m.addLayer({ id: `raio-${i}-fill`, type: "fill", source: `raio-${i}`, paint: { "fill-color": color, "fill-opacity": 0.08 } });
            m.addLayer({ id: `raio-${i}-line`, type: "line", source: `raio-${i}`, paint: { "line-color": color, "line-width": 1.5 } });
          });
          new maplibre.Marker({ color })
            .setLngLat([r.location!.lng, r.location!.lat])
            .setPopup(new maplibre.Popup({ offset: 24 }).setText(`${i + 1}. ${r.location!.label}`))
            .addTo(m);
          for (const c of r.competitors) {
            const el = document.createElement("div");
            el.className = "geo-dot";
            el.style.background = CLASS_COLOR[c.class];
            new maplibre.Marker({ element: el })
              .setLngLat([c.lng, c.lat])
              .setPopup(new maplibre.Popup({ offset: 8 }).setText(`${c.name} · ${c.dist_m} m`))
              .addTo(m);
          }
        });
        if (!bounds.isEmpty()) m.fitBounds(bounds, { padding: 32, duration: 0 });
      } catch {
        if (!disposed) setFailed(true);
      }
    })();
    return () => {
      disposed = true;
      map?.remove();
    };
  }, [results, radius]);

  if (failed) return <p className="cd-muted">Não foi possível carregar o mapa agora.</p>;
  return (
    <>
      <div ref={ref} className="geo-map" />
      <ul className="geo-legend">
        <li>
          <span className="geo-dot" style={{ background: CLASS_COLOR.direto }} /> Concorrente direto
        </li>
        <li>
          <span className="geo-dot" style={{ background: CLASS_COLOR.indireto }} /> Tradicional
        </li>
        <li>
          <span className="geo-dot" style={{ background: CLASS_COLOR.nao_confirmado }} /> Não confirmado
        </li>
      </ul>
    </>
  );
}
