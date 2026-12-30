import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/lib/gasless/config.ts";
import { createRelayer } from "../src/lib/gasless/index.ts";
import { createSponsorHandler } from "../src/lib/gasless/api/handler.ts";
import { packPaymasterData, maxUserOpCostWei } from "../src/lib/gasless/evm/erc4337-paymaster.ts";
import { onRequestPost as sponsorPost, onRequestGet as sponsorGet } from "../functions/api/sponsor/index.js";
import { onRequestPost as quotePost } from "../functions/api/sponsor/quote.js";
import { onRequestGet as reserveGet } from "../functions/api/sponsor/reserve.js";
import { resetSponsorRuntime } from "../functions/api/sponsor/_lib.js";
import { sessionCookie } from "../functions/api/auth/_lib.js";

const ORIGIN = "https://perigee.test";
const SOL_PROGRAM = "Per1geeProgram111111111111111111111111111111";

const FEE_PAYER = "FeePayer11111111111111111111111111111111111";

function handler() {
  const config = loadConfig({
    SOLANA_ALLOWED_PROGRAMS: SOL_PROGRAM,
    SOLANA_FEE_PAYER_PUBKEY: FEE_PAYER,
  });
  return createSponsorHandler(createRelayer({ config }));
}

const body = (over = {}) => ({
  chain: "solana",
  userId: "api-user",
  userWallet: "UserWallet111",
  serializedTxBase64: "AQ==",
  instructions: [{ programId: SOL_PROGRAM }],
  signers: ["UserWallet111"],
  feePayer: FEE_PAYER,
  estimatedFeeLamports: "5000",
  ...over,
});

test("POST /api/sponsor simulates in dry-run", async () => {
  const res = await handler()(new Request(`${ORIGIN}/api/sponsor`, { method: "POST", body: JSON.stringify(body()) }));
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.status, "simulated");
  assert.equal(j.dryRun, true);
});

test("POST /api/sponsor/quote returns a denial without spending", async () => {
  const res = await handler()(
    new Request(`${ORIGIN}/api/sponsor/quote`, {
      method: "POST",
      body: JSON.stringify(body({ instructions: [{ programId: "Other" }] })),
    }),
  );
  const j = await res.json();
  assert.equal(j.allowed, false);
  assert.ok(j.reasons.includes("target-not-allowlisted"));
});

test("bad body -> 400, GET reserve snapshot works", async () => {
  const h = handler();
  const bad = await h(new Request(`${ORIGIN}/api/sponsor`, { method: "POST", body: JSON.stringify({ chain: "btc" }) }));
  assert.equal(bad.status, 400);
  const snap = await h(new Request(`${ORIGIN}/api/sponsor/reserve`));
  const j = await snap.json();
  assert.equal(j.dryRun, true);
  assert.equal(j.reserve.healthy, true);
  assert.equal(j.reserve.balanceMicro, "25000000000000");
  assert.equal(j.treasurySolanaAddress, "Aip4cMU5ZvSXf6t89bfp6WVH1aoPsM3ffYfoGuc4Bghg");
});

test("paymasterAndData packing and max cost", () => {
  const packed = packPaymasterData({
    paymaster: "0x3333333333333333333333333333333333333333",
    verificationGasLimit: 100_000n,
    postOpGasLimit: 50_000n,
    validUntil: 1,
    validAfter: 0,
  });
  assert.equal(packed.length, 2 + (20 + 16 + 16 + 6 + 6) * 2);
  assert.equal(
    maxUserOpCostWei({
      sender: "0x",
      nonce: 0n,
      callData: "0x",
      callGasLimit: 100n,
      verificationGasLimit: 50n,
      preVerificationGas: 10n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 1n,
    }),
    320n,
  );
});

