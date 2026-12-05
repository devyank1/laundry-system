// Carrega um município no geolocalizador a partir dos arquivos públicos do IBGE.
// Uso: GEO_DB_URL=postgres://... node --experimental-strip-types etl/load-municipality.ts 3549805
//
// - CNEFE 2022 do município: domicílios (agregados em células) e
//   estabelecimentos de interesse (lavanderia, ensino, saúde), com coordenadas.
// - Agregados por setor do Censo 2022: pessoas por domicílio de cada setor.
// Nada de dado de pessoa é gravado (LGPD).

import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync, createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";
import { unzipSync } from "fflate";
import pg from "pg";
import {
  aggregateCells,
  cellStats,
  classifyEstablishment,
  householdKind,
  normalizeText,
  parseCsvLine,
  popPerHousehold,
  setorKey,
  streetPoints,
  type Household,
  type PlaceKind,
} from "./transform.ts";

const FTP = "https://ftp.ibge.gov.br";
const CNEFE_DIR = `${FTP}/Cadastro_Nacional_de_Enderecos_para_Fins_Estatisticos/Censo_Demografico_2022/Arquivos_CNEFE/CSV/Municipio/`;
const SETORES_URL = `${FTP}/Censos/Censo_Demografico_2022/Agregados_por_Setores_Censitarios/malha_com_atributos/setores/csv/BR_setores_CD2022.csv`;
const CACHE = join(import.meta.dirname, "..", ".cache");

const SOURCES = [
  {
    id: "ibge_cnefe_2022",
    name: "Cadastro Nacional de Endereços para Fins Estatísticos (CNEFE), Censo 2022",
    publisher: "IBGE",
    url: CNEFE_DIR,
    license: "Dados públicos do IBGE",
    ref_date: "2022-07-31",
  },
  {
    id: "ibge_setores_2022",
    name: "Agregados por setores censitários, Censo 2022",
    publisher: "IBGE",
    url: SETORES_URL,
    license: "Dados públicos do IBGE",
    ref_date: "2022-07-31",
  },
];

async function listHrefs(url: string): Promise<string[]> {
  const html = await (await fetch(url)).text();
  return [...html.matchAll(/href="([^"?/][^"]*)"/g)].map((m) => decodeURIComponent(m[1]));
}

async function download(url: string, file: string): Promise<void> {
  if (existsSync(file)) return;
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Falha ao baixar ${url}: ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(file + ".part"));
  writeFileSync(file, readFileSync(file + ".part"));
}

async function cnefeRows(code: number): Promise<{ uf: string; header: string[]; lines: string[] }> {
  const ufDir = (await listHrefs(CNEFE_DIR)).find((h) => h.startsWith(String(code).slice(0, 2) + "_"));
  if (!ufDir) throw new Error(`UF do município ${code} não encontrada no CNEFE.`);
  const file = (await listHrefs(CNEFE_DIR + ufDir)).find((h) => h.startsWith(`${code}_`) && h.endsWith(".zip"));
  if (!file) throw new Error(`CNEFE do município ${code} não encontrado.`);
  const local = join(CACHE, file);
  await download(CNEFE_DIR + ufDir + encodeURIComponent(file), local);
  const zip = unzipSync(readFileSync(local));
  const csvName = Object.keys(zip).find((n) => n.toLowerCase().endsWith(".csv"));
  if (!csvName) throw new Error("ZIP do CNEFE sem CSV.");
  const text = new TextDecoder("utf-8").decode(zip[csvName]);
  const [head, ...lines] = text.split(/\r?\n/).filter(Boolean);
  return { uf: ufDir.replace(/\/$/, "").split("_")[1], header: parseCsvLine(head, ";"), lines };
}

/** Pessoas por domicílio de cada setor do município (lê o CSV nacional em stream). */
async function setorPop(code: number): Promise<{ name: string; pop: Map<string, number>; cityAvg: number }> {
  const local = join(CACHE, "BR_setores_CD2022.csv");
  await download(SETORES_URL, local);
  const rl = createInterface({ input: createReadStream(local, { encoding: "utf8" }) });
  let idx: Record<string, number> | null = null;
  const pop = new Map<string, number>();
  let name = "";
  let people = 0;
  let homes = 0;
  for await (const raw of rl) {
    const line = raw.replace(/^﻿/, "");
    if (!idx) {
      idx = Object.fromEntries(parseCsvLine(line, ",").map((h, i) => [h, i]));
      continue;
    }
    if (!line.includes(String(code))) continue;
    const f = parseCsvLine(line, ",");
    if (f[idx.CD_MUN] !== String(code)) continue;
    name = f[idx.NM_MUN];
    const per = popPerHousehold(f[idx.v0001], f[idx.v0003]);
    if (per !== null) {
      pop.set(setorKey(f[idx.CD_SETOR]), per);
      people += Number(f[idx.v0001]);
      homes += Number(f[idx.v0003]);
    }
  }
  if (!name) throw new Error(`Município ${code} não encontrado nos agregados por setor.`);
  return { name, pop, cityAvg: homes > 0 ? people / homes : 2.8 };
}

