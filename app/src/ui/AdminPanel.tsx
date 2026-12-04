import { useState, useSyncExternalStore, type FormEvent } from "react";
import { getCatalog, subscribeCatalog } from "../catalog/store";
import { invokeEdgeFunction } from "../lib/edgeFunctions";
import { AdminAdminsPanel } from "./AdminAdminsPanel";
import { AdminTeamsPanel } from "./AdminTeamsPanel";
import { IconBuilding } from "./icons";
import "./CardDialog.css";

interface CreateCompanyResponse {
  companyId: string;
}

// Só admin abre (RequireRole no App) e só admin passa na Edge Function, que
// reconfirma o papel no servidor.
export function AdminPanel({ onClose }: { onClose?: () => void }) {
  const catalog = useSyncExternalStore(subscribeCatalog, getCatalog);
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [machineIds, setMachineIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function toggle(id: string) {
    setMachineIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    if (!name.trim() || !ownerEmail.trim()) {
      setError("Preencha o nome da empresa e o email do dono.");
      return;
    }
    if (machineIds.size === 0) {
      setError("Marque pelo menos uma máquina do catálogo da empresa.");
      return;
    }
    setBusy(true);
    try {
      const companyName = name.trim();
      await invokeEdgeFunction<CreateCompanyResponse>("admin-create-company", {
        name: companyName,
        machineIds: [...machineIds].sort(),
        ownerEmail: ownerEmail.trim(),
      });
      setSuccess(`Empresa “${companyName}” cadastrada. O convite foi enviado para ${ownerEmail.trim()}.`);
      setName("");
      setOwnerEmail("");
      setMachineIds(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível concluir a operação. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="dialog" aria-label="Painel Admin" className="card-dialog">
      {onClose && (
        <button type="button" onClick={onClose} className="dialog-close" aria-label="Fechar">
          ✕
        </button>
      )}
      <header className="cd-head">
        <h2>Painel Admin</h2>
        <p>Cadastre empresas parceiras, convide administradores e acompanhe as equipes.</p>
      </header>
      <section className="cd-card" aria-label="Nova empresa parceira">
        <h3 className="cd-title">
          <IconBuilding />
          Nova empresa parceira
        </h3>
        <form onSubmit={onSubmit}>
          <div className="cd-grid">
            <label>
              Nome da empresa
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Ex.: Lavanderia Azul" />
            </label>
            <label>
              Email do dono
              <input type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} placeholder="dono@empresa.com" />
            </label>
          </div>
          <p className="cd-label">Máquinas que a empresa trabalha</p>
          <div className="cd-chips">
            {catalog.map((m) => (
              <label key={m.id} className="cd-chip">
                <input type="checkbox" checked={machineIds.has(m.id)} onChange={() => toggle(m.id)} />
                {m.brand} {m.model}
              </label>
            ))}
          </div>
          {error && <p role="alert" className="cd-error">{error}</p>}
          {success && <p role="status" className="cd-notice">{success}</p>}
          <div className="cd-actions">
            <button type="submit" className="cd-btn" disabled={busy}>
              Cadastrar empresa
            </button>
          </div>
        </form>
      </section>
      <AdminAdminsPanel />
      <AdminTeamsPanel />
    </div>
  );
}
