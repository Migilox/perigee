import { PROVIDERS, callbackUrl, isConfigured, json } from "./_lib.js";

export async function onRequestGet({ request, env }) {
  const origin = new URL(request.url).origin;
  return json({
    providers: PROVIDERS.map((p) => ({
      id: p.id,
      name: p.name,
      configured: isConfigured(p, env),
      requiredEnv: p.requiredEnv,
      callbackUrl: callbackUrl(origin, p.id),
    })),
    sessionSecretConfigured: typeof env?.PERIGEE_SESSION_SECRET === "string" && env.PERIGEE_SESSION_SECRET.trim() !== "",
  });
}