async function insertBatches(client: pg.Client, table: string, cols: string[], rows: unknown[][], geomCol?: number) {
  const size = 1000;
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    const params: unknown[] = [];
    const values = chunk.map((r) => {
      const ph = r.map((v, j) => {
        params.push(v);
        const p = `$${params.length}`;
        return j === geomCol ? `${p}::extensions.geography` : p;
      });
      return `(${ph.join(",")})`;
    });
    await client.query(`insert into public.${table} (${cols.join(",")}) values ${values.join(",")}`, params);
  }
}

async function main() {
  const code = Number(process.argv[2]);
  const dbUrl = process.env.GEO_DB_URL;
  if (!code || !dbUrl) throw new Error("Uso: GEO_DB_URL=... load-municipality.ts <código IBGE>");
  mkdirSync(CACHE, { recursive: true });

  const t0 = Date.now();
  const [{ uf, header, lines }, setores] = await Promise.all([cnefeRows(code), setorPop(code)]);
  const col = Object.fromEntries(header.map((h, i) => [h, i]));

  const households: Household[] = [];
  const addresses: { tipo: string; titulo: string; nome: string; numero: string; lat: number; lng: number }[] = [];
  const places: { kind: PlaceKind; name: string | null; lat: number; lng: number; id: string; setor: string }[] = [];
  for (const line of lines) {
    const f = line.split(";");
    const lat = Number(f[col.LATITUDE]);
    const lng = Number(f[col.LONGITUDE]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
    addresses.push({ tipo: f[col.NOM_TIPO_SEGLOGR], titulo: f[col.NOM_TITULO_SEGLOGR], nome: f[col.NOM_SEGLOGR], numero: f[col.NUM_ENDERECO], lat, lng });
    const setor = setorKey(f[col.COD_SETOR]);
    const especie = f[col.COD_ESPECIE];
    const kind = householdKind(especie, f[col.COD_TIPO_ESPECI]);
    if (kind) {
      households.push({ lat, lng, setor, kind });
      continue;
    }
    const name = (f[col.DSC_ESTABELECIMENTO] ?? "").trim();
    const placeKind = classifyEstablishment(especie, name);
    if (placeKind) places.push({ kind: placeKind, name: name || null, lat, lng, id: f[col.COD_UNICO_ENDERECO], setor });
  }

  const streets = streetPoints(addresses);
  const cells = aggregateCells(households, setores.pop, setores.cityAvg);
  const stats = cellStats(cells);
  const apartments = households.filter((h) => h.kind === "apartments").length;

  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    await client.query("begin");
    for (const s of SOURCES) {
      await client.query(
        `insert into public.sources (id, name, publisher, url, license, ref_date, loaded_at)
         values ($1,$2,$3,$4,$5,$6, now())
         on conflict (id) do update set name = excluded.name, url = excluded.url, ref_date = excluded.ref_date, loaded_at = now()`,
        [s.id, s.name, s.publisher, s.url, s.license, s.ref_date],
      );
    }
    await client.query(
      `insert into public.municipalities (code, name, name_norm, uf, loaded_at, households, apartments, cell_households_median, cell_households_p90)
       values ($1,$2,$8,$3, now(), $4,$5,$6,$7)
       on conflict (code) do update set name = excluded.name, name_norm = excluded.name_norm, uf = excluded.uf, loaded_at = now(),
         households = excluded.households, apartments = excluded.apartments,
         cell_households_median = excluded.cell_households_median, cell_households_p90 = excluded.cell_households_p90`,
      [code, setores.name, uf, households.length, apartments, stats.median, stats.p90, normalizeText(setores.name)],
    );
    await client.query("delete from public.res_cells where municipality = $1", [code]);
    await client.query("delete from public.street_points where municipality = $1", [code]);
    await insertBatches(
      client,
      "street_points",
      ["municipality", "street", "street_label", "number", "geom"],
      streets.map((s) => [code, s.street, s.street_label, s.number, `SRID=4326;POINT(${s.lng} ${s.lat})`]),
      4,
    );
    await client.query("delete from public.places where municipality = $1 and source_id = 'ibge_cnefe_2022'", [code]);
    await insertBatches(
      client,
      "res_cells",
      ["municipality", "cell_id", "geom", "houses", "condo_houses", "apartments", "other", "pop_est"],
      cells.map((c) => [code, c.cell_id, `SRID=4326;POINT(${c.lng} ${c.lat})`, c.houses, c.condo_houses, c.apartments, c.other, c.pop_est]),
      2,
    );
    await insertBatches(
      client,
      "places",
      ["municipality", "kind", "name", "geom", "source_id", "external_id", "extra"],
      places.map((p) => [code, p.kind, p.name, `SRID=4326;POINT(${p.lng} ${p.lat})`, "ibge_cnefe_2022", p.id, JSON.stringify({ setor: p.setor })]),
      3,
    );
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    await client.end();
  }

  const byKind = places.reduce<Record<string, number>>((acc, p) => ((acc[p.kind] = (acc[p.kind] ?? 0) + 1), acc), {});
  console.log(
    JSON.stringify({
      municipality: `${setores.name}/${uf}`,
      households: households.length,
      apartments,
      cells: cells.length,
      street_points: streets.length,
      cell_median: stats.median,
      cell_p90: stats.p90,
      places: byKind,
      seconds: Math.round((Date.now() - t0) / 1000),
    }),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
