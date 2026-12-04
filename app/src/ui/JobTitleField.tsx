// Cargo: a pessoa escreve o que ela é (ex.: Representante de vendas).
export function JobTitleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      Cargo
      <input
        autoComplete="organization-title"
        maxLength={80}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Ex.: Representante de vendas, Líder técnico"
      />
    </label>
  );
}
