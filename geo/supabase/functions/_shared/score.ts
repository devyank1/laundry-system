// Nota do estudo de ponto: pura, sem rede (usada pela Edge Function e nos testes).
// Cada parte devolve a sub-nota e as frases que a explicam.

export type CompetitorClass = "direto" | "indireto" | "nao_confirmado" | "ignorado";
export type Feedback = "nao_existe" | "direto" | "indireto" | "industrial";
export type RoadClass =
  | "motorway" | "trunk" | "primary" | "secondary" | "tertiary"
  | "unclassified" | "residential" | "living_street" | "service" | "other";

export interface StudyFacts {
  radiusM: number;
  area: { households: number; houses: number; apartments: number; pop_est: number };
  city: { households: number; apartments: number; cell_households_median: number; cell_households_p90: number };
  competitors: { name: string; dist_m: number; class: CompetitorClass }[];
  /** null = não foi possível consultar (OSM fora do ar etc.) */
  movement: { roadClass: RoadClass; magnets: number; congestion: number | null } | null;
  students: { superior: number; schools: number } | null;
}

export interface ScorePart {
  key: "concorrencia" | "demanda" | "movimento" | "estudantes";
  title: string;
  score: number;
  weight: number;
  label?: string;
  reasons: string[];
}

export interface StudyScore {
  total: number;
  parts: ScorePart[];
  missing: ScorePart["key"][];
}

export const WEIGHTS = { concorrencia: 0.35, demanda: 0.35, movimento: 0.2, estudantes: 0.1 } as const;
export const CLASS_WEIGHT: Record<CompetitorClass, number> = { direto: 1, indireto: 0.5, nao_confirmado: 0.25, ignorado: 0 };

/** Área de uma célula de 0,0015° perto da latitude 20° S, em km² (referência da densidade). */
const CELL_AREA_KM2 = 0.0262;

/** Redes de lavanderia autosserviço (concorrência direta). Ajustável. */
export const SELF_SERVICE_BRANDS = [
  "lavateria", "60 minutos", "lavo", "lave & pegue", "lave e pegue", "lav hub", "lavhub",
  "omo lavanderia", "acqua lavanderia", "laundromat",
];
const SELF_SERVICE_WORDS = /\b(self|autoatend|auto atend|autosservi|auto servi|express)\b/;
const IGNORED_WORDS = /\b(industrial|hospitalar|hotelaria|hotel)\b/;

