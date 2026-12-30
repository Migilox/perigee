// Shared helpers for the dry-run gas sponsorship Pages Functions.
// Files under functions/ whose name starts with "_" are not routed.

import { createRelayer, createSponsorHandler } from "../../../src/lib/gasless/index.ts";
import { json, readSession, sessionSecret } from "../auth/_lib.js";

let cachedRelayer = null;
let cachedKey = "";

function envStrings(env) {
  const out = {};
  if (!env || typeof env !== "object") return out;
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

export function resetSponsorRuntime() {
  cachedRelayer = null;
  cachedKey = "";
}

function runtime(env) {
  const strings = envStrings(env);
  const key = JSON.stringify(strings);
  if (!cachedRelayer || cachedKey !== key) {
    cachedRelayer = createRelayer({ env: strings });
    cachedKey = key;
  }
  return cachedRelayer;
}

function sessionUserId(user) {
  if (!user) return "";
  const id = user.id || user.username || user.email || "user";
  return String(user.provider || "session") + ":" + String(id);
}

export async function handleSponsorRoute(context, { requireAuth = true } = {}) {
  const { request, env } = context;
  const secret = sessionSecret(env);
  const user = await readSession(request, env);
  if (requireAuth && secret && !user) {
    return json({ error: "unauthenticated" }, 401);
  }
  const userId = sessionUserId(user);
  const handler = createSponsorHandler(runtime(env), userId ? { userId } : {});
  return handler(request);
}
