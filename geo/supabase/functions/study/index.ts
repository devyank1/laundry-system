// Edge Function do geolocalizador: só o app chama (segredo servidor-a-servidor).
// POST { addresses, radius }                  → { results }  (a cidade vem de cada endereço)
// POST { action: "feedback", key, verdict }    → { ok: true }
// POST { action: "goto", q }                   → { place }    (caixa "Ir para…" do mapa)
import { createClient } from "npm:@supabase/supabase-js@2";
import { findPlace, prepareStudy, runStudy, validateRequest, type StudyDeps } from "../_shared/study.ts";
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

  const deps: StudyDeps = {
    fetch,
    async cityState(code) {
      const { data, error } = await db.from("municipalities").select("status").eq("code", code).maybeSingle();
      if (error) throw error;
      return data;
    },
    async requestCityLoad(city) {
      const { data, error } = await db.rpc("request_city_load", { p_code: city.code, p_name: city.name, p_uf: city.uf });
      if (error) throw error;
      return data === true;
    },
    async dispatchCityLoad(code) {
      // Carregador: workflow "geo-load-city" no GitHub Actions.
      const token = Deno.env.get("GEO_GITHUB_TOKEN");
      const repo = Deno.env.get("GEO_GITHUB_REPO");
      if (!token || !repo) {
        // Sem carregador: deixa como "falhou" para o próximo pedido tentar de novo.
        await db.from("municipalities").update({ status: "failed" }).eq("code", code).eq("status", "loading");
        return false;
      }
      const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "geolocalizador" },
        body: JSON.stringify({ event_type: "geo-load-city", client_payload: { code: String(code) } }),
      });
      if (!res.ok) {
        console.error("dispatch failed", res.status);
        await db.from("municipalities").update({ status: "failed" }).eq("code", code).eq("status", "loading");
      }
      return res.ok;
    },
    async touchCity(code) {
      await db.rpc("touch_city", { p_code: code });
    },
    async studyArea(lat, lng, radius) {
      const { data, error } = await db.rpc("study_area", { p_lat: lat, p_lng: lng, p_radius_m: radius });
      if (error) throw error;
      return data;
    },
    async studyCells(lat, lng, radius) {
      const { data, error } = await db.rpc("study_cells", { p_lat: lat, p_lng: lng, p_radius_m: radius });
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
    env: { tomtomKey: Deno.env.get("TOMTOM_KEY") ?? undefined, googleKey: Deno.env.get("GOOGLE_MAPS_KEY") ?? undefined },
  };

  if (body?.action === "goto") {
    if (typeof body.q !== "string" || body.q.trim().length < 3 || body.q.length > 120) return json(400, { error: "Digite uma cidade, bairro ou endereço." });
    try {
      const place = await findPlace(deps, body.q);
      return place ? json(200, { place }) : json(404, { error: "Lugar não encontrado." });
    } catch (err) {
      console.error("goto failed", err);
      return json(502, { error: "Busca no mapa indisponível agora." });
    }
  }

  const invalid = validateRequest(body);
  if (invalid) return json(400, { error: invalid });

  const client = (req.headers.get("x-geo-client") ?? "").slice(0, 80);
  if (!client) return json(400, { error: "Cliente não informado." });

  try {
    const prepared = await prepareStudy(body, deps);
    // Cidade sendo preparada (ou não encontrada): responde sem gastar o limite do dia.
    if ("results" in prepared) return json(200, { results: prepared.results });

    // Limite diário por empresa (o app manda quem é em x-geo-client).
    const { data: allowed, error: quotaError } = await db.rpc("take_study_quota", { p_client: client, p_limit: DAILY_LIMIT });
    if (quotaError) return json(500, { error: "Não foi possível montar o estudo agora. Tente de novo." });
    if (!allowed) return json(429, { error: `Limite de ${DAILY_LIMIT} estudos por dia atingido. Amanhã libera de novo.` });

    return json(200, { results: await runStudy(body, deps, prepared.located) });
  } catch (err) {
    console.error("study failed", err);
    return json(500, { error: "Não foi possível montar o estudo agora. Tente de novo." });
  }
});
