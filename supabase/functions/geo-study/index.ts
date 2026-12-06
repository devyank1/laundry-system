// POST /functions/v1/geo-study — admin e empresa (dono e vendedores).
import { createSupabaseAdminClient, requireEnv } from "../_shared/supabaseAdmin.ts";
import { getCaller } from "../_shared/http.ts";
import { handleGeoStudy } from "./handler.ts";

Deno.serve((req) => {
  const admin = createSupabaseAdminClient();
  const geoUrl = requireEnv("GEO_URL");
  const geoSecret = requireEnv("GEO_SECRET");
  return handleGeoStudy(req, {
    allowedOrigin: requireEnv("APP_PUBLIC_URL"),
    getCaller: (r) => getCaller(admin, r),
    callGeo: async (body, client) => {
      const res = await fetch(`${geoUrl}/functions/v1/study`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-geo-secret": geoSecret, "x-geo-client": client },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
      const data = await res.json().catch(() => ({ error: "Resposta inválida do estudo." }));
      return { status: res.status, body: data };
    },
  });
});
