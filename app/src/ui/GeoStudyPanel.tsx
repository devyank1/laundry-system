import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CLASS_LABEL,
  VERDICT_CLASS,
  bestIndex,
  cityProblem,
  goToPlace,
  isPreparing,
  runGeoStudy,
  scoreBand,
  sendCompetitorFeedback,
  type AddressResult,
  type Competitor,
  type MapPlace,
  type Verdict,
} from "../geo/geoStudy";
import { ADDRESS_COLORS, GeoStudyMap, MAP_SHOWS_GOOGLE_PLACES, fmtPeople, type LatLng, type MapLayers } from "./GeoStudyMap";
import { IconMapPin } from "./icons";
import "./CardDialog.css";
import "./GeoStudyPanel.css";

const MAX_ADDRESSES = 3;
/** Primeira busca numa cidade: tenta de novo a cada 20 s, por até 6 minutos. */
export const PREPARE_RETRY_MS = 20_000;
const PREPARE_MAX_TRIES = 18;

const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${m} m`);

const LAYER_LABEL: Record<keyof MapLayers, string> = {
  raios: "Raios",
  populacao: "População no raio",
  concorrentes: "Concorrentes",
  pontos: "Escolas e faculdades",
};

/** Um endereço do formulário: digitado ou marcado no mapa. */
type AddressInput = { text: string; point: LatLng | null };

// Estudo de ponto: o mapa é a tela principal; à direita, o formulário e os
// endereços comparados (até 3). Cada endereço pode ser digitado ou marcado no mapa.
export function GeoStudyPanel({ onClose }: { onClose?: () => void } = {}) {
  const [goto, setGoto] = useState("");
  const [gotoBusy, setGotoBusy] = useState(false);
  const [gotoError, setGotoError] = useState<string | null>(null);
  const [focus, setFocus] = useState<(MapPlace & { n: number }) | null>(null);
  const [addresses, setAddresses] = useState<AddressInput[]>([{ text: "", point: null }]);
  const [picking, setPicking] = useState<number | null>(null);
  const [radius, setRadius] = useState<500 | 1000>(500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<AddressResult[] | null>(null);
  const [studiedRadius, setStudiedRadius] = useState<500 | 1000>(500);
  const [corrected, setCorrected] = useState<Record<string, Verdict>>({});
  const [preparing, setPreparing] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [layers, setLayers] = useState<MapLayers>({ raios: true, populacao: true, concorrentes: true, pontos: false });
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (retry.current) clearTimeout(retry.current);
  }, []);

  const setAddress = (i: number, value: AddressInput) => setAddresses((list) => list.map((a, j) => (j === i ? value : a)));

  function pick(p: LatLng) {
    if (picking === null) return;
    setAddress(picking, { text: "", point: p });
    setPicking(null);
    // Marcou um ponto novo: o estudo anterior sai do mapa para mostrar os pontos marcados.
    setResults(null);
    setSelected(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const filled = addresses.filter((a) => a.point || a.text.trim());
    if (filled.length === 0) {
      setError("Marque pelo menos um ponto no mapa ou digite um endereço.");
      return;
    }
    if (retry.current) clearTimeout(retry.current);
    setPicking(null);
    setResults(null);
    setSelected(null);
    await attempt(
      { radius, addresses: filled.map((a) => (a.point ? { lat: a.point.lat, lng: a.point.lng } : { text: a.text.trim() })) },
      1,
    );
  }

  async function attempt(req: Parameters<typeof runGeoStudy>[0], tryNo: number) {
    setBusy(true);
    setError(null);
    try {
      const r = await runGeoStudy(req);
      const problem = cityProblem(r);
      if (problem) {
        setPreparing(null);
        setError(problem);
      } else if (isPreparing(r)) {
        if (tryNo >= PREPARE_MAX_TRIES) {
          setPreparing(null);
          setError("A preparação da cidade está demorando mais que o normal. Tente de novo em alguns minutos.");
        } else {
          setPreparing(r[0].warnings[0] ?? "Preparando os dados da cidade…");
          retry.current = setTimeout(() => void attempt(req, tryNo + 1), PREPARE_RETRY_MS);
          return;
        }
      } else {
        setPreparing(null);
        setResults(r);
        setStudiedRadius(req.radius);
        setCorrected({});
        setSelected(bestIndex(r) ?? 0);
      }
    } catch (err) {
      setPreparing(null);
      setError(err instanceof Error ? err.message : "Não foi possível fazer o estudo.");
    }
    setBusy(false);
  }

  async function goTo(e: FormEvent) {
    e.preventDefault();
    if (goto.trim().length < 3) return;
    setGotoBusy(true);
    setGotoError(null);
    try {
      const place = await goToPlace(goto.trim());
      setFocus({ ...place, n: Date.now() });
    } catch (err) {
      setGotoError(err instanceof Error ? err.message : "Lugar não encontrado.");
    }
    setGotoBusy(false);
  }

  async function correct(c: Competitor, verdict: Verdict) {
    try {
      await sendCompetitorFeedback(c.key, verdict);
      setCorrected((prev) => ({ ...prev, [c.key]: verdict }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar a correção.");
    }
  }

  async function downloadPdf() {
    if (!results) return;
    const { exportStudyPdf } = await import("../geo/studyPdf");
    const cities = [...new Set(results.flatMap((r) => (r.city ? [`${r.city.name}/${r.city.uf}`] : [])))];
    exportStudyPdf(results, { city: cities.join(" e ") || "Geomarketing para expansão", radius: studiedRadius, corrected });
  }

  const best = results ? bestIndex(results) : null;
  const current = results && selected !== null ? results[selected] : null;

  return (
    <div
      role={onClose ? "dialog" : "region"}
      aria-label="Geomarketing para expansão"
      className={onClose ? "card-dialog geo-dialog geo-workspace" : "card-dialog geo-dialog geo-tab geo-workspace"}
    >
      <div className="geo-map-pane">
        <GeoStudyMap
          results={results ?? []}
          radius={results ? studiedRadius : radius}
          selected={selected}
          onSelect={setSelected}
          layers={layers}
          draft={addresses.map((a) => a.point)}
          picking={picking}
          onPick={pick}
          focus={focus}
        />
        <form className="geo-goto" role="search" onSubmit={(e) => void goTo(e)}>
          <input
            type="search"
            aria-label="Ir para no mapa"
            placeholder="Ir para… cidade, bairro ou endereço"
            value={goto}
            onChange={(e) => {
              setGoto(e.target.value);
              setGotoError(null);
            }}
          />
          <button type="submit" className="cd-btn" disabled={gotoBusy || goto.trim().length < 3}>
            Ir
          </button>
          {gotoError && <p className="geo-goto-error">{gotoError}</p>}
        </form>
        {picking !== null && (
          <div className="geo-pick-banner" role="status">
            <span className="geo-pin" style={{ background: ADDRESS_COLORS[picking] }} aria-hidden="true">
              {picking + 1}
            </span>
            Clique no mapa onde fica o ponto {picking + 1}
            <button type="button" className="cd-btn-ghost" onClick={() => setPicking(null)}>
              Cancelar
            </button>
          </div>
        )}
        <div className="geo-layers" role="group" aria-label="Camadas do mapa">
          <span className="geo-layers-title">Camadas</span>
          {(Object.keys(LAYER_LABEL) as (keyof MapLayers)[]).map((k) => (
            <label key={k}>
              <input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} />
              {LAYER_LABEL[k]}
            </label>
          ))}
        </div>
        <ul className="geo-map-legend" aria-label="Legenda">
          <li>
            <span className="geo-dot" style={{ background: "#dc2626" }} /> Concorrente direto
          </li>
          <li>
            <span className="geo-dot" style={{ background: "#f59e0b" }} /> Tradicional
          </li>
          <li>
            <span className="geo-dot" style={{ background: "#94a3b8" }} /> Não confirmado
          </li>
          {layers.pontos && (
            <>
              <li>
                <span className="geo-dot" style={{ background: "#16a34a" }} /> Escola
              </li>
              <li>
                <span className="geo-dot" style={{ background: "#4f46e5" }} /> Faculdade
              </li>
            </>
          )}
        </ul>
      </div>

      <aside className="geo-side">
        {onClose && (
          <button type="button" onClick={onClose} className="dialog-close" aria-label="Fechar">
            ✕
          </button>
        )}
        <header className="cd-head">
          <h2>Geomarketing para expansão</h2>
          <p>Compare até 3 pontos: marque no mapa ou digite o endereço com a cidade.</p>
        </header>

        <form className="cd-card geo-form" onSubmit={(e) => void submit(e)} noValidate>
          {addresses.map((a, i) => (
            <div key={i} className="geo-address-row">
              <span className="geo-pin" style={{ background: ADDRESS_COLORS[i] }} aria-hidden="true">
                {i + 1}
              </span>
              {a.point ? (
                <div className="cd-field geo-point-field">
                  <span>Ponto {i + 1}</span>
                  <p className="geo-point-chip">
                    No mapa · {a.point.lat.toFixed(4)}, {a.point.lng.toFixed(4)}
                  </p>
                </div>
              ) : (
                <label className="cd-field">
                  <span>Endereço {i + 1}</span>
                  <input
                    type="text"
                    value={a.text}
                    placeholder="Rua, número e cidade, ou marque no mapa"
                    onChange={(e) => setAddress(i, { text: e.target.value, point: null })}
                  />
                </label>
              )}
              {a.point ? (
                <button
                  type="button"
                  className="cd-btn-ghost geo-icon-btn"
                  aria-label={`Desmarcar ponto ${i + 1}`}
                  title="Voltar a digitar o endereço"
                  onClick={() => setAddress(i, { text: "", point: null })}
                >
                  ✕
                </button>
              ) : (
                <button
                  type="button"
                  className={`cd-btn-ghost geo-icon-btn${picking === i ? " geo-icon-btn-active" : ""}`}
                  aria-label={`Marcar o ponto ${i + 1} no mapa`}
                  aria-pressed={picking === i}
                  title="Marcar no mapa"
                  onClick={() => setPicking(picking === i ? null : i)}
                >
                  <IconMapPin />
                </button>
              )}
              {addresses.length > 1 && (
                <button
                  type="button"
                  className="cd-btn-ghost geo-icon-btn"
                  aria-label={`Remover endereço ${i + 1}`}
                  title="Remover"
                  onClick={() => {
                    setPicking(null);
                    setAddresses(addresses.filter((_, j) => j !== i));
                  }}
                >
                  −
                </button>
              )}
            </div>
          ))}
          <div className="geo-form-row">
            <button
              type="button"
              className="cd-btn-ghost"
              disabled={addresses.length >= MAX_ADDRESSES}
              onClick={() => setAddresses([...addresses, { text: "", point: null }])}
            >
              Adicionar endereço
            </button>
            <div className="geo-radius" role="radiogroup" aria-label="Raio">
              {([500, 1000] as const).map((r) => (
                <label key={r} className="geo-radius-option">
                  <input type="radio" name="geo-radius" checked={radius === r} onChange={() => setRadius(r)} />
                  {r === 500 ? "500 m (a pé)" : "1 km"}
                </label>
              ))}
            </div>
          </div>
          <button type="submit" className="cd-btn geo-submit" disabled={busy}>
            {busy ? "Montando o estudo…" : "Fazer estudo"}
          </button>
          {preparing ? (
            <p className="cd-notice" role="status">
              {preparing}
            </p>
          ) : (
            busy && <p className="cd-hint">Leva até 1 minuto: consultamos o IBGE, o mapa e as lavanderias da região.</p>
          )}
          {error && (
            <p role="alert" className="cd-error">
              {error}
            </p>
          )}
        </form>

        {results && (
          <>
            <ol className="geo-list" aria-label="Endereços comparados">
              {results.map((r, i) => {
                const title = r.location?.label ?? r.input;
                return (
                  <li key={i}>
                    <button
                      type="button"
                      className={`geo-list-item${selected === i ? " geo-list-active" : ""}`}
                      aria-pressed={selected === i}
                      onClick={() => setSelected(i)}
                    >
                      <span className="geo-pin" style={{ background: ADDRESS_COLORS[i] }} aria-hidden="true">
                        {i + 1}
                      </span>
                      <span className="geo-list-text">
                        <span className="geo-list-title">{title}</span>
                        <span className="geo-list-meta">
                          {r.area && <span>{fmtPeople(r.area.pop_est)} no raio</span>}
                          {i === best && <span className="cd-badge cd-badge-primary">Melhor opção</span>}
                        </span>
                      </span>
                      {r.score ? (
                        <span className={`geo-list-score geo-score-${scoreBand(r.score.total)}`}>{r.score.total}</span>
                      ) : (
                        <span className="geo-list-score geo-score-none">—</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>

            {current && (
              <ResultCard
                result={current}
                isBest={selected === best}
                corrected={corrected}
                onCorrect={(c, v) => void correct(c, v)}
              />
            )}

            <footer className="geo-footer">
              <div className="cd-actions">
                <button type="button" className="cd-btn-ghost" onClick={() => void downloadPdf()}>
                  Baixar PDF
                </button>
              </div>
              <p className="cd-hint">
                A nota é uma estimativa para comparar endereços, não uma garantia de resultado. Movimento da rua é estimado pelo tipo
                de via e pelos comércios em volta; não é contagem de pessoas ou carros. Lugares e comércios: Google Maps. Trânsito:
                TomTom.
              </p>
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}

function ResultCard({
  result,
  isBest,
  corrected,
  onCorrect,
}: {
  result: AddressResult;
  isBest: boolean;
  corrected: Record<string, Verdict>;
  onCorrect: (c: Competitor, v: Verdict) => void;
}) {
  const title = result.location?.label ?? result.input;
  const band = result.score ? scoreBand(result.score.total) : null;
  return (
    <article className={`cd-card geo-result${isBest ? " geo-best" : ""}`} aria-label={title}>
      <header className="geo-result-head">
        <div>
          <h3 className="cd-title">{title}</h3>
          {result.location && result.input !== title && <p className="cd-muted">Digitado: {result.input}</p>}
        </div>
        {result.score && (
          <div className={`geo-score geo-score-${band}`}>
            <strong>{result.score.total}</strong>
            <span>/100</span>
          </div>
        )}
      </header>
      {isBest && <span className="cd-badge cd-badge-primary geo-best-badge">Melhor opção</span>}

      {result.warnings.length > 0 && (
        <ul className="geo-warnings">
          {result.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      {result.score && (
        <ul className="geo-parts">
          {result.score.parts.map((p) => (
            <li key={p.key}>
              <div className="geo-part-head">
                <span>{p.title}</span>
                {p.label && <span className="cd-badge">{p.label}</span>}
                <span className="geo-part-score">{p.score}</span>
              </div>
              <div className="geo-bar" aria-hidden="true">
                <span style={{ width: `${p.score}%` }} />
              </div>
              <ul className="geo-reasons">
                {p.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {result.status === "ok" && (
        <div className="geo-competitors">
          <h4>Lavanderias no raio</h4>
          {result.competitors.length === 0 ? (
            <p className="cd-muted">Nenhuma lavanderia encontrada no raio.</p>
          ) : (
            <ul>
              {result.competitors.map((c) => {
                const fixed = corrected[c.key];
                const cls = fixed ? VERDICT_CLASS[fixed] : c.class;
                return (
                  <li key={c.key}>
                    <div className="geo-competitor-main">
                      <span className="geo-competitor-name">{c.name}</span>
                      <span className="cd-muted">
                        {fmtDist(c.dist_m)}
                        {c.reviews ? ` · ${c.reviews} avaliações` : ""}
                        {c.onMap === false && !MAP_SHOWS_GOOGLE_PLACES ? " · fora do mapa" : ""}
                      </span>
                      {c.sources.includes("google_places") && <span className="geo-google-attr">Google Maps</span>}
                    </div>
                    <span className={`cd-badge geo-class-${cls}`}>{CLASS_LABEL[cls]}</span>
                    {fixed ? (
                      <span className="cd-muted geo-fixed">Corrigido: vale para os próximos estudos.</span>
                    ) : (
                      <select
                        aria-label={`Corrigir ${c.name}`}
                        className="geo-correct"
                        value=""
                        onChange={(e) => e.target.value && onCorrect(c, e.target.value as Verdict)}
                      >
                        <option value="">Corrigir…</option>
                        <option value="direto">É autosserviço</option>
                        <option value="indireto">É tradicional</option>
                        <option value="industrial">É industrial</option>
                        <option value="nao_existe">Não existe mais</option>
                      </select>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}
