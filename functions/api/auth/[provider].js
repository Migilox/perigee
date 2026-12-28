import {
  buildAuthorizeUrl,
  callbackUrl,
  clearCookie,
  clientCredentials,
  createMagicToken,
  getProvider,
  isConfigured,
  json,
  oauthCookie,
  pkceChallenge,
  randomToken,
  redirect,
  sessionSecret,
  validEmail,
} from "./_lib.js";

function notConfigured(provider, origin, extra = {}) {
  return json({
    configured: false,
    provider: provider.id,
    requiredEnv: provider.requiredEnv,
    callbackUrl: callbackUrl(origin, provider.id),
    mode: "preview",
    message: provider.name + " live login is not configured yet. Use Preview Join on the site.",
    ...extra,
  });
}

async function handleEmail(request, env, provider, origin) {
  const configured = isConfigured(provider, env);
  const secret = sessionSecret(env);
  if (request.method === "GET") {
    return json({
      configured,
      provider: "email",
      requiredEnv: provider.requiredEnv,
      callbackUrl: callbackUrl(origin, "email"),
      mode: configured && secret ? "magic-link" : "preview",
      method: "POST",
      message: configured && secret ? "POST an email address to receive a magic link." : "Email magic links are not configured yet. Use Preview Join on the site.",
    });
  }
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let email = "";
  try {
    const type = request.headers.get("content-type") || "";
    if (type.includes("application/json")) {
      const body = await request.json();
      email = String(body.email || "");
    } else {
      const form = await request.formData();
      email = String(form.get("email") || "");
    }
  } catch {
    email = "";
  }
  email = email.trim().toLowerCase();
  if (!validEmail(email)) return json({ ok: false, provider: "email", error: "invalid_email" }, 400);

  if (!configured || !secret) {
    return notConfigured(provider, origin, { ok: true, preview: true, email, message: "Email delivery is not configured. Preview Join signs you in locally on this device." });
  }

  const token = await createMagicToken(email, secret);
  const link = callbackUrl(origin, "email") + "?token=" + encodeURIComponent(token);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" },
      body: JSON.stringify({
        from: env.AUTH_FROM_EMAIL,
        to: [email],
        subject: "Your Perigee server join link",
        text: "Join the Perigee server: " + link + "\n\nThis link expires in 15 minutes.",
      }),
    });
    if (!res.ok) return json({ ok: false, provider: "email", error: "email_send_failed", status: res.status }, 502);
  } catch {
    return json({ ok: false, provider: "email", error: "email_send_failed" }, 502);
  }
  return json({ ok: true, provider: "email", sent: true, message: "Check your inbox for the Perigee join link." });
}

async function start(context) {
  const { request, env, params } = context;
  const id = String(params.provider || "").toLowerCase();
  const provider = getProvider(id);
  const origin = new URL(request.url).origin;
  if (!provider) return json({ error: "unknown_provider", provider: id }, 404);

  if (provider.kind === "email") return handleEmail(request, env, provider, origin);
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);

  if (!isConfigured(provider, env)) return notConfigured(provider, origin);

  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = await pkceChallenge(verifier);
  const { clientId } = clientCredentials(provider, env);
  const location = buildAuthorizeUrl(provider, { clientId, redirectUri: callbackUrl(origin, provider.id), state, challenge });
  const secret = sessionSecret(env);
  return redirect(location, [await oauthCookie({ state, verifier, provider: provider.id }, secret)]);
}

export const onRequestGet = start;
export const onRequestPost = start;
