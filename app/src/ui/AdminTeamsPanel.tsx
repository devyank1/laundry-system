import { useCallback, useEffect, useState, type FormEvent } from "react";
import { correctIdentity, listCompaniesWithTeams, type AdminCompany } from "../admin/teams";
import type { CompanyMember } from "../company/members";
import { formatCpf, formatPhone, isValidCpf, normalizeCpf } from "../lib/cpf";
import { photoUrl } from "../profile/photos";
import { IconUsers } from "./icons";

function Photo({ member }: { member: CompanyMember }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!member.photoPath) return;
    let cancelled = false;
    void photoUrl(member.photoPath).then((u) => {
      if (!cancelled) setUrl(u);
    });
    return () => {
      cancelled = true;
    };
  }, [member.photoPath]);
  if (url) return <img className="cd-avatar" src={url} alt={member.fullName ?? member.email ?? "Foto"} />;
  const label = member.fullName ?? member.email ?? "?";
  const initials = label
    .split(/[s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
  return (
    <span className="cd-avatar" aria-hidden="true">
      {initials || "?"}
    </span>
  );
}

function MemberRow({ member, onSaved }: { member: CompanyMember; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(member.fullName ?? "");
  const [cpf, setCpf] = useState(formatCpf(member.cpf ?? ""));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Digite o nome completo.");
      return;
    }
    if (!isValidCpf(cpf)) {
      setError("CPF inválido.");
      return;
    }
    setBusy(true);
    try {
      await correctIdentity(member.id, name, normalizeCpf(cpf));
      setEditing(false);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar a correção.");
    } finally {
      setBusy(false);
    }
  }

  const contact = [
    member.fullName && member.email,
    member.cpf && `CPF ${formatCpf(member.cpf)}`,
    member.phone && `Tel. ${formatPhone(member.phone)}`,
  ].filter(Boolean);

  return (
    <li>
      <Photo member={member} />
      <div className="cd-row-main">
        <strong>{member.fullName ?? member.email ?? "Sem nome"}</strong>
        {member.jobTitle && <span className="cd-muted">{member.jobTitle}</span>}
        {contact.length > 0 && <span className="cd-muted">{contact.join(" · ")}</span>}
        {(member.isOwner || !member.active || !member.registered) && (
          <div className="cd-badges">
            {member.isOwner && <span className="cd-badge cd-badge-primary">Dono</span>}
            {!member.active && <span className="cd-badge cd-badge-danger">Revogado</span>}
            {member.active && !member.registered && <span className="cd-badge cd-badge-warn">Cadastro pendente</span>}
          </div>
        )}
        {editing && (
          <form onSubmit={onSubmit} noValidate className="cd-row-form">
            <div className="cd-grid">
              <label>
                Nome completo
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                CPF
                <input inputMode="numeric" value={cpf} onChange={(e) => setCpf(formatCpf(e.target.value))} />
              </label>
            </div>
            {error && <p role="alert" className="cd-error">{error}</p>}
            <div className="cd-actions cd-actions-start">
              <button type="button" className="cd-btn-ghost" onClick={() => setEditing(false)}>Cancelar</button>
              <button type="submit" className="cd-btn" disabled={busy}>Salvar</button>
            </div>
          </form>
        )}
      </div>
      {!editing && member.registered && (
        <button type="button" className="cd-btn-ghost" onClick={() => setEditing(true)}>
          Corrigir nome/CPF
        </button>
      )}
    </li>
  );
}

// Painel Admin: empresas parceiras e a equipe de cada uma.
export function AdminTeamsPanel() {
  const [companies, setCompanies] = useState<AdminCompany[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setCompanies(await listCompaniesWithTeams());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível carregar as empresas.");
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <section aria-label="Empresas e equipes" className="cd-card">
      <h3 className="cd-title">
        <IconUsers />
        Empresas e equipes
        <span className="cd-count">{companies.length}</span>
      </h3>
      {error && <p role="alert" className="cd-error">{error}</p>}
      <div>
        {companies.map((c) => (
          <details key={c.id} className="cd-company">
            <summary>
              <span>{c.name}</span>
              <span className="cd-count">{c.members.filter((m) => m.active).length} ativos</span>
            </summary>
            <ul>
              {c.members.map((m) => (
                <MemberRow key={m.id} member={m} onSaved={reload} />
              ))}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
}
