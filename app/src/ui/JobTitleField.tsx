import { useState } from "react";
import { JOB_TITLES, OTHER_JOB_TITLE } from "../profile/basicData";

// Cargo: escolhe da lista; "Outro" abre um campo pra escrever.
export function JobTitleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const known = (JOB_TITLES as readonly string[]).includes(value);
  // "Outro" escolhido agora (ainda vazio) ou cargo salvo que não está na lista.
  const [pickedOther, setPickedOther] = useState(false);
  const other = pickedOther || (!known && value.trim() !== "");
  const selected = other ? OTHER_JOB_TITLE : known ? value : "";
  return (
    <>
      <label>
        Cargo
        <select
          value={selected}
          onChange={(e) => {
            const v = e.target.value;
            setPickedOther(v === OTHER_JOB_TITLE);
            onChange(v === OTHER_JOB_TITLE ? "" : v);
          }}
        >
          <option value="" disabled>
            Escolha seu cargo
          </option>
          {JOB_TITLES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
          <option value={OTHER_JOB_TITLE}>{OTHER_JOB_TITLE}</option>
        </select>
      </label>
      {other && (
        <label>
          Qual cargo?
          <input autoComplete="organization-title" maxLength={80} value={value} onChange={(e) => onChange(e.target.value)} />
        </label>
      )}
    </>
  );
}
