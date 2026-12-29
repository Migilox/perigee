/**
 * Solana DEVNET gasless fee-payer demo.
 *
 * Generates throwaway keypairs under .devnet/ (gitignored), funds only the
 * fee-payer from the devnet faucet, and submits a sponsored Memo transaction.
 * Never talks to mainnet. Never uses TREASURY_SOLANA_ADDRESS as a fee payer.
 *
 * Run: npm run demo:devnet
 */
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/lib/gasless/config.ts";
import { createRelayer } from "../src/lib/gasless/index.ts";
import { DEFAULT_TREASURY_SOLANA_ADDRESS } from "../src/lib/gasless/config.ts";
import { DEVNET_GENESIS_HASH, DEVNET_RPC_URL, MEMO_PROGRAM_ID } from "../src/lib/gasless/solana/cluster.ts";
import { DevnetSolanaBroadcaster } from "../src/lib/gasless/solana/devnet-broadcaster.ts";
import { generateSolanaKeypair, keypairFromSecretKey, parseSecretKey, secretKeyJson } from "../src/lib/gasless/solana/keys.ts";
import {
  compileLegacyMessage,
  inspectSerializedTransaction,
  serializeLegacyTransaction,
  signLegacyTransaction,
  toBase64,
} from "../src/lib/gasless/solana/legacy-tx.ts";
import {
  confirmSignature,
  createRpcClient,
  getBalanceLamports,
  getGenesisHash,
  getLatestBlockhash,
  requestAirdrop,
  type RpcClient,
} from "../src/lib/gasless/solana/rpc.ts";
import type { SolanaSponsorRequest } from "../src/lib/gasless/types.ts";

const KEY_DIR = path.resolve(".devnet");
const FEE_PAYER_PATH = path.join(KEY_DIR, "fee-payer.json");
const PLAYER_PATH = path.join(KEY_DIR, "player.json");
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const AIRDROP_LAMPORTS = 1_000_000_000;
const RPC_CANDIDATES = [
  process.env.SOLANA_RPC_URL,
  DEVNET_RPC_URL,
  "https://devnet.helius-rpc.com",
  "https://rpc.ankr.com/solana_devnet",
].filter((v): v is string => Boolean(v && v.trim()));

function loadOrCreateKey(file: string) {
  fs.mkdirSync(KEY_DIR, { recursive: true });
  if (fs.existsSync(file)) return keypairFromSecretKey(parseSecretKey(fs.readFileSync(file, "utf8")));
  return null;
}

async function loadOrCreateKeyAsync(file: string) {
  const existing = loadOrCreateKey(file);
  if (existing) return existing;
  const created = await generateSolanaKeypair();
  fs.writeFileSync(file, secretKeyJson(created.secretKey), { mode: 0o600 });
  return created;
}

async function pickDevnetRpc(): Promise<{ rpc: RpcClient; url: string }> {
  const errors: string[] = [];
  for (const url of RPC_CANDIDATES) {
    try {
      const rpc = createRpcClient(url);
      const genesis = await getGenesisHash(rpc);
      if (genesis !== DEVNET_GENESIS_HASH) {
        errors.push(`${url} genesis ${genesis} is not devnet`);
        continue;
      }
      return { rpc, url };
    } catch (err) {
      errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`no reachable Solana devnet RPC:\n- ${errors.join("\n- ")}`);
}

async function dripFromAgentFaucet(pubkey: string): Promise<string> {
  const res = await fetch("https://0tx.io/drip/v1/sol", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ devnet_address: pubkey }),
  });
  const body = (await res.json()) as { error?: string; message?: string; devnet_tx?: string; network?: string };
  if (!res.ok || body.network !== "devnet" || !body.devnet_tx) {
    throw new Error(body.message || body.error || `agent faucet HTTP ${res.status}`);
  }
  return body.devnet_tx;
}

async function fundFeePayer(rpc: RpcClient, pubkey: string): Promise<void> {
  const before = await getBalanceLamports(rpc, pubkey);
  if (before >= 20_000_000n) {
    console.log(`Fee-payer already funded: ${before} lamports`);
    return;
  }
  let lastError = "";
  try {
    console.log("Requesting RPC airdrop...");
    const sig = await requestAirdrop(rpc, pubkey, AIRDROP_LAMPORTS);
    await confirmSignature(rpc, sig);
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.log(`RPC airdrop unavailable: ${lastError}`);
  }
  if ((await getBalanceLamports(rpc, pubkey)) > 0n) return;

  try {
    console.log("Requesting agent faucet drip...");
    const sig = await dripFromAgentFaucet(pubkey);
    await confirmSignature(rpc, sig);
    console.log(`Agent faucet confirmed: ${sig}`);
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.log(`Agent faucet unavailable: ${lastError}`);
  }
  const after = await getBalanceLamports(rpc, pubkey);
  if (after > 0n) return;
  throw new Error(
    `devnet faucet blocked funding the fee-payer: ${lastError || "balance still 0"}. ` +
      "Public requestAirdrop is closed (HTTP 410). Retry later, use a proof-of-work faucet, or fund the fee-payer manually on devnet.",
  );
}

