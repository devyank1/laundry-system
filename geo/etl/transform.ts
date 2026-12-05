// Transformações puras da carga do CNEFE/Censo: sem rede nem banco.

/** Tamanho da célula de agregação de domicílios, em graus (~165 m). */
export const CELL_DEG = 0.0015;

export type HouseholdKind = "houses" | "condo_houses" | "apartments" | "other";
export type PlaceKind = "lavanderia" | "ensino" | "superior" | "saude";

/** Divide uma linha de CSV respeitando aspas duplas. */
export function parseCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** O CNEFE traz o código do setor com sufixo "P"; os agregados não. */
export function setorKey(code: string): string {
  return code.replace(/[^0-9]/g, "");
}

export function cellId(lat: number, lng: number): number {
  const row = Math.floor((lat + 90) / CELL_DEG);
  const col = Math.floor((lng + 180) / CELL_DEG);
  return row * 1_000_000 + col;
}

/** COD_ESPECIE 1 = domicílio particular; COD_TIPO_ESPECI 101..104. */
export function householdKind(especie: string, tipo: string): HouseholdKind | null {
  if (especie !== "1") return null;
  switch (tipo) {
    case "101":
      return "houses";
    case "102":
      return "condo_houses";
    case "103":
      return "apartments";
    default:
      return "other";
  }
}

const SUPERIOR = /\b(UNIVERSIDADE|FACULDADE|CENTRO UNIVERSIT|INSTITUTO FEDERAL|UNIV\b|FATEC|FAMERP|UNIP|UNIRP|UNORP|UNILAGO)/i;

/** Estabelecimentos de interesse: lavanderia pelo nome, ensino (4) e saúde (5) pela espécie. */
export function classifyEstablishment(especie: string, name: string): PlaceKind | null {
  if (/LAVAND/i.test(name)) return "lavanderia";
  if (especie === "4") return SUPERIOR.test(name) ? "superior" : "ensino";
  if (especie === "5") return "saude";
  return null;
}

/** Pessoas por domicílio particular no setor (v0001 / v0003); sigilo ("x") ou zero → null. */
export function popPerHousehold(people: string, households: string): number | null {
  const p = Number(people);
  const h = Number(households);
  if (!people || !households || !Number.isFinite(p) || !Number.isFinite(h) || h <= 0) return null;
  return p / h;
}

export interface Household {
  lat: number;
  lng: number;
  setor: string;
  kind: HouseholdKind;
}

export interface Cell {
  cell_id: number;
  lat: number;
  lng: number;
  houses: number;
  condo_houses: number;
  apartments: number;
  other: number;
  pop_est: number;
}

/** Soma domicílios por célula; população pela média do setor (ou da cidade, se o setor não tiver). */
export function aggregateCells(
  households: Iterable<Household>,
  popBySetor: Map<string, number>,
  cityPopPerHousehold: number,
): Cell[] {
  const cells = new Map<number, Cell & { n: number }>();
  for (const h of households) {
    const id = cellId(h.lat, h.lng);
    let c = cells.get(id);
    if (!c) {
      c = { cell_id: id, lat: 0, lng: 0, houses: 0, condo_houses: 0, apartments: 0, other: 0, pop_est: 0, n: 0 };
      cells.set(id, c);
    }
    c[h.kind]++;
    c.pop_est += popBySetor.get(h.setor) ?? cityPopPerHousehold;
    c.n++;
    c.lat += (h.lat - c.lat) / c.n;
    c.lng += (h.lng - c.lng) / c.n;
  }
  return [...cells.values()].map(({ n: _n, ...c }) => c);
}

/** Mediana e percentil 90 de domicílios por célula ocupada (referência da nota). */
export function cellStats(cells: Cell[]): { median: number; p90: number } {
  const v = cells.map((c) => c.houses + c.condo_houses + c.apartments + c.other).sort((a, b) => a - b);
  if (v.length === 0) return { median: 0, p90: 0 };
  const at = (q: number) => v[Math.min(v.length - 1, Math.floor(q * v.length))];
  return { median: at(0.5), p90: at(0.9) };
}

/** Sem acento, minúsculo, espaços simples (mesma regra do geocodificador). */
export function normalizeText(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

export interface StreetPoint {
  street: string;
  street_label: string;
  number: number;
  lat: number;
  lng: number;
}

/** Um ponto por rua a cada 10 números (o primeiro endereço de cada faixa). */
export function streetPoints(
  rows: Iterable<{ tipo: string; titulo: string; nome: string; numero: string; lat: number; lng: number }>,
): StreetPoint[] {
  const seen = new Map<string, StreetPoint>();
  for (const r of rows) {
    const number = Number(r.numero);
    if (!Number.isInteger(number) || number <= 0 || !r.nome.trim()) continue;
    const label = [r.tipo, r.titulo, r.nome].map((s) => s.trim()).filter(Boolean).join(" ");
    const street = normalizeText(label);
    const key = `${street}|${Math.floor(number / 10)}`;
    if (!seen.has(key)) seen.set(key, { street, street_label: label, number, lat: r.lat, lng: r.lng });
  }
  return [...seen.values()];
}
