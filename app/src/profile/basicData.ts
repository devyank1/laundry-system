// Dados básicos de quem usa o app: cargo (lista + "Outro"), idade e o texto
// que aparece no menu da conta.

export const JOB_TITLES = [
  "Dono(a) / Sócio(a)",
  "Gerente",
  "Representante de vendas",
  "Consultor(a) comercial",
  "Líder técnico",
  "Técnico(a) de instalação",
] as const;

export const OTHER_JOB_TITLE = "Outro";

/** Idade em anos completos; null sem data. `birth` em AAAA-MM-DD. */
export function ageFrom(birth: string | null, today = new Date()): number | null {
  if (!birth) return null;
  const [y, m, d] = birth.split("-").map(Number);
  if (!y || !m || !d) return null;
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) age--;
  return age;
}

/** Mesma faixa do servidor (valid_birth_date): 16 a 100 anos. */
export function birthDateProblem(birth: string, today = new Date()): string | null {
  if (!birth) return "Informe sua data de nascimento.";
  const age = ageFrom(birth, today);
  if (age === null || age < 16 || age > 100) return "Data de nascimento inválida (16 a 100 anos).";
  return null;
}

export function accountSubtitle(a: { jobTitle: string | null; companyName: string | null; isAdmin: boolean }): string {
  const company = a.companyName ?? (a.isAdmin ? "Sua Lavanderia 3D" : null);
  return [a.jobTitle?.trim() || null, company].filter(Boolean).join(" · ") || "Minha conta";
}
