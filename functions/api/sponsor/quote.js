import { json } from "../auth/_lib.js";
import { handleSponsorRoute } from "./_lib.js";

export async function onRequestPost(context) {
  return handleSponsorRoute(context);
}

export async function onRequestGet() {
  return json({ error: "method_not_allowed" }, 405);
}
