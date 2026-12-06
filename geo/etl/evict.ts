// Esquece as cidades sem estudo há N dias (padrão 30). Roda todo dia no GitHub Actions.
// Uso: GEO_DB_URL=postgres://... node --experimental-strip-types etl/evict.ts [dias]
import pg from "pg";

async function main() {
  const days = Number(process.argv[2] ?? 30);
  const dbUrl = process.env.GEO_DB_URL;
  if (!dbUrl) throw new Error("Uso: GEO_DB_URL=... evict.ts [dias]");
  if (!Number.isInteger(days) || days < 1) throw new Error("Dias inválido.");
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{ code: number }>("select public.evict_stale_cities($1) as code", [days]);
    console.log(JSON.stringify({ evicted: rows.map((r) => r.code), days }));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
