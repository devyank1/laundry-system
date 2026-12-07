import { useEffect, useRef, useState } from "react";
import { ADDRESS_COLORS, circlePolygon, fmtPeople, pinElement, studyGeoJson, type GeoStudyMapProps } from "./GeoStudyMap";

// Mapa do estudo com o Google Maps (Maps JavaScript API). Mesmo desenho do mapa
// gratuito — raios, pinos numerados, população no raio, concorrentes e escolas —
// e, por ser mapa do Google, mostra também os lugares que só o Google achou.
// Cada abertura da aba conta 1 carregamento na cota do Google.

const BRAZIL = { lat: -14.2, lng: -51.9 };

// Estilo escuro (mapa padrão do Google, sem Map ID).
const DARK_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#1f2430" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#1f2430" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#9aa3b2" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#323a48" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#262c38" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#4a5263" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#121722" }] },
];
const LIGHT_STYLE: google.maps.MapTypeStyle[] = [
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
];

let loading: Promise<void> | null = null;

/** Carrega a Maps JavaScript API uma vez por página. */
function loadGoogleMaps(apiKey: string): Promise<void> {
  if (typeof google !== "undefined" && google.maps?.Map) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const cb = "__geoGoogleMapsReady";
    (window as unknown as Record<string, unknown>)[cb] = () => resolve();
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly&language=pt-BR&region=BR&loading=async&callback=${cb}`;
    s.async = true;
    s.onerror = () => {
      loading = null;
      reject(new Error("Google Maps não carregou"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

type Html = {
  setMap(m: google.maps.Map | null): void;
  el: HTMLElement;
};

/** Elemento HTML preso a uma coordenada (pinos, etiquetas, pontos). */
function htmlOverlay(position: google.maps.LatLngLiteral, el: HTMLElement, anchor: "center" | "bottom" = "center"): Html {
  class Overlay extends google.maps.OverlayView {
    el = el;
    onAdd() {
      el.style.position = "absolute";
      this.getPanes()?.overlayMouseTarget.appendChild(el);
    }
    draw() {
      const p = this.getProjection()?.fromLatLngToDivPixel(new google.maps.LatLng(position));
      if (!p) return;
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
      el.style.transform = anchor === "bottom" ? "translate(-50%, -100%)" : "translate(-50%, -50%)";
    }
    onRemove() {
      el.remove();
    }
  }
  return new Overlay();
}

function dot(color: string, size: number, label: string) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "geo-gmap-dot";
  el.style.background = color;
  el.style.width = el.style.height = `${size}px`;
  el.setAttribute("aria-label", label);
  return el;
}

const isDark = () => document.documentElement.dataset.theme === "dark";

export default function GoogleStudyMap({
  results,
  radius,
  selected,
  onSelect,
  layers,
  draft = [],
  picking = null,
  onPick,
  focus = null,
  apiKey,
}: GeoStudyMapProps & { apiKey: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map | null>(null);
  const info = useRef<google.maps.InfoWindow | null>(null);
  const circles = useRef<google.maps.Circle[]>([]);
  const pins = useRef<Html[]>([]);
  const tags = useRef<Html[]>([]);
  const comps = useRef<Html[]>([]);
  const points = useRef<Html[]>([]);
  const drafts = useRef<Html[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [satellite, setSatellite] = useState(false);
  const live = useRef({ onSelect, picking, onPick });
  live.current = { onSelect, picking, onPick };

  const clear = (list: { current: Html[] }) => {
    list.current.forEach((o) => o.setMap(null));
    list.current = [];
  };

  // Cria o mapa uma vez.
  useEffect(() => {
    let disposed = false;
    let observer: MutationObserver | null = null;
    loadGoogleMaps(apiKey)
      .then(() => {
        if (disposed || !ref.current) return;
        const m = new google.maps.Map(ref.current, {
          center: BRAZIL,
          zoom: 4,
          mapTypeControl: false,
          streetViewControl: true,
          fullscreenControl: false,
          clickableIcons: false,
          gestureHandling: "greedy",
          styles: isDark() ? DARK_STYLE : LIGHT_STYLE,
        });
        map.current = m;
        info.current = new google.maps.InfoWindow();
        m.addListener("click", (e: google.maps.MapMouseEvent) => {
          const { picking: p, onPick: cb } = live.current;
          if (p !== null && cb && e.latLng) cb({ lat: e.latLng.lat(), lng: e.latLng.lng() });
        });
        // Tema do site muda: o mapa acompanha.
        observer = new MutationObserver(() => m.setOptions({ styles: isDark() ? DARK_STYLE : LIGHT_STYLE }));
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
        setReady(true);
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      observer?.disconnect();
      for (const list of [pins, tags, comps, points, drafts]) clear(list);
      circles.current.forEach((c) => c.setMap(null));
      circles.current = [];
      map.current = null;
    };
  }, [apiKey]);

  const popup = (position: google.maps.LatLngLiteral, text: string) => {
    const m = map.current;
    if (!m || !info.current || live.current.picking !== null) return;
    const el = document.createElement("div");
    el.className = "geo-gmap-popup";
    el.textContent = text; // texto puro: nomes vêm de fora
    info.current.setContent(el);
    info.current.setPosition(position);
    info.current.open({ map: m });
  };

  // Novos resultados: raios, pinos, população no raio, concorrentes, escolas e enquadramento.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    for (const list of [pins, tags, comps, points]) clear(list);
    circles.current.forEach((c) => c.setMap(null));
    circles.current = [];
    info.current?.close();

    const data = studyGeoJson(results, radius, { googleMap: true });
    const bounds = new google.maps.LatLngBounds();
    results.forEach((r, i) => {
      if (!r.location) return;
      const color = ADDRESS_COLORS[i % ADDRESS_COLORS.length];
      const center = { lat: r.location.lat, lng: r.location.lng };
      const circle = new google.maps.Circle({
        map: m,
        center,
        radius,
        strokeColor: color,
        strokeWeight: 2,
        fillColor: color,
        fillOpacity: 0.08,
        clickable: false,
      });
      circles.current.push(circle);
      const b = circle.getBounds();
      if (b) bounds.union(b);
      const pin = htmlOverlay(center, pinElement(i + 1, color, `Endereço ${i + 1}: ${r.location.label}`, () => live.current.onSelect(i)));
      pin.setMap(m);
      pins.current.push(pin);
      if (r.area) {
        const tag = document.createElement("div");
        tag.className = "geo-pop-tag";
        tag.style.borderColor = color;
        tag.textContent = fmtPeople(r.area.pop_est);
        const [lng, lat] = circlePolygon(center.lat, center.lng, radius)[16];
        const o = htmlOverlay({ lat, lng }, tag, "bottom");
        o.setMap(m);
        tags.current.push(o);
      }
    });
    for (const f of data.concorrentes.features) {
      const [lng, lat] = f.geometry.coordinates as [number, number];
      const label = String(f.properties.label);
      const el = dot(String(f.properties.color), 14, label);
      el.addEventListener("click", () => popup({ lat, lng }, label));
      const o = htmlOverlay({ lat, lng }, el);
      o.setMap(m);
      comps.current.push(o);
    }
    for (const f of data.pontos.features) {
      const [lng, lat] = f.geometry.coordinates as [number, number];
      const label = String(f.properties.label);
      const superior = f.properties.kind === "superior";
      const el = dot(superior ? "#4f46e5" : "#16a34a", superior ? 12 : 9, label);
      el.addEventListener("click", () => popup({ lat, lng }, label));
      const o = htmlOverlay({ lat, lng }, el);
      o.setMap(m);
      points.current.push(o);
    }
    if (!bounds.isEmpty()) m.fitBounds(bounds, 64);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, results, radius]);

  // Pontos marcados no formulário (antes do estudo).
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    clear(drafts);
    if (results.length) return;
    draft.forEach((p, i) => {
      if (!p) return;
      const el = pinElement(i + 1, ADDRESS_COLORS[i % ADDRESS_COLORS.length], `Ponto marcado ${i + 1}`);
      el.classList.add("geo-map-pin-draft");
      const o = htmlOverlay(p, el);
      o.setMap(m);
      drafts.current.push(o);
    });
  }, [ready, draft, results]);

  // Caixa "Ir para…": enquadra o lugar achado (sem passar de zoom 16).
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !focus) return;
    if (focus.bounds) {
      const [[w, s], [e, n]] = focus.bounds;
      m.fitBounds({ west: w, south: s, east: e, north: n }, 32);
      google.maps.event.addListenerOnce(m, "idle", () => {
        if ((m.getZoom() ?? 0) > 16) m.setZoom(16);
      });
    } else {
      m.panTo({ lat: focus.lat, lng: focus.lng });
      m.setZoom(15);
    }
  }, [ready, focus]);

  // Modo de marcar ponto: cursor em cruz.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    m.setOptions({ draggableCursor: picking !== null ? "crosshair" : null });
    if (picking !== null) info.current?.close();
  }, [ready, picking]);

  // Liga e desliga as camadas.
  useEffect(() => {
    if (!ready) return;
    circles.current.forEach((c) => c.setVisible(layers.raios));
    const show = (list: Html[], on: boolean) => list.forEach((o) => (o.el.style.display = on ? "" : "none"));
    show(tags.current, layers.populacao);
    show(comps.current, layers.concorrentes);
    show(points.current, layers.pontos);
  }, [ready, layers, results]);

  // Endereço escolhido na lista: centra o mapa nele.
  useEffect(() => {
    const m = map.current;
    const loc = selected !== null ? results[selected]?.location : null;
    if (!ready || !m || !loc) return;
    const b = circles.current[selected!]?.getBounds();
    if (b) m.fitBounds(b, 64);
    pins.current.forEach((o, i) => o.el.classList.toggle("geo-map-pin-active", i === selected));
  }, [ready, selected, results, radius]);

  // Mapa | Satélite
  useEffect(() => {
    map.current?.setMapTypeId(satellite ? "hybrid" : "roadmap");
  }, [ready, satellite]);

  if (failed) return <p className="cd-muted geo-map-failed">Não foi possível carregar o mapa agora.</p>;
  return (
    <>
      <div ref={ref} className="geo-map" data-testid="geo-map" />
      {ready && (
        <div className="geo-maptype" role="group" aria-label="Tipo de mapa">
          <button type="button" aria-pressed={!satellite} onClick={() => setSatellite(false)}>
            Mapa
          </button>
          <button type="button" aria-pressed={satellite} onClick={() => setSatellite(true)}>
            Satélite
          </button>
        </div>
      )}
    </>
  );
}
