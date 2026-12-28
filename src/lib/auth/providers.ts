/**
 * Perigee multi-provider login — shared, typed module.
 *
 * Used by the browser UI and unit tests. Pure helpers take explicit inputs so
 * they stay deterministic; storage helpers fall back safely when localStorage
 * is unavailable.
 *
 * OAuth client secrets never live here. Live OAuth runs only in the Cloudflare
 * Pages Functions under functions/api/auth, which read secrets from env.
 */

export type ProviderId = "x" | "discord" | "twitch" | "google" | "meta" | "email";

export interface ProviderDefinition {
  id: ProviderId;
  name: string;
  buttonLabel: string;
  kind: "oauth" | "email";
  authorizeUrl?: string;
  tokenUrl?: string;
  scopes: string[];
  usesPkce: boolean;
  requiredEnv: string[];
}

export const LIVE_ORIGIN = "https://perigee-23h.pages.dev";
export const CREATOR_X_URL = "https://x.com/MigiloX";
export const CREATOR_HANDLE_PROOF_URL = "https://x.com/MigiloX/status/2123841972637155741";

export const PROVIDERS: ProviderDefinition[] = [
  {
    id: "x",
    name: "X",
    buttonLabel: "Continue with X",
    kind: "oauth",
    authorizeUrl: "https://x.com/i/oauth2/authorize",
    tokenUrl: "https://api.x.com/2/oauth2/token",
    scopes: ["tweet.read", "users.read"],
    usesPkce: true,
    requiredEnv: ["X_CLIENT_ID", "X_CLIENT_SECRET"],
  },
  {
    id: "discord",
    name: "Discord",
    buttonLabel: "Continue with Discord",
    kind: "oauth",
    authorizeUrl: "https://discord.com/oauth2/authorize",
    tokenUrl: "https://discord.com/api/oauth2/token",
    scopes: ["identify", "email"],
    usesPkce: true,
    requiredEnv: ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"],
  },
  {
    id: "twitch",
    name: "Twitch",
    buttonLabel: "Continue with Twitch",
    kind: "oauth",
    authorizeUrl: "https://id.twitch.tv/oauth2/authorize",
    tokenUrl: "https://id.twitch.tv/oauth2/token",
    scopes: ["user:read:email"],
    usesPkce: true,
    requiredEnv: ["TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET"],
  },
  {
    id: "google",
    name: "Google",
    buttonLabel: "Continue with Google",
    kind: "oauth",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes: ["openid", "email", "profile"],
    usesPkce: true,
    requiredEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  },
  {
    id: "meta",
    name: "Facebook / Meta",
    buttonLabel: "Continue with Facebook / Meta",
    kind: "oauth",
    authorizeUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    scopes: ["public_profile", "email"],
    usesPkce: true,
    requiredEnv: ["META_CLIENT_ID", "META_CLIENT_SECRET"],
  },
  {
    id: "email",
    name: "Email",
    buttonLabel: "Continue with Email",
    kind: "email",
    scopes: [],
    usesPkce: false,
    requiredEnv: ["RESEND_API_KEY", "AUTH_FROM_EMAIL"],
  },
];

export const PROVIDER_IDS: ProviderId[] = PROVIDERS.map((p) => p.id);

export function getProvider(id: string): ProviderDefinition | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function callbackUrl(provider: ProviderId, origin: string = LIVE_ORIGIN): string {
  return `${origin.replace(/\/+$/, "")}/api/auth/callback/${provider}`;
}

export function isProviderConfigured(provider: ProviderDefinition, env: Record<string, unknown>): boolean {
  return provider.requiredEnv.every((key) => typeof env[key] === "string" && (env[key] as string).trim() !== "");
}

// ---------- encoding helpers ----------

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

export interface OAuthStart {
  state: string;
  verifier: string;
  challenge: string;
}

export async function createOAuthStart(): Promise<OAuthStart> {
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = await pkceChallenge(verifier);
  return { state, verifier, challenge };
}

/** Constant-time-ish string comparison for state validation. */
export function safeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function validateState(expected: string | null | undefined, received: string | null | undefined): boolean {
  if (!expected || !received) return false;
  return safeEqual(expected, received);
}

