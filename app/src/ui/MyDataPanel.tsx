import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../auth/useAuth";
import { formatCpf, formatPhone, isValidPhone } from "../lib/cpf";
import { photoProblem, photoUrl, shrinkPhoto, uploadMyPhoto } from "../profile/photos";
import { loadMyData, updateMyContact, type MyData } from "../profile/registration";
import { JobTitleField } from "./JobTitleField";
import "./MyDataPanel.css";

const initials = (name: string) =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

const IconUser = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </svg>
);
const IconPencil = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
);
const IconLock = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

// "Meus dados": a pessoa troca telefone, cargo e foto. Nome e CPF só o admin
// corrige (o servidor também não deixa: update_my_contact não mexe neles).
export function MyDataPanel({ onClose }: { onClose?: () => void }) {
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const [data, setData] = useState<MyData | null>(null);
  const [phone, setPhone] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [currentPhoto, setCurrentPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  // Prévia da foto nova antes de salvar.
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== "function") {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function resetChanges() {
    if (!data) return;
    setPhone(formatPhone(data.phone ?? ""));
    setJobTitle(data.jobTitle ?? "");
    setFile(null);
    setError(null);
    setNotice(null);
  }

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await loadMyData(userId);
        if (cancelled) return;
        setData(loaded);
        setPhone(formatPhone(loaded.phone ?? ""));
        setJobTitle(loaded.jobTitle ?? "");
        if (loaded.photoPath) {
          const url = await photoUrl(loaded.photoPath);
          if (!cancelled) setCurrentPhoto(url);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Não foi possível carregar seus dados.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!userId || !data) return;
    setError(null);
    setNotice(null);
    if (!isValidPhone(phone)) {
      setError("Telefone inválido. Use DDD + número.");
      return;
    }
    if (!jobTitle.trim()) {
      setError("Digite seu cargo.");
      return;
    }
    setBusy(true);
    try {
      let photoPath = data.photoPath ?? `${userId}/photo`;
      if (file) {
        const ready = await shrinkPhoto(file);
        const problem = photoProblem(ready);
        if (problem) {
          setError(problem);
          return;
        }
        photoPath = await uploadMyPhoto(userId, ready);
        const url = await photoUrl(photoPath);
        setCurrentPhoto(url);
        setFile(null);
      }
      await updateMyContact({ phone, jobTitle, photoPath });
      setNotice("Dados salvos.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  const shownPhoto = preview ?? currentPhoto;
  const name = data?.fullName ?? profile?.fullName ?? "";

  return (
    <div role="dialog" aria-label="Meus dados" className="my-data">
      {onClose && (
        <button type="button" onClick={onClose} className="dialog-close" aria-label="Fechar">
          ✕
        </button>
      )}
      <header className="my-data-head">
        <h2>Meus dados</h2>
        <p>Seus dados de cadastro na Sua Lavanderia 3D. Eles aparecem no seu menu e para a sua equipe.</p>
      </header>
      {data && (
        <section className="my-data-card">
          <h3 className="my-data-card-title">
            <IconUser />
            Dados pessoais
          </h3>
          <form onSubmit={onSubmit} noValidate>
            <div className="my-data-photo">
              {shownPhoto ? (
                <img src={shownPhoto} alt={name || "Sua foto"} />
              ) : (
                <span className="my-data-initials" aria-hidden="true">
                  {initials(name)}
                </span>
              )}
              <label className="my-data-photo-edit" title="Trocar foto">
                <IconPencil />
                <input
                  type="file"
                  aria-label="Trocar foto"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>

            <dl className="my-data-grid">
              <div>
                <dt>Nome completo</dt>
                <dd className="my-data-locked">{data.fullName}</dd>
              </div>
              <div>
                <dt>CPF</dt>
                <dd className="my-data-locked">{formatCpf(data.cpf ?? "")}</dd>
              </div>
              {profile?.companyName && (
                <div>
                  <dt>Empresa</dt>
                  <dd className="my-data-locked">{profile.companyName}</dd>
                </div>
              )}
            </dl>
            <p className="my-data-hint">
              <IconLock />
              Nome, CPF e empresa só o administrador corrige.
            </p>

            <div className="my-data-grid">
              <label>
                Telefone (com DDD)
                <input type="tel" value={phone} onChange={(e) => setPhone(formatPhone(e.target.value))} />
              </label>
              <JobTitleField value={jobTitle} onChange={setJobTitle} />
            </div>

            {error && <p role="alert" className="my-data-error">{error}</p>}
            {notice && <p role="status" className="my-data-notice">{notice}</p>}

            <div className="my-data-actions">
              <button type="button" className="my-data-cancel" onClick={onClose ?? resetChanges}>
                Cancelar
              </button>
              <button type="submit" className="my-data-save" disabled={busy}>
                {busy ? "Salvando…" : "Salvar alterações"}
              </button>
            </div>
          </form>
        </section>
      )}
      {!data && error && <p role="alert">{error}</p>}
    </div>
  );
}
