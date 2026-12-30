import type { GaslessRelayer } from "../relayer.ts";
import type { EvmCall, SponsorRequest } from "../types.ts";

/**
 * Framework-free HTTP handler (Request -> Response), so it drops into
 * Cloudflare Pages Functions (functions/api/sponsor), Workers, or any
 * fetch-style runtime. Mount it behind the existing auth/session check.
 *
 *   POST /api/sponsor/quote    -> policy decision only
 *   POST /api/sponsor          -> dry-run simulation (or live if fully enabled)
 *   GET  /api/sponsor/reserve  -> Operations Reserve snapshot
 */

type Json = Record<string, unknown>;

export interface SponsorHandlerOptions {
  /** When set, overrides the client-supplied userId (used to bind a session). */
  userId?: string;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

function toBig(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === "string" && /^\d+$/.test(v)) return BigInt(v);
  throw new Error("amount must be a non-negative integer");
}

export function parseSponsorRequest(body: Json): SponsorRequest {
  if (body.chain === "solana") {
    const ixs = Array.isArray(body.instructions) ? (body.instructions as Json[]) : [];
    const serializedTxBase64 = String(body.serializedTxBase64 ?? "");
    if (!serializedTxBase64) throw new Error("serializedTxBase64 is required");
    return {
      chain: "solana",
      mode: "solana-fee-payer",
      userId: String(body.userId ?? ""),
      userWallet: String(body.userWallet ?? ""),
      serializedTxBase64,
      instructions: ixs.map((i) => ({ programId: String(i.programId ?? ""), ...(i.name ? { name: String(i.name) } : {}) })),
      signers: Array.isArray(body.signers) ? (body.signers as unknown[]).map(String) : [],
      ...(body.feePayer ? { feePayer: String(body.feePayer) } : {}),
      estimatedFeeLamports: toBig(body.estimatedFeeLamports ?? "0"),
    };
  }
  if (body.chain === "evm") {
    if (body.mode !== undefined && body.mode !== "evm-erc4337" && body.mode !== "evm-eip7702") {
      throw new Error("mode must be 'evm-erc4337' or 'evm-eip7702'");
    }
    const mode = body.mode === "evm-eip7702" ? "evm-eip7702" : "evm-erc4337";
    const calls = Array.isArray(body.calls) ? (body.calls as Json[]) : [];
    return {
      chain: "evm",
      mode,
      userId: String(body.userId ?? ""),
      sender: String(body.sender ?? ""),
      chainId: Number(body.chainId ?? 0),
      calls: calls.map<EvmCall>((c) => ({
        target: String(c.target ?? ""),
        selector: String(c.selector ?? ""),
        ...(c.valueWei !== undefined ? { valueWei: toBig(c.valueWei) } : {}),
      })),
      maxGasCostWei: toBig(body.maxGasCostWei ?? "0"),
      ...(body.delegate ? { delegate: String(body.delegate) } : {}),
    };
  }
  throw new Error("chain must be 'solana' or 'evm'");
}

export function createSponsorHandler(relayer: GaslessRelayer, options: SponsorHandlerOptions = {}) {
  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname.endsWith("/reserve")) {
      return json({
        dryRun: relayer.dryRun,
        treasurySolanaAddress: relayer.treasurySolanaAddress,
        reserve: relayer.reserve.snapshot(),
      });
    }
    if (request.method !== "POST") return json({ error: "method not allowed" }, 405);

    let req: SponsorRequest;
    try {
      req = parseSponsorRequest((await request.json()) as Json);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "bad request" }, 400);
    }
    if (options.userId) req = { ...req, userId: options.userId };

    if (url.pathname.endsWith("/quote")) return json(relayer.quote(req));
    const result = await relayer.sponsor(req);
    return json(result, result.status === "denied" ? 403 : 200);
  };
}
