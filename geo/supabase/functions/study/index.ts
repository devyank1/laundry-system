// Edge Function do geolocalizador: só o app chama (segredo servidor-a-servidor).
// POST { addresses, radius, city? }            → { results }
// POST { action: "feedback", key, verdict }    → { ok: true }
import { createClient } from "npm:@supabase/supabase-js@2";
import { runStudy, validateRequest, type StudyDeps } from "../_shared/study.ts";
import type { Feedback } from "../_shared/score.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

const DAILY_LIMIT = Number(Deno.env.get("GEO_DAILY_LIMIT") ?? 30);

const VERDICTS: Feedback[] = ["nao_existe", "direto", "indireto", "industrial"];

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Método não permitido." });
  const secret = Deno.env.get("GEO_SECRET") ?? "";
  if (!secret || !sameSecret(req.headers.get("x-geo-secret") ?? "", secret)) return json(401, { error: "Não autorizado." });

  const body = await req.json().catch(() => null);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  if (body?.action === "feedback") {
    if (typeof body.key !== "string" || body.key.length > 300 || !VERDICTS.includes(body.verdict)) {
      return json(400, { error: "Correção inválida." });
    }
    const { error } = await db
      .from("competitor_feedback")
      .upsert({ place_key: body.key, verdict: body.verdict, updated_at: new Date().toISOString() });
    return error ? json(500, { error: "Não foi possível salvar a correção." }) : json(200, { ok: true });
  }

  const invalid = validateRequest(body);
  if (invalid) return json(400, { error: invalid });

  // Limite diário por empresa (o app manda quem é em x-geo-client).
  const client = (req.headers.get("x-geo-client") ?? "").slice(0, 80);
  if (!client) return json(400, { error: "Cliente não informado." });
  const { data: allowed, error: quotaError } = await db.rpc("take_study_quota", { p_client: client, p_limit: DAILY_LIMIT });
  if (quotaError) return json(500, { error: "Não foi possível montar o estudo agora. Tente de novo." });
  if (!allowed) return json(429, { error: `Limite de ${DAILY_LIMIT} estudos por dia atingido. Amanhã libera de novo.` });

  const deps: StudyDeps = {
    fetch,
    async geocodeCnefe(city, uf, street, number) {
      const { data, error } = await db.rpc("geocode_cnefe", { p_city: city, p_uf: uf, p_street: street, p_number: number });
      if (error) throw error;
      return data;
    },
    async studyArea(lat, lng, radius) {
      const { data, error } = await db.rpc("study_area", { p_lat: lat, p_lng: lng, p_radius_m: radius });
      if (error) throw error;
      return data;
    },
    async municipality(code) {
      const { data } = await db
        .from("municipalities")
        .select("code,name,uf,households,apartments,cell_households_median,cell_households_p90")
        .eq("code", code)
        .maybeSingle();
      return data;
    },
    async feedback(keys) {
      const { data } = await db.from("competitor_feedback").select("place_key,verdict").in("place_key", keys);
      return Object.fromEntries((data ?? []).map((r) => [r.place_key, r.verdict]));
    },
    async sources(ids) {
      if (ids.length === 0) return [];
      const { data } = await db.from("sources").select("id,name,publisher,url,license,ref_date,loaded_at").in("id", ids);
      return data ?? [];
    },
    async cacheGet(key) {
      const { data } = await db.from("api_cache").select("payload").eq("key", key).gt("expires_at", new Date().toISOString()).maybeSingle();
      return data?.payload ?? null;
    },
    async cacheSet(key, payload, ttl) {
      await db.from("api_cache").upsert({ key, payload, expires_at: new Date(Date.now() + ttl * 1000).toISOString() });
    },
    env: { tomtomKey: Deno.env.get("TOMTOM_KEY") ?? undefined, googleKey: Deno.env.get("GOOGLE_PLACES_KEY") ?? undefined },
  };

  try {
    return json(200, { results: await runStudy(body, deps) });
  } catch (err) {
    console.error("study failed", err);
    return json(500, { error: "Não foi possível montar o estudo agora. Tente de novo." });
  }
});
