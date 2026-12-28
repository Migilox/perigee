import {
  callbackUrl,
  clearCookie,
  clientCredentials,
  exchangeCode,
  fetchProfile,
  getProvider,
  isConfigured,
  json,
  OAUTH_COOKIE,
  readMagicToken,
  readOAuthCookie,
  redirect,
  safeEqual,
  sessionCookie,
  sessionSecret,
} from "../_lib.js";

function back(origin, params, cookies = []) {
  const q = new URLSearchParams(params).toString();
  return redirect(origin + "/?" + q + "#server-join", cookies);
}

export async function onRequestGet({ request, env, params }) {
  const url = new URL(request.url);
  const origin = url.origin;
  const id = String(params.provider || "").toLowerCase();
  const provider = getProvider(id);
  if (!provider) return json({ error: "unknown_provider", provider: id }, 404);
  const secret = sessionSecret(env);

  if (provider.kind === "email") {
    if (!isConfigured(provider, env) || !secret) {
      return json({ configured: false, provider: "email", requiredEnv: provider.requiredEnv, callbackUrl: callbackUrl(origin, "email"), mode: "preview" });
    }
    const email = await readMagicToken(url.searchParams.get("token"), secret);
    if (!email) return back(origin, { auth_error: "invalid_or_expired_link" }, [clearCookie(OAUTH_COOKIE)]);
    const user = { provider: "email", id: email, username: email, name: email.split("@")[0], email };
    return back(origin, { joined: "email" }, [await sessionCookie(user, secret)]);
  }

  if (!isConfigured(provider, env)) {
    return json({ configured: false, provider: provider.id, requiredEnv: provider.requiredEnv, callbackUrl: callbackUrl(origin, provider.id), mode: "preview" });
  }
  if (!secret) {
    return json({ configured: false, provider: provider.id, requiredEnv: ["PERIGEE_SESSION_SECRET"], callbackUrl: callbackUrl(origin, provider.id), mode: "preview", message: "PERIGEE_SESSION_SECRET is required to sign sessions." });
  }

  const providerError = url.searchParams.get("error");
  if (providerError) return back(origin, { auth_error: providerError }, [clearCookie(OAUTH_COOKIE)]);

  const stored = await readOAuthCookie(request, secret);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (!stored || stored.provider !== provider.id || !state || !safeEqual(String(stored.state), state) || !code) {
    return back(origin, { auth_error: "state_mismatch" }, [clearCookie(OAUTH_COOKIE)]);
  }

  try {
    const { clientId, clientSecret } = clientCredentials(provider, env);
    const accessToken = await exchangeCode(provider, {
      clientId,
      clientSecret,
      code,
      redirectUri: callbackUrl(origin, provider.id),
      verifier: stored.verifier,
    });
    const user = await fetchProfile(provider, accessToken, clientId);
    return back(origin, { joined: provider.id }, [await sessionCookie(user, secret), clearCookie(OAUTH_COOKIE)]);
  } catch (err) {
    return back(origin, { auth_error: "exchange_failed" }, [clearCookie(OAUTH_COOKIE)]);
  }
}
