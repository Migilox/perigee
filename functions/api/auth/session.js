import { json, readSession } from "./_lib.js";

export async function onRequestGet({ request, env }) {
  const user = await readSession(request, env);
  return json({ authenticated: Boolean(user), user: user || null });
}

export async function onRequestDelete() {
  return json({ authenticated: false, user: null }, 200, {
    "set-cookie": "perigee_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
  });
}
