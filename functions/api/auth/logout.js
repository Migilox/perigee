import { clearCookie, json, redirect, SESSION_COOKIE } from "./_lib.js";

export async function onRequestPost() {
  return json({ authenticated: false, user: null }, 200, { "set-cookie": clearCookie(SESSION_COOKIE) });
}

export async function onRequestGet({ request }) {
  const origin = new URL(request.url).origin;
  return redirect(origin + "/#server-join", [clearCookie(SESSION_COOKIE)]);
}
