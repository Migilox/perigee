// Shared helpers for Perigee Pages Functions auth.
// Files under functions/ whose name starts with "_" are not routed.

export const PROVIDERS = [
  {
    id: "x",
    name: "X",
    kind: "oauth",
    authorizeUrl: "https://x.com/i/oauth2/authorize",
    tokenUrl: "https://api.x.com/2/oauth2/token",
    scopes: ["tweet.read", "users.read"],
    requiredEnv: ["X_CLIENT_ID", "X_CLIENT_SECRET"],
    tokenAuth: "basic",
  },
  {
    id: "discord",
    name: "Discord",
    kind: "oauth",
    authorizeUrl: "https://discord.com/oauth2/authorize",
    tokenUrl: "https://discord.com/api/oauth2/token",
    scopes: ["identify", "email"],
    requiredEnv: ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"],
    tokenAuth: "body",
  },
  {
    id: "twitch",
    name: "Twitch",
    kind: "oauth",
    authorizeUrl: "https://id.twitch.tv/oauth2/authorize",
    tokenUrl: "https://id.twitch.tv/oauth2/token",
    scopes: ["user:read:email"],
    requiredEnv: ["TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET"],
    tokenAuth: "body",
  },
  {
    id: "google",
    name: "Google",
    kind: "oauth",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes: ["openid", "email", "profile"],
    requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    tokenAuth: "body",
  },
  {
    id: "meta",
    name: "Facebook / Meta",
    kind: "oauth",
    authorizeUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    scopes: ["public_profile", "email"],
    requiredEnv: ["META_CLIENT_ID", "META_CLIENT_SECRET"],
    tokenAuth: "body",
  },
  {
    id: "email",
    name: "Email",
    kind: "email",
    scopes: [],
    requiredEnv: ["RESEND_API_KEY", "AUTH_FROM_EMAIL"],
  },
];

export const OAUTH_COOKIE = "perigee_oauth";
export const SESSION_COOKIE = "perigee_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const OAUTH_TTL_SECONDS = 600;
const MAGIC_TTL_SECONDS = 900;

export function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id);
}

export function envValue(env, key) {
  const v = env ? env[key] : undefined;
  return typeof v === "string" && v.trim() !== "" ? v.trim() : "";
}

export function isConfigured(provider, env) {
  return provider.requiredEnv.every((key) => envValue(env, key) !== "");
}

export function clientCredentials(provider, env) {
  return {
    clientId: envValue(env, provider.requiredEnv[0]),
    clientSecret: envValue(env, provider.requiredEnv[1]),
  };
}

export function callbackUrl(origin, providerId) {
  return origin.replace(/\/+$/, "") + "/api/auth/callback/" + providerId;
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function redirect(location, cookies = []) {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 302, headers });
}

// ---------- base64url ----------

export function b64urlEncode(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function b64urlDecode(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomToken(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return b64urlEncode(bytes);
}

export async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64urlEncode(new Uint8Array(digest));
}

export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- HMAC signed compact tokens ----------

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

export async function signToken(payload, secret) {
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(body));
  return body + "." + b64urlEncode(new Uint8Array(sig));
}

