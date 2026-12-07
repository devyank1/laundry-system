import { invokeEdgeFunction } from "../lib/edgeFunctions";

// Tipos do estudo de ponto (o que a função do geolocalizador devolve).
export type CompetitorClass = "direto" | "indireto" | "nao_confirmado" | "ignorado";
export type Verdict = "nao_existe" | "direto" | "indireto" | "industrial";

export interface ScorePart {
  key: "concorrencia" | "demanda" | "movimento" | "estudantes";
  title: string;
  score: number;
  weight: number;
  label?: string;
  reasons: string[];
}

export interface Competitor {
  key: string;
  name: string;
  lat: number;
  lng: number;
  dist_m: number;
  class: CompetitorClass;
  sources: string[];
  reviews: number | null;
  rating: number | null;
  /** false = só o Google achou: não pode aparecer no nosso mapa (termos do Google Maps). Versões antigas não mandam. */
  onMap?: boolean;
}

export interface StudySource {
  id: string;
  name: string;
  publisher: string;
  url: string;
  license: string;
  ref_date: string | null;
  loaded_at: string | null;
}

export interface AddressResult {
  input: string;
  status: "ok" | "endereco_nao_encontrado" | "municipio_sem_dados" | "preparando_cidade" | "cidade_nao_encontrada";
  location: { lat: number; lng: number; label: string } | null;
  city: { code: number; name: string; uf: string } | null;
  score: { total: number; parts: ScorePart[]; missing: string[] } | null;
  area: { households: number; houses: number; apartments: number; pop_est: number } | null;
  competitors: Competitor[];
  movement: { roadClass: string; roadName: string | null; magnets: number; congestion: number | null } | null;
  students: { superior: number; schools: number } | null;
  points: { kind: "ensino" | "superior"; name: string | null; lat: number; lng: number }[];
  /** [lng, lat, domicílios] em volta, para a mancha de moradias (versões antigas não mandam) */
  cells?: [number, number, number][];
  warnings: string[];
  sources: StudySource[];
}

export interface StudyRequest {
  addresses: ({ text: string } | { lat: number; lng: number })[];
  radius: 500 | 1000;
}

/** Lugar achado pela caixa "Ir para…" do mapa. */
export interface MapPlace {
  lat: number;
  lng: number;
  label: string;
  /** [[oeste, sul], [leste, norte]] */
  bounds: [[number, number], [number, number]] | null;
}

export async function goToPlace(q: string): Promise<MapPlace> {
  const { place } = await invokeEdgeFunction<{ place: MapPlace }>("geo-study", { action: "goto", q });
  return place;
}

export async function runGeoStudy(req: StudyRequest): Promise<AddressResult[]> {
  const { results } = await invokeEdgeFunction<{ results: AddressResult[] }>("geo-study", req);
  return results;
}

export async function sendCompetitorFeedback(key: string, verdict: Verdict): Promise<void> {
  await invokeEdgeFunction("geo-study", { action: "feedback", key, verdict });
}

export const CLASS_LABEL: Record<CompetitorClass, string> = {
  direto: "Direto (autosserviço)",
  indireto: "Indireto (tradicional)",
  nao_confirmado: "Não confirmado",
  ignorado: "Não concorre",
};

export const VERDICT_CLASS: Record<Verdict, CompetitorClass> = {
  nao_existe: "ignorado",
  industrial: "ignorado",
  direto: "direto",
  indireto: "indireto",
};

/** Faixa da nota: verde a partir de 70, amarelo a partir de 45. */
export function scoreBand(total: number): "good" | "mid" | "low" {
  return total >= 70 ? "good" : total >= 45 ? "mid" : "low";
}

/** Índice do melhor endereço (maior nota); null se nenhum teve nota ou só há um. */
export function bestIndex(results: AddressResult[]): number | null {
  let best: number | null = null;
  results.forEach((r, i) => {
    if (r.score && (best === null || r.score.total > results[best].score!.total)) best = i;
  });
  return results.filter((r) => r.score).length > 1 ? best : null;
}

/** Todos os endereços esperam a cidade ser preparada (primeira busca nela). */
export function isPreparing(results: AddressResult[]): boolean {
  return results.length > 0 && results.every((r) => r.status === "preparando_cidade");
}

/** Cidade digitada não encontrada: a mesma mensagem vale para todos. */
export function cityProblem(results: AddressResult[]): string | null {
  return results.length > 0 && results.every((r) => r.status === "cidade_nao_encontrada") ? (results[0].warnings[0] ?? null) : null;
}
