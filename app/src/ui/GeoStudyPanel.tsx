import { useState, type FormEvent } from "react";
import {
  CLASS_LABEL,
  VERDICT_CLASS,
  bestIndex,
  runGeoStudy,
  scoreBand,
  sendCompetitorFeedback,
  type AddressResult,
  type Competitor,
  type Verdict,
} from "../geo/geoStudy";
import { GeoStudyMap } from "./GeoStudyMap";
import "./CardDialog.css";
import "./GeoStudyPanel.css";

const MAX_ADDRESSES = 3;

const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${m} m`);
const fmtDate = (d: string | null) => (d ? new Date(d + (d.length === 10 ? "T12:00:00" : "")).toLocaleDateString("pt-BR") : null);

// Estudo de ponto: compara até 3 endereços que o cliente tem em mente.
export function GeoStudyPanel({ onClose }: { onClose: () => void }) {
  const [city, setCity] = useState("");
  const [addresses, setAddresses] = useState<string[]>([""]);
  const [radius, setRadius] = useState<500 | 1000>(500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<AddressResult[] | null>(null);
  const [studiedRadius, setStudiedRadius] = useState<500 | 1000>(500);
  const [corrected, setCorrected] = useState<Record<string, Verdict>>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    const filled = addresses.map((a) => a.trim()).filter(Boolean);
    if (!city.trim() || filled.length === 0) {
      setError("Informe a cidade e pelo menos um endereço.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await runGeoStudy({ city: city.trim(), radius, addresses: filled.map((text) => ({ text })) });
      setResults(r);
      setStudiedRadius(radius);
      setCorrected({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível fazer o estudo.");
    } finally {
      setBusy(false);
    }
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
    exportStudyPdf(results, { city: city.trim(), radius: studiedRadius, corrected });
  }

  const best = results ? bestIndex(results) : null;
  const sources = results ? uniqueSources(results) : [];

  return (
    <div role="dialog" aria-label="Estudo de ponto" className="card-dialog geo-dialog">
      <button type="button" onClick={onClose} className="dialog-close" aria-label="Fechar">
        ✕
      </button>
      <header className="cd-head">
        <h2>Estudo de ponto</h2>
        <p>Compare até 3 endereços: concorrentes por perto, moradias em volta, movimento da rua e estudantes.</p>
      </header>

      <form className="cd-card geo-form" onSubmit={(e) => void submit(e)} noValidate>
        <label className="cd-field">
          <span>Cidade</span>
          <input type="text" value={city} placeholder="Ex.: São José do Rio Preto - SP" onChange={(e) => setCity(e.target.value)} />
        </label>
        {addresses.map((value, i) => (
          <div key={i} className="geo-address-row">
            <label className="cd-field">
              <span>Endereço {i + 1}</span>
              <input
                type="text"
                value={value}
                placeholder="Rua e número. Ex.: Av. Bady Bassitt, 4000"
                onChange={(e) => setAddresses(addresses.map((a, j) => (j === i ? e.target.value : a)))}
              />
            </label>
            {addresses.length > 1 && (
              <button
                type="button"
                className="cd-btn-ghost geo-remove"
                aria-label={`Remover endereço ${i + 1}`}
                onClick={() => setAddresses(addresses.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            )}
          </div>
        ))}
        <div className="cd-toolbar">
          <button
            type="button"
            className="cd-btn-ghost"
            disabled={addresses.length >= MAX_ADDRESSES}
            onClick={() => setAddresses([...addresses, ""])}
          >
            Adicionar endereço
          </button>
          <div className="geo-radius" role="radiogroup" aria-label="Raio">
            <span className="geo-radius-label">Raio</span>
            {([500, 1000] as const).map((r) => (
              <label key={r} className="geo-radius-option">
                <input type="radio" name="geo-radius" checked={radius === r} onChange={() => setRadius(r)} />
                {r === 500 ? "500 m (a pé)" : "1 km"}
              </label>
            ))}
          </div>
          <button type="submit" className="cd-btn cd-toolbar-end" disabled={busy}>
            {busy ? "Montando o estudo…" : "Fazer estudo"}
          </button>
        </div>
        {busy && <p className="cd-hint">Leva até 1 minuto: consultamos o IBGE, o mapa e as lavanderias da região.</p>}
        {error && (
          <p role="alert" className="cd-error">
            {error}
          </p>
        )}
      </form>

      {results && (
        <>
          <div className="geo-results">
            {results.map((r, i) => (
              <ResultCard
                key={i}
                result={r}
                isBest={i === best}
                corrected={corrected}
                onCorrect={(c, v) => void correct(c, v)}
              />
            ))}
          </div>

          {results.some((r) => r.location) && (
            <section className="cd-card" aria-label="Mapa">
              <h3 className="cd-title">Mapa</h3>
              <GeoStudyMap results={results} radius={studiedRadius} />
            </section>
          )}

          <footer className="geo-footer">
            <p className="cd-hint">
              A nota é uma estimativa para comparar endereços, não uma garantia de resultado. Movimento da rua é estimado pelo tipo de
              via e pelos comércios em volta; não é contagem de pessoas ou carros.
            </p>
            {sources.length > 0 && (
              <p className="cd-hint">
                Fontes:{" "}
                {sources.map((s, i) => (
                  <span key={s.id}>
                    {i > 0 && "; "}
                    {s.name} ({s.publisher}
                    {fmtDate(s.ref_date) ? `, referência ${fmtDate(s.ref_date)}` : ""})
                  </span>
                ))}
                .
              </p>
            )}
            <div className="cd-actions">
              <button type="button" className="cd-btn-ghost" onClick={() => void downloadPdf()}>
                Baixar PDF
              </button>
            </div>
          </footer>
        </>
      )}
    </div>
  );
}

function uniqueSources(results: AddressResult[]) {
  const seen = new Map<string, AddressResult["sources"][number]>();
  for (const r of results) for (const s of r.sources) if (!seen.has(s.id)) seen.set(s.id, s);
  return [...seen.values()];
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
                      </span>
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