export function normalizeName(name: string): string {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function classifyCompetitor(c: { name: string; confirmed: boolean; closed?: boolean; feedback?: Feedback }): CompetitorClass {
  if (c.feedback === "nao_existe" || c.feedback === "industrial") return "ignorado";
  if (c.feedback === "direto" || c.feedback === "indireto") return c.feedback;
  if (c.closed) return "ignorado";
  const n = normalizeName(c.name);
  if (IGNORED_WORDS.test(n)) return "ignorado";
  if (SELF_SERVICE_WORDS.test(n) || SELF_SERVICE_BRANDS.some((b) => new RegExp(`(^|\\W)${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\W|$)`).test(n))) {
    return "direto";
  }
  return c.confirmed ? "indireto" : "nao_confirmado";
}

const clamp = (v: number) => Math.max(0, Math.min(100, v));
const fmt = (n: number) => Math.round(n).toLocaleString("pt-BR");
const pct = (v: number) => `${Math.round(v * 100)}%`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function competition(f: StudyFacts): ScorePart {
  let w = 0;
  const near: Record<CompetitorClass, number> = { direto: 0, indireto: 0, nao_confirmado: 0, ignorado: 0 };
  const far: Record<CompetitorClass, number> = { direto: 0, indireto: 0, nao_confirmado: 0, ignorado: 0 };
  for (const c of f.competitors) {
    const isNear = c.dist_m <= 500;
    w += CLASS_WEIGHT[c.class] * (isNear ? 1 : 0.4);
    (isNear ? near : far)[c.class]++;
  }
  const reasons: string[] = [];
  const say = (counts: Record<CompetitorClass, number>, where: string) => {
    if (counts.direto) reasons.push(`${plural(counts.direto, "concorrente direto", "concorrentes diretos")} (autosserviço) ${where}`);
    if (counts.indireto) reasons.push(`${plural(counts.indireto, "lavanderia tradicional", "lavanderias tradicionais")} ${where}`);
    if (counts.nao_confirmado) reasons.push(`${plural(counts.nao_confirmado, "lavanderia não confirmada", "lavanderias não confirmadas")} ${where} (pesa pouco)`);
  };
  say(near, "a menos de 500 m");
  say(far, "entre 500 m e 1 km");
  if (reasons.length === 0) reasons.push("Nenhuma lavanderia concorrente no raio");
  return { key: "concorrencia", title: "Concorrência", score: Math.round(clamp(100 * Math.exp(-0.55 * w))), weight: WEIGHTS.concorrencia, reasons };
}

function demand(f: StudyFacts): ScorePart {
  const theoreticalCells = (Math.PI * (f.radiusM / 1000) ** 2) / CELL_AREA_KM2;
  const avg = f.area.households / Math.max(1, theoreticalCells);
  // Referência: 1,5 × o percentil 90 da cidade, para áreas densas não empatarem em 100.
  const ref = 1.5 * Math.max(1, f.city.cell_households_p90);
  const aptShare = f.area.households > 0 ? f.area.apartments / f.area.households : 0;
  const cityApt = f.city.households > 0 ? f.city.apartments / f.city.households : 0;
  const score = clamp(Math.min(100, (100 * avg) / ref) + 25 * (aptShare - cityApt));
  const median = Math.max(1, f.city.cell_households_median);
  const ratio = avg / median;
  return {
    key: "demanda",
    title: "Moradias em volta",
    score: Math.round(score),
    weight: WEIGHTS.demanda,
    reasons: [
      `≈ ${fmt(f.area.households)} domicílios no raio (≈ ${fmt(f.area.pop_est)} pessoas, estimativa)`,
      `${pct(aptShare)} em apartamento (cidade: ${pct(cityApt)})`,
      `Densidade ${ratio >= 1 ? `${ratio.toFixed(1).replace(".", ",")} vezes` : `${pct(ratio)} da`} mediana da cidade`,
    ],
  };
}

const ROAD: Record<RoadClass, { base: number; label: string }> = {
  motorway: { base: 75, label: "rodovia" },
  trunk: { base: 75, label: "via expressa" },
  primary: { base: 75, label: "avenida principal" },
  secondary: { base: 62, label: "avenida/rua coletora" },
  tertiary: { base: 50, label: "rua de ligação entre bairros" },
  unclassified: { base: 28, label: "rua local" },
  residential: { base: 28, label: "rua residencial" },
  living_street: { base: 28, label: "rua residencial" },
  service: { base: 28, label: "via de serviço" },
  other: { base: 35, label: "via" },
};

function movement(m: NonNullable<StudyFacts["movement"]>): ScorePart {
  const road = ROAD[m.roadClass] ?? ROAD.other;
  const score = clamp(road.base + Math.min(20, m.magnets * 2) + (m.congestion !== null ? m.congestion * 10 : 0));
  const reasons = [
    `Endereço em ${road.label}`,
    `${plural(m.magnets, "ponto que atrai movimento", "pontos que atraem movimento")} no raio (mercados, padarias, farmácias, academias)`,
  ];
  if (m.congestion !== null) reasons.push(`Trânsito agora: ${m.congestion >= 0.3 ? "lento" : "fluindo"} (TomTom)`);
  return {
    key: "movimento",
    title: "Movimento da rua",
    score: Math.round(score),
    weight: WEIGHTS.movimento,
    label: score >= 70 ? "Alto" : score >= 45 ? "Médio" : "Baixo",
    reasons: [...reasons, "Estimativa: não é contagem de pessoas ou carros"],
  };
}

function students(s: NonNullable<StudyFacts["students"]>): ScorePart {
  return {
    key: "estudantes",
    title: "Estudantes",
    score: Math.round(clamp(s.superior * 35 + s.schools * 6)),
    weight: WEIGHTS.estudantes,
    reasons: [
      `${plural(s.superior, "faculdade/universidade", "faculdades/universidades")} no raio`,
      `${plural(s.schools, "escola", "escolas")} no raio`,
    ],
  };
}

export function scoreStudy(f: StudyFacts): StudyScore {
  const parts: ScorePart[] = [competition(f), demand(f)];
  const missing: ScorePart["key"][] = [];
  if (f.movement) parts.push(movement(f.movement));
  else missing.push("movimento");
  if (f.students) parts.push(students(f.students));
  else missing.push("estudantes");
  const sum = parts.reduce((s, p) => s + p.weight, 0);
  for (const p of parts) p.weight = Math.round((p.weight / sum) * 1000) / 1000;
  const total = Math.round(parts.reduce((s, p) => s + p.score * p.weight, 0));
  return { total, parts, missing };
}
