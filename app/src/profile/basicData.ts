// Texto que aparece embaixo do nome no menu da conta: "cargo · empresa".
export function accountSubtitle(a: { jobTitle: string | null; companyName: string | null; isAdmin: boolean }): string {
  const company = a.companyName ?? (a.isAdmin ? "Sua Lavanderia 3D" : null);
  return [a.jobTitle?.trim() || null, company].filter(Boolean).join(" · ") || "Minha conta";
}
