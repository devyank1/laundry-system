// Estudo de ponto: o navegador chama esta função; ela confere quem é e
// repassa ao geolocalizador (projeto Supabase separado) com o segredo
// servidor-a-servidor. O segredo e as chaves de API nunca vão ao navegador.
import { json, type Caller } from "../_shared/http.ts";
import { readJson } from "../_shared/ownerGuard.ts";

export interface GeoStudyDeps {
  allowedOrigin: string;
  getCaller: (req: Request) => Promise<Caller | null>;
  /** chama o geo; `client` identifica a empresa (limite diário) */
  callGeo: (body: Record<string, unknown>, client: string) => Promise<{ status: number; body: Record<string, unknown> }>;
}

function pick(body: Record<string, unknown>): Record<string, unknown> {
  if (body.action === "feedback") return { action: "feedback", key: body.key, verdict: body.verdict };
  if (body.action === "goto") return { action: "goto", q: body.q };
  const out: Record<string, unknown> = { addresses: body.addresses, radius: body.radius };
  if (body.city !== undefined) out.city = body.city;
  return out;
}

export async function handleGeoStudy(req: Request, deps: GeoStudyDeps): Promise<Response> {
  const reply = (status: number, body: Record<string, unknown>) => json(status, body, deps.allowedOrigin);
  if (req.method === "OPTIONS") return reply(200, {});
  if (req.method !== "POST") return reply(405, { error: "Método não permitido." });
  const caller = await deps.getCaller(req);
  if (!caller) return reply(401, { error: "Sua sessão expirou. Entre novamente." });
  if (caller.role === "empresa" && !caller.companyId) return reply(403, { error: "Sua conta não está ligada a uma empresa." });

  const body = await readJson(req);
  if (!body) return reply(400, { error: "Pedido inválido." });
  const client = caller.role === "admin" ? `admin:${caller.id}` : `company:${caller.companyId}`;

  try {
    const geo = await deps.callGeo(pick(body), client);
    return reply(geo.status, geo.body);
  } catch (err) {
    console.error("geo-study failed", { reason: err instanceof Error ? err.name : "unknown" });
    return reply(502, { error: "O Geomarketing para expansão está indisponível agora. Tente de novo em alguns minutos." });
  }
}
