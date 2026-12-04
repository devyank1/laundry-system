import { useState, useSyncExternalStore, type ChangeEvent } from "react";
import {
  addMachine,
  deleteMachine,
  exportCatalogJSON,
  getCatalog,
  importCatalogJSON,
  subscribeCatalog,
} from "../catalog/store";
import { useProjectStore } from "../state/projectStore";
import type { CatalogMachine } from "../engine/types";
import { IconDownload, IconPlus, IconUpload, IconWasher } from "./icons";
import "./CardDialog.css";

const TYPE_LABEL: Record<CatalogMachine["type"], string> = {
  lavadora: "Lavadora",
  secadora: "Secadora",
  stack: "Stack",
};

const emptyMachine: CatalogMachine = {
  id: "",
  brand: "",
  model: "",
  type: "stack",
  widthMm: 0,
  depthMm: 0,
  heightMm: 0,
};

export function CatalogManager({ onClose }: { onClose: () => void }) {
  const catalog = useSyncExternalStore(subscribeCatalog, getCatalog);
  const [draft, setDraft] = useState<CatalogMachine>(emptyMachine);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Toda escrita passa pelo banco (só admin passa na RLS); a mensagem de
  // erro mostrada é sempre a amigável que o store já devolve.
  async function run(action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    try {
      await action();
      setFormError(null);
      return true;
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Não foi possível salvar no catálogo. Tente novamente.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(): Promise<void> {
    if (!draft.id || !draft.brand || !draft.model) {
      setFormError("Preencha ID, marca e modelo.");
      return;
    }
    if (catalog.some((m) => m.id === draft.id)) {
      setFormError(`Já existe uma máquina com o ID "${draft.id}".`);
      return;
    }
    if (draft.widthMm <= 0 || draft.depthMm <= 0 || draft.heightMm <= 0) {
      setFormError("Largura, profundidade e altura devem ser maiores que zero.");
      return;
    }
    if (await run(() => addMachine(draft))) setDraft(emptyMachine);
  }

  function handleImport(e: ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    if (!file) return;
    void run(async () => importCatalogJSON(await file.text()));
    e.target.value = "";
  }

  function handleExport(): void {
    const json = exportCatalogJSON();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "catalogo-maquinas.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div role="dialog" aria-label="Gerenciar catálogo de máquinas" className="card-dialog">
      <button type="button" onClick={onClose} className="dialog-close" aria-label="Fechar">
        ✕
      </button>
      <header className="cd-head">
        <h2>Gerenciar máquinas</h2>
        <p>Catálogo de máquinas que as empresas usam nos projetos. Medidas em milímetros.</p>
      </header>

      <section className="cd-card" aria-label="Máquinas do catálogo">
        <h3 className="cd-title">
          <IconWasher />
          Máquinas do catálogo
          <span className="cd-count">{catalog.length}</span>
        </h3>
        <div className="cd-actions cd-actions-start">
          <button type="button" className="cd-btn-ghost" onClick={handleExport}>
            <IconDownload />
            Exportar JSON
          </button>
          <label className="cd-btn-ghost-label">
            <IconUpload />
            Importar JSON
            <input type="file" accept="application/json" onChange={handleImport} />
          </label>
        </div>
        <ul className="cd-scroll">
          {catalog.map((m) => (
            <li key={m.id}>
              <span className="cd-badge cd-badge-primary cd-type">{TYPE_LABEL[m.type]}</span>
              <div className="cd-row-main">
                <strong>
                  {m.brand} {m.model}
                </strong>
                <span className="cd-muted">
                  {m.widthMm} × {m.depthMm} × {m.heightMm} mm (L × P × A)
                </span>
              </div>
              <button
                type="button"
                className="cd-btn-danger"
                disabled={busy}
                onClick={() => {
                  void run(async () => {
                    await deleteMachine(m.id);
                    useProjectStore.getState().removeMachine(m.id);
                  });
                }}
              >
                Remover
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="cd-card" aria-label="Nova máquina">
        <h3 className="cd-title">
          <IconPlus />
          Nova máquina
        </h3>
        <div className="cd-grid">
          <label>
            ID
            <input value={draft.id} onChange={(e) => setDraft({ ...draft, id: e.target.value })} placeholder="Ex.: sq-stack-12" />
          </label>
          <label>
            Tipo
            <select
              value={draft.type}
              onChange={(e) => setDraft({ ...draft, type: e.target.value as CatalogMachine["type"] })}
            >
              <option value="lavadora">Lavadora</option>
              <option value="secadora">Secadora</option>
              <option value="stack">Stack (lavadora + secadora)</option>
            </select>
          </label>
          <label>
            Marca
            <input value={draft.brand} onChange={(e) => setDraft({ ...draft, brand: e.target.value })} />
          </label>
          <label>
            Modelo
            <input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} />
          </label>
        </div>
        <div className="cd-grid cd-grid-3">
          <label>
            Largura (mm)
            <input
              type="number"
              value={draft.widthMm}
              onChange={(e) => setDraft({ ...draft, widthMm: Number(e.target.value) })}
            />
          </label>
          <label>
            Profundidade (mm)
            <input
              type="number"
              value={draft.depthMm}
              onChange={(e) => setDraft({ ...draft, depthMm: Number(e.target.value) })}
            />
          </label>
          <label>
            Altura (mm)
            <input
              type="number"
              value={draft.heightMm}
              onChange={(e) => setDraft({ ...draft, heightMm: Number(e.target.value) })}
            />
          </label>
        </div>
        {formError && <p role="alert" className="cd-error">{formError}</p>}
        <div className="cd-actions">
          <button type="button" className="cd-btn" disabled={busy} onClick={() => void handleAdd()}>
            Adicionar máquina
          </button>
        </div>
      </section>
    </div>
  );
}