export async function validatePkce(verifier: string | null | undefined, challenge: string | null | undefined): Promise<boolean> {
  if (!verifier || !challenge) return false;
  if (verifier.length < 43 || verifier.length > 128) return false;
  return safeEqual(await pkceChallenge(verifier), challenge);
}

export interface AuthorizeUrlInput {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge?: string;
}

export function buildAuthorizeUrl(providerId: ProviderId, input: AuthorizeUrlInput): string {
  const provider = getProvider(providerId);
  if (!provider || provider.kind !== "oauth" || !provider.authorizeUrl) {
    throw new Error(`Provider ${providerId} does not use OAuth redirects`);
  }
  const url = new URL(provider.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", provider.scopes.join(" "));
  url.searchParams.set("state", input.state);
  if (provider.usesPkce && input.codeChallenge) {
    url.searchParams.set("code_challenge", input.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.toString();
}

// ---------- player profile (browser) ----------

export type JoinMode = "live-oauth" | "preview";

export interface PlayerProfile {
  version: 1;
  provider: ProviderId;
  providerName: string;
  handle: string;
  displayName: string;
  avatarText: string;
  mode: JoinMode;
  joinedAt: string;
  /** Economy binding captured when the player joined or last synced. */
  economy: { orbits: number; prg: number } | null;
}

export const PROFILE_KEY = "perigee.player.v1";

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function avatarTextFor(handle: string): string {
  const clean = handle.replace(/^@/, "").trim();
  const parts = clean.split(/[\s._@-]+/).filter(Boolean);
  const letters = parts.length >= 2 ? parts[0][0] + parts[1][0] : clean.slice(0, 2);
  return (letters || "P").toUpperCase();
}

export function normalizeHandle(provider: ProviderId, raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (provider === "email") {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value.toLowerCase() : null;
  }
  const handle = value.replace(/^@/, "");
  if (!/^[\w.\- ]{1,40}$/.test(handle)) return null;
  return provider === "x" ? `@${handle}` : handle;
}

export function createPreviewProfile(
  providerId: ProviderId,
  rawHandle: string,
  economy: { orbits: number; prg: number } | null = null,
  now: Date = new Date(),
): PlayerProfile | null {
  const provider = getProvider(providerId);
  if (!provider) return null;
  const handle = normalizeHandle(providerId, rawHandle);
  if (!handle) return null;
  return {
    version: 1,
    provider: providerId,
    providerName: provider.name,
    handle,
    displayName: handle.replace(/^@/, ""),
    avatarText: avatarTextFor(handle),
    mode: "preview",
    joinedAt: now.toISOString(),
    economy,
  };
}

export function profileFromSessionUser(
  user: { provider: string; id?: string; username?: string; name?: string; email?: string },
  economy: { orbits: number; prg: number } | null = null,
  now: Date = new Date(),
): PlayerProfile | null {
  const provider = getProvider(user.provider);
  if (!provider) return null;
  const handle = user.username ? (provider.id === "x" ? `@${user.username.replace(/^@/, "")}` : user.username) : user.email || user.name || user.id || "player";
  return {
    version: 1,
    provider: provider.id,
    providerName: provider.name,
    handle,
    displayName: user.name || handle,
    avatarText: avatarTextFor(handle),
    mode: "live-oauth",
    joinedAt: now.toISOString(),
    economy,
  };
}

export function bindEconomy(profile: PlayerProfile, economy: { orbits: number; prg: number }): PlayerProfile {
  return { ...profile, economy: { orbits: economy.orbits, prg: economy.prg } };
}

export function loadProfile(): PlayerProfile | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PlayerProfile;
    if (parsed && parsed.version === 1 && getProvider(parsed.provider) && typeof parsed.handle === "string") return parsed;
  } catch {
    // ignore corrupt profile
  }
  return null;
}

export function saveProfile(profile: PlayerProfile): void {
  try {
    storage()?.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }
}

export function clearProfile(): void {
  try {
    storage()?.removeItem(PROFILE_KEY);
  } catch {
    // ignore
  }
}
