import { jsPDF } from "jspdf";
import { CLASS_LABEL, VERDICT_CLASS, bestIndex, type AddressResult, type Verdict } from "./geoStudy";

// PDF do estudo de ponto (A4, texto): um bloco por endereço, fontes no fim.
export function exportStudyPdf(
  results: AddressResult[],
  meta: { city: string; radius: number; corrected: Record<string, Verdict> },
): void {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210;
  const M = 16;
  let y = M;

  const ensure = (h: number) => {
    if (y + h > 297 - M) {
      doc.addPage();
      y = M;
    }
  };
  const text = (s: string, size = 10, bold = false, color: [number, number, number] = [30, 30, 30]) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(s, W - 2 * M) as string[];
    for (const line of lines) {
      ensure(size * 0.45);
      doc.text(line, M, y);
      y += size * 0.45;
    }
  };

  text("Geomarketing para expansão · Sua Lavanderia 3D", 16, true);
  y += 1;
  text(`${meta.city} · raio de ${meta.radius === 1000 ? "1 km" : "500 m"} · ${new Date().toLocaleDateString("pt-BR")}`, 10, false, [90, 90, 90]);
  y += 4;

  const best = bestIndex(results);
  results.forEach((r, i) => {
    ensure(20);
    doc.setDrawColor(220);
    doc.line(M, y, W - M, y);
    y += 6;
    const head = `${i + 1}. ${r.location?.label ?? r.input}`;
    text(r.score ? `${head}  —  ${r.score.total}/100${i === best ? "  (melhor opção)" : ""}` : head, 12, true);
    y += 1;
    for (const w of r.warnings) text(`Aviso: ${w}`, 9, false, [160, 90, 0]);
    if (r.score) {
      for (const p of r.score.parts) {
        y += 1;
        text(`${p.title}: ${p.score}${p.label ? ` (${p.label})` : ""}`, 10, true);
        for (const reason of p.reasons) text(`• ${reason}`, 9, false, [70, 70, 70]);
      }
    }
    if (r.status === "ok") {
      y += 1;
      text("Lavanderias no raio", 10, true);
      if (r.competitors.length === 0) text("Nenhuma encontrada.", 9, false, [70, 70, 70]);
      for (const c of r.competitors) {
        const fixed = meta.corrected[c.key];
        const cls = fixed ? VERDICT_CLASS[fixed] : c.class;
        const google = c.sources.includes("google_places") ? " — Google Maps" : "";
        text(`• ${c.name} — ${c.dist_m} m — ${CLASS_LABEL[cls]}${fixed ? " (corrigido)" : ""}${google}`, 9, false, [70, 70, 70]);
      }
    }
    y += 4;
  });

  ensure(24);
  doc.setDrawColor(220);
  doc.line(M, y, W - M, y);
  y += 6;
  text(
    "A nota é uma estimativa para comparar endereços, não uma garantia de resultado. Movimento da rua é estimado pelo tipo de via e pelos comércios em volta; não é contagem de pessoas ou carros.",
    8.5,
    false,
    [110, 110, 110],
  );
  const seen = new Set<string>();
  const sources = results.flatMap((r) => r.sources).filter((s) => !seen.has(s.id) && seen.add(s.id));
  if (sources.length) {
    y += 2;
    text("Fontes: " + sources.map((s) => `${s.name} (${s.publisher})`).join("; ") + ".", 8.5, false, [110, 110, 110]);
  }

  const slug = meta.city.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  doc.save(`geomarketing-${slug || "cidade"}.pdf`);
}
