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

const TYPE_OPTIONS: { value: CatalogMachine["type"]; title: string; hint: string }[] = [
  { value: "lavadora", title: "Lavadora", hint: "Só lava" },
  { value: "secadora", title: "Secadora", hint: "Só seca" },
  { value: "stack", title: "Stack (lavadora + secadora)", hint: "Uma sobre a outra" },
];

/** ID sugerido: marca e modelo em minúsculas, sem acento, separados por hífen. */
export function suggestMachineId(brand: string, model: string): string {
  return `${brand} ${model}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function formatM2(widthMm: number, depthMm: number): string {
  return ((widthMm / 1000) * (depthMm / 1000)).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

export function CatalogManager({ onClose }: { onClose: () => void }) {
  const catalog = useSyncExternalStore(subscribeCatalog, getCatalog);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<CatalogMachine>(emptyMachine);
  const [idTouched, setIdTouched] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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

  function openForm(): void {
    setDraft(emptyMachine);
    setIdTouched(false);
    setFormError(null);
    setNotice(null);
    setAdding(true);
  }

  function closeForm(): void {
    setFormError(null);
    setAdding(false);
  }

  function setNames(patch: Partial<Pick<CatalogMachine, "brand" | "model">>): void {
    setDraft((d) => {
      const next = { ...d, ...patch };
      return idTouched ? next : { ...next, id: suggestMachineId(next.brand, next.model) };
    });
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
    const label = `${draft.brand} ${draft.model}`;
    if (await run(() => addMachine(draft))) {
      setAdding(false);
      setNotice(`Máquina “${label}” adicionada.`);
    }
  }

  function handleImport(e: ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(null);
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

  const closeButton = (
    <button type="button" onClick={onClose} className="dialog-close" aria-label="Fechar">
      ✕
    </button>
  );

  if (adding) {
    const number = (key: "widthMm" | "depthMm" | "heightMm") => ({
      type: "number",
      inputMode: "numeric" as const,
      min: 1,
      placeholder: "0",
      value: draft[key] || "",
      onChange: (e: ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, [key]: Number(e.target.value) }),
    });
    return (
      <div role="dialog" aria-label="Nova máquina" className="card-dialog card-dialog-narrow">
        {closeButton}
        <header className="cd-head">
          <h2>Nova máquina</h2>
          <p>Cadastre uma máquina no catálogo. Use as medidas do manual do fabricante, em milímetros.</p>
        </header>
        <form
          className="cd-stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void handleAdd();
          }}
        >
          <section className="cd-card" aria-label="Identificação">
            <h3 className="cd-title">
              <IconWasher />
              Identificação
            </h3>
            <div className="cd-grid">
              <label>
                Marca
                <input autoFocus value={draft.brand} onChange={(e) => setNames({ brand: e.target.value })} placeholder="Ex.: Speed Queen" />
              </label>
              <label>
                Modelo
                <input value={draft.model} onChange={(e) => setNames({ model: e.target.value })} placeholder="Ex.: Stack 12" />
              </label>
            </div>
            <label className="cd-field">
              ID
              <input
                value={draft.id}
                onChange={(e) => {
                  setIdTouched(true);
                  setDraft({ ...draft, id: e.target.value });
                }}
                placeholder="speed-queen-stack-12"
              />
            </label>
            <p className="cd-hint">O ID é criado a partir da marca e do modelo. Só mude se precisar.</p>
          </section>

          <section className="cd-card" aria-label="Tipo">
            <h3 className="cd-title">Tipo</h3>
            <div className="cd-options" role="radiogroup" aria-label="Tipo">
              {TYPE_OPTIONS.map((o) => (
                <label key={o.value} className="cd-option">
                  <input
                    type="radio"
                    name="machine-type"
                    value={o.value}
                    checked={draft.type === o.value}
                    onChange={() => setDraft({ ...draft, type: o.value })}
                  />
                  <span className="cd-option-title">{o.title}</span>
                  <span className="cd-option-hint" aria-hidden="true">
                    {o.hint}
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className="cd-card" aria-label="Medidas">
            <h3 className="cd-title">Medidas</h3>
            <div className="cd-grid cd-grid-3">
              <label>
                Largura (mm)
                <input {...number("widthMm")} />
              </label>
              <label>
                Profundidade (mm)
                <input {...number("depthMm")} />
              </label>
              <label>
                Altura (mm)
                <input {...number("heightMm")} />
              </label>
            </div>
            {draft.widthMm > 0 && draft.depthMm > 0 && (
              <p className="cd-hint">Ocupa {formatM2(draft.widthMm, draft.depthMm)} m² de chão.</p>
            )}
          </section>

          {formError && <p role="alert" className="cd-error">{formError}</p>}
          <div className="cd-actions">
            <button type="button" className="cd-btn-ghost" onClick={closeForm}>
              Cancelar
            </button>
            <button type="submit" className="cd-btn" disabled={busy}>
              Adicionar máquina
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div role="dialog" aria-label="Gerenciar catálogo de máquinas" className="card-dialog">
      {closeButton}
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
        <div className="cd-toolbar">
          <button type="button" className="cd-btn-ghost" onClick={handleExport}>
            <IconDownload />
            Exportar JSON
          </button>
          <label className="cd-btn-ghost-label">
            <IconUpload />
            Importar JSON
            <input type="file" accept="application/json" onChange={handleImport} />
          </label>
          <button type="button" className="cd-btn cd-toolbar-end" onClick={openForm}>
            <IconPlus />
            Adicionar nova máquina
          </button>
        </div>
        {notice && <p role="status" className="cd-notice">{notice}</p>}
        {formError && <p role="alert" className="cd-error">{formError}</p>}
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
                  setNotice(null);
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
    </div>
  );
}