export async function verifyToken(token, secret) {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  try {
    const expected = b64urlEncode(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(body))));
    if (!safeEqual(expected, sig)) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
    if (payload && typeof payload.exp === "number" && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sessionSecret(env) {
  return envValue(env, "PERIGEE_SESSION_SECRET");
}

// ---------- cookies ----------

export function parseCookies(request) {
  const header = request.headers.get("cookie") || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function cookie(name, value, maxAge) {
  return name + "=" + encodeURIComponent(value) + "; Path=/; Max-Age=" + maxAge + "; HttpOnly; Secure; SameSite=Lax";
}

export function clearCookie(name) {
  return name + "=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";
}

export async function oauthCookie(payload, secret) {
  const value = secret ? await signToken({ ...payload, exp: Math.floor(Date.now() / 1000) + OAUTH_TTL_SECONDS }, secret) : b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  return cookie(OAUTH_COOKIE, value, OAUTH_TTL_SECONDS);
}

export async function readOAuthCookie(request, secret) {
  const raw = parseCookies(request)[OAUTH_COOKIE];
  if (!raw) return null;
  if (secret) return verifyToken(raw, secret);
  try {
    return JSON.parse(new TextDecoder().decode(b64urlDecode(raw)));
  } catch {
    return null;
  }
}

export async function sessionCookie(user, secret) {
  const now = Math.floor(Date.now() / 1000);
  const token = await signToken({ user, iat: now, exp: now + SESSION_TTL_SECONDS }, secret);
  return cookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS);
}

export async function readSession(request, env) {
  const secret = sessionSecret(env);
  if (!secret) return null;
  const raw = parseCookies(request)[SESSION_COOKIE];
  if (!raw) return null;
  const payload = await verifyToken(raw, secret);
  return payload && payload.user ? payload.user : null;
}

// ---------- magic links ----------

export async function createMagicToken(email, secret) {
  const now = Math.floor(Date.now() / 1000);
  return signToken({ email, purpose: "magic", iat: now, exp: now + MAGIC_TTL_SECONDS }, secret);
}

export async function readMagicToken(token, secret) {
  const payload = await verifyToken(token, secret);
  if (!payload || payload.purpose !== "magic" || typeof payload.email !== "string") return null;
  return payload.email;
}

export function validEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

// ---------- OAuth ----------

export function buildAuthorizeUrl(provider, { clientId, redirectUri, state, challenge }) {
  const url = new URL(provider.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", provider.scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeCode(provider, { clientId, clientSecret, code, redirectUri, verifier }) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  const headers = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (provider.tokenAuth === "basic") {
    headers.authorization = "Basic " + btoa(clientId + ":" + clientSecret);
    body.set("client_id", clientId);
  } else {
    body.set("client_id", clientId);
    body.set("client_secret", clientSecret);
  }
  const res = await fetch(provider.tokenUrl, { method: "POST", headers, body });
  if (!res.ok) throw new Error("token_exchange_failed_" + res.status);
  const data = await res.json();
  if (!data || typeof data.access_token !== "string") throw new Error("token_missing");
  return data.access_token;
}

export async function fetchProfile(provider, accessToken, clientId) {
  const auth = { authorization: "Bearer " + accessToken, accept: "application/json" };
  if (provider.id === "x") {
    const res = await fetch("https://api.x.com/2/users/me?user.fields=profile_image_url,name,username", { headers: auth });
    if (!res.ok) throw new Error("profile_failed_" + res.status);
    const { data } = await res.json();
    return { provider: "x", id: String(data.id), username: data.username, name: data.name, avatar: data.profile_image_url || null };
  }
  if (provider.id === "discord") {
    const res = await fetch("https://discord.com/api/users/@me", { headers: auth });
    if (!res.ok) throw new Error("profile_failed_" + res.status);
    const d = await res.json();
    return { provider: "discord", id: String(d.id), username: d.global_name || d.username, name: d.global_name || d.username, email: d.email || null, avatar: d.avatar ? "https://cdn.discordapp.com/avatars/" + d.id + "/" + d.avatar + ".png" : null };
  }
  if (provider.id === "twitch") {
    const res = await fetch("https://api.twitch.tv/helix/users", { headers: { ...auth, "client-id": clientId } });
    if (!res.ok) throw new Error("profile_failed_" + res.status);
    const d = await res.json();
    const u = (d.data && d.data[0]) || {};
    return { provider: "twitch", id: String(u.id), username: u.login, name: u.display_name || u.login, email: u.email || null, avatar: u.profile_image_url || null };
  }
  if (provider.id === "google") {
    const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: auth });
    if (!res.ok) throw new Error("profile_failed_" + res.status);
    const u = await res.json();
    return { provider: "google", id: String(u.sub), username: u.email || u.name, name: u.name || u.email, email: u.email || null, avatar: u.picture || null };
  }
  if (provider.id === "meta") {
    const res = await fetch("https://graph.facebook.com/v21.0/me?fields=id,name,email,picture.type(large)", { headers: auth });
    if (!res.ok) throw new Error("profile_failed_" + res.status);
    const u = await res.json();
    return { provider: "meta", id: String(u.id), username: u.name, name: u.name, email: u.email || null, avatar: (u.picture && u.picture.data && u.picture.data.url) || null };
  }
  throw new Error("unknown_provider");
}