test("Pages Functions: default env denies sponsorship and keeps dry-run", async () => {
  resetSponsorRuntime();
  const env = {};
  const denied = await sponsorPost({
    request: new Request(`${ORIGIN}/api/sponsor`, { method: "POST", body: JSON.stringify(body()) }),
    env,
  });
  assert.equal(denied.status, 403);
  const deniedBody = await denied.json();
  assert.equal(deniedBody.status, "denied");
  assert.equal(deniedBody.dryRun, true);
  assert.ok(deniedBody.decision.reasons.includes("target-not-allowlisted"));

  const quote = await quotePost({
    request: new Request(`${ORIGIN}/api/sponsor/quote`, {
      method: "POST",
      body: JSON.stringify(body()),
    }),
    env,
  });
  assert.equal(quote.status, 200);
  const quoteBody = await quote.json();
  assert.equal(quoteBody.allowed, false);
  assert.ok(quoteBody.reasons.includes("target-not-allowlisted"));

  const snap = await reserveGet({ request: new Request(`${ORIGIN}/api/sponsor/reserve`), env });
  assert.equal(snap.status, 200);
  const snapBody = await snap.json();
  assert.equal(snapBody.dryRun, true);
  assert.equal(snapBody.reserve.healthy, true);
  assert.equal(snapBody.treasurySolanaAddress, "Aip4cMU5ZvSXf6t89bfp6WVH1aoPsM3ffYfoGuc4Bghg");

  const method = await sponsorGet({ request: new Request(`${ORIGIN}/api/sponsor`), env });
  assert.equal(method.status, 405);

  const badMode = await handler()(
    new Request(`${ORIGIN}/api/sponsor`, {
      method: "POST",
      body: JSON.stringify({ chain: "evm", mode: "evm-unknown", userId: "u", sender: "0xabc", chainId: 1, calls: [], maxGasCostWei: "1" }),
    }),
  );
  assert.equal(badMode.status, 400);
});

test("Pages Functions: configured allowlist simulates in dry-run with no network", async () => {
  resetSponsorRuntime();
  const env = {
    SOLANA_ALLOWED_PROGRAMS: SOL_PROGRAM,
    SOLANA_FEE_PAYER_PUBKEY: FEE_PAYER,
    DRY_RUN: "true",
  };
  const res = await sponsorPost({
    request: new Request(`${ORIGIN}/api/sponsor`, { method: "POST", body: JSON.stringify(body()) }),
    env,
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.status, "simulated");
  assert.equal(j.dryRun, true);
  assert.equal(j.decision.reserveChargeMicro, "500000");
});

test("Pages Functions: session secret requires auth and binds userId from the session", async () => {
  resetSponsorRuntime();
  const env = {
    SOLANA_ALLOWED_PROGRAMS: SOL_PROGRAM,
    SOLANA_FEE_PAYER_PUBKEY: FEE_PAYER,
    PERIGEE_SESSION_SECRET: "session-secret",
  };
  const unauth = await sponsorPost({
    request: new Request(`${ORIGIN}/api/sponsor`, { method: "POST", body: JSON.stringify(body()) }),
    env,
  });
  assert.equal(unauth.status, 401);
  const unauthQuote = await quotePost({
    request: new Request(`${ORIGIN}/api/sponsor/quote`, { method: "POST", body: JSON.stringify(body()) }),
    env,
  });
  assert.equal(unauthQuote.status, 401);
  const unauthReserve = await reserveGet({ request: new Request(`${ORIGIN}/api/sponsor/reserve`), env });
  assert.equal(unauthReserve.status, 401);

  const cookie = await sessionCookie({ provider: "x", id: "42", username: "orbit" }, env.PERIGEE_SESSION_SECRET);
  const authed = await sponsorPost({
    request: new Request(`${ORIGIN}/api/sponsor`, {
      method: "POST",
      headers: { cookie: cookie.split(";")[0] },
      body: JSON.stringify(body({ userId: "forged-user" })),
    }),
    env,
  });
  assert.equal(authed.status, 200);
  const j = await authed.json();
  assert.equal(j.status, "simulated");
  assert.equal(j.request.userId, "x:42");
});