async function buildPlayerTx(opts: {
  rpc: RpcClient;
  feePayer: string;
  player: Awaited<ReturnType<typeof loadOrCreateKeyAsync>>;
  programId: string;
  memo?: string;
}) {
  const recentBlockhash = await getLatestBlockhash(opts.rpc);
  const data = new TextEncoder().encode(opts.memo ?? "");
  const compiled = compileLegacyMessage({
    feePayer: opts.feePayer,
    recentBlockhash,
    instructions: [
      {
        programId: opts.programId,
        keys: [{ pubkey: opts.player.publicKey, isSigner: true, isWritable: false }],
        data,
      },
    ],
  });
  const serialized = await signLegacyTransaction(compiled, [opts.player], compiled.signers.map(() => null), {
    requireAll: false,
  });
  return { compiled, serialized };
}

function explorer(sig: string): string {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}

async function main() {
  const { rpc, url } = await pickDevnetRpc();
  const feePayer = await loadOrCreateKeyAsync(FEE_PAYER_PATH);
  const player = await loadOrCreateKeyAsync(PLAYER_PATH);
  if (feePayer.publicKey === DEFAULT_TREASURY_SOLANA_ADDRESS || player.publicKey === DEFAULT_TREASURY_SOLANA_ADDRESS) {
    throw new Error("throwaway demo keys must not equal the mainnet treasury address");
  }

  console.log(`RPC: ${url}`);
  console.log(`Fee-payer: ${feePayer.publicKey}`);
  console.log(`Player:    ${player.publicKey}`);
  console.log(`Treasury (not used): ${DEFAULT_TREASURY_SOLANA_ADDRESS}`);

  await fundFeePayer(rpc, feePayer.publicKey);

  const playerBefore = await getBalanceLamports(rpc, player.publicKey);
  const feePayerBefore = await getBalanceLamports(rpc, feePayer.publicKey);
  console.log(`Player SOL before: ${playerBefore} lamports`);
  console.log(`Fee-payer before:  ${feePayerBefore} lamports`);
  if (playerBefore !== 0n) {
    throw new Error(`player wallet must hold 0 SOL to prove gasless, found ${playerBefore}`);
  }

  const config = loadConfig({
    DRY_RUN: "false",
    ALLOW_LIVE_BROADCAST: "true",
    SOLANA_CLUSTER: "devnet",
    SOLANA_RPC_URL: url,
    SOLANA_FEE_PAYER_PUBKEY: feePayer.publicKey,
    SOLANA_ALLOWED_PROGRAMS: MEMO_PROGRAM_ID,
    ENABLED_CHAINS: "solana",
  });
  const relayer = createRelayer({
    config,
    solanaInspector: inspectSerializedTransaction,
    broadcaster: new DevnetSolanaBroadcaster({
      config,
      feePayerSecret: secretKeyJson(feePayer.secretKey),
      rpc,
    }),
  });

  const allowed = await buildPlayerTx({
    rpc,
    feePayer: feePayer.publicKey,
    player,
    programId: MEMO_PROGRAM_ID,
    memo: "Perigee gasless devnet test",
  });
  const allowedReq: SolanaSponsorRequest = {
    chain: "solana",
    mode: "solana-fee-payer",
    userId: player.publicKey,
    userWallet: player.publicKey,
    serializedTxBase64: toBase64(allowed.serialized),
    instructions: [{ programId: MEMO_PROGRAM_ID, name: "memo" }],
    signers: allowed.compiled.signers,
    feePayer: feePayer.publicKey,
    estimatedFeeLamports: 10_000n,
  };

  const quote = relayer.quote(allowedReq);
  console.log(`Quote allowed=${quote.allowed} reasons=${quote.reasons.join(",") || "none"}`);
  const submitted = await relayer.sponsor(allowedReq);
  if (submitted.status !== "submitted" || !submitted.txRef) {
    throw new Error(`expected submitted, got ${submitted.status} ${submitted.decision.reasons.join(",")}`);
  }
  console.log(`Sponsored memo submitted: ${submitted.txRef}`);
  console.log(`Explorer: ${explorer(submitted.txRef)}`);

  const deniedTx = await buildPlayerTx({
    rpc,
    feePayer: feePayer.publicKey,
    player,
    programId: SYSTEM_PROGRAM,
    memo: "",
  });
  const deniedReq: SolanaSponsorRequest = {
    ...allowedReq,
    serializedTxBase64: toBase64(deniedTx.serialized),
    instructions: [{ programId: SYSTEM_PROGRAM, name: "system" }],
    signers: deniedTx.compiled.signers,
  };
  const denied = await relayer.sponsor(deniedReq);
  console.log(`Denied case status=${denied.status} reasons=${denied.decision.reasons.join(",")}`);
  if (denied.status !== "denied" || !denied.decision.reasons.includes("target-not-allowlisted")) {
    throw new Error("expected non-allowlisted program to be denied");
  }

  const playerAfter = await getBalanceLamports(rpc, player.publicKey);
  const feePayerAfter = await getBalanceLamports(rpc, feePayer.publicKey);
  console.log(`Player SOL after:  ${playerAfter} lamports`);
  console.log(`Fee-payer after:   ${feePayerAfter} lamports`);
  console.log("Operations Reserve ledger:");
  for (const entry of relayer.reserve.ledger) {
    console.log(`  ${entry.kind} ${entry.deltaMicro} -> ${entry.balanceAfterMicro} (${entry.ref ?? entry.label})`);
  }
  if (playerAfter !== 0n) throw new Error("player balance changed; sponsorship was not gasless");
  console.log("Devnet gasless demo complete. No mainnet transactions were sent.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
