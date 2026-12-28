import { json } from "../auth/_lib.js";
import { handleSponsorRoute } from "./_lib.js";

export async function onRequestGet(context) {
  return handleSponsorRoute(context, { requireAuth: false });
}

export async function onRequestPost() {
  return json({ error: "method_not_allowed" }, 405);
}
