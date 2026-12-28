import test from "node:test";
import assert from "node:assert/strict";
import {
  PROVIDERS,
  PROVIDER_IDS,
  buildAuthorizeUrl,
  callbackUrl,
  createOAuthStart,
  createPreviewProfile,
  bindEconomy,
  isProviderConfigured,
  normalizeHandle,
  pkceChallenge,
  profileFromSessionUser,
  validatePkce,
  validateState,
} from "../src/lib/auth/providers.ts";
import { onRequestGet as providersGet } from "../functions/api/auth/providers.js";
import { onRequestGet as startGet } from "../functions/api/auth/[provider].js";
import { onRequestGet as callbackGet } from "../functions/api/auth/callback/[provider].js";
import { onRequestGet as sessionGet, onRequestDelete as sessionDelete } from "../functions/api/auth/session.js";

const ORIGIN = "https://perigee-23h.pages.dev";

test("catalog lists all 6 providers with callback URLs and env names", () => {
  assert.deepEqual(PROVIDER_IDS, ["x", "discord", "twitch", "google", "meta", "email"]);
  for (const p of PROVIDERS) {
    assert.equal(callbackUrl(p.id), `${ORIGIN}/api/auth/callback/${p.id}`);
    assert.ok(p.requiredEnv.length >= 2);
  }
  assert.equal(isProviderConfigured(PROVIDERS[0], {}), false);
  assert.equal(isProviderConfigured(PROVIDERS[0], { X_CLIENT_ID: "a", X_CLIENT_SECRET: "b" }), true);
});

test("authorize URLs target each provider with state and S256 PKCE", async () => {
  const start = await createOAuthStart();
  const hosts = {
    x: "x.com",
    discord: "discord.com",
    twitch: "id.twitch.tv",
    google: "accounts.google.com",
    meta: "www.facebook.com",
  };
  for (const [id, host] of Object.entries(hosts)) {
    const url = new URL(buildAuthorizeUrl(id, {
      clientId: "client-123",
      redirectUri: callbackUrl(id),
      state: start.state,
      codeChallenge: start.challenge,
    }));
    assert.equal(url.host, host, id);
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.equal(url.searchParams.get("client_id"), "client-123");
    assert.equal(url.searchParams.get("redirect_uri"), `${ORIGIN}/api/auth/callback/${id}`);
    assert.equal(url.searchParams.get("state"), start.state);
    assert.equal(url.searchParams.get("code_challenge"), start.challenge);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  }
  assert.throws(() => buildAuthorizeUrl("email", { clientId: "x", redirectUri: "y", state: "z" }));
});

test("PKCE challenge matches RFC 7636 example and validates", async () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  assert.equal(await pkceChallenge(verifier), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  assert.equal(await validatePkce(verifier, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"), true);
  assert.equal(await validatePkce(verifier, "wrong"), false);
  const a = await createOAuthStart();
  const b = await createOAuthStart();
  assert.notEqual(a.state, b.state);
  assert.equal(await validatePkce(a.verifier, a.challenge), true);
});

test("state validation rejects missing or mismatched state", () => {
  assert.equal(validateState("abc", "abc"), true);
  assert.equal(validateState("abc", "abd"), false);
  assert.equal(validateState("abc", null), false);
  assert.equal(validateState("", ""), false);
});

test("preview join creates a local profile for each provider and binds economy", () => {
  for (const id of PROVIDER_IDS) {
    const input = id === "email" ? "Player@Example.com" : "@MigiloX";
    const profile = createPreviewProfile(id, input, { orbits: 1200, prg: 0 }, new Date("2026-12-27T00:00:00Z"));
    assert.ok(profile, id);
    assert.equal(profile.mode, "preview");
    assert.equal(profile.provider, id);
    assert.equal(profile.economy.orbits, 1200);
    if (id === "email") assert.equal(profile.handle, "player@example.com");
    if (id === "x") assert.equal(profile.handle, "@MigiloX");
  }
  assert.equal(createPreviewProfile("email", "not-an-email"), null);
  assert.equal(createPreviewProfile("x", "   "), null);
  assert.equal(normalizeHandle("discord", "bad<handle>"), null);
  const p = createPreviewProfile("x", "MigiloX");
  assert.equal(bindEconomy(p, { orbits: 1380, prg: 1.5 }).economy.orbits, 1380);
  const live = profileFromSessionUser({ provider: "discord", username: "orbit", name: "Orbit" });
  assert.equal(live.mode, "live-oauth");
  assert.equal(live.providerName, "Discord");
});

test("Pages Functions: providers, unconfigured start, session", async () => {
  const env = {};
  const res = await providersGet({ request: new Request(`${ORIGIN}/api/auth/providers`), env });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.providers.map((p) => p.id), ["x", "discord", "twitch", "google", "meta", "email"]);
  for (const p of body.providers) {
    assert.equal(p.configured, false);
    assert.equal(p.callbackUrl, `${ORIGIN}/api/auth/callback/${p.id}`);
  }

  for (const id of ["x", "discord", "twitch", "google", "meta", "email"]) {
    const r = await startGet({ request: new Request(`${ORIGIN}/api/auth/${id}`), env, params: { provider: id } });
    assert.equal(r.status, 200, id);
    const j = await r.json();
    assert.equal(j.configured, false, id);
    assert.equal(j.provider, id);
  }
  const unknown = await startGet({ request: new Request(`${ORIGIN}/api/auth/nope`), env, params: { provider: "nope" } });
  assert.equal(unknown.status, 404);

  const s = await sessionGet({ request: new Request(`${ORIGIN}/api/auth/session`), env });
  assert.equal(s.status, 200);
  assert.deepEqual(await s.json(), { authenticated: false, user: null });
  const d = await sessionDelete();
  assert.match(d.headers.get("set-cookie"), /Max-Age=0/);
});

test("Pages Functions: configured provider redirects with state cookie, callback rejects bad state", async () => {
  const env = { X_CLIENT_ID: "cid", X_CLIENT_SECRET: "secret", PERIGEE_SESSION_SECRET: "session-secret" };
  const r = await startGet({ request: new Request(`${ORIGIN}/api/auth/x`), env, params: { provider: "x" } });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get("location"));
  assert.equal(loc.host, "x.com");
  assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
  const setCookie = r.headers.get("set-cookie");
  assert.match(setCookie, /perigee_oauth=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);

  const cookie = setCookie.split(";")[0];
  const bad = await callbackGet({
    request: new Request(`${ORIGIN}/api/auth/callback/x?code=abc&state=forged`, { headers: { cookie } }),
    env,
    params: { provider: "x" },
  });
  assert.equal(bad.status, 302);
  assert.match(bad.headers.get("location"), /auth_error=state_mismatch/);

  const configured = await providersGet({ request: new Request(`${ORIGIN}/api/auth/providers`), env });
  const list = (await configured.json()).providers;
  assert.equal(list.find((p) => p.id === "x").configured, true);
  assert.equal(list.find((p) => p.id === "discord").configured, false);
});
