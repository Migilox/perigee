import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/lib/gasless/config.ts";
import { createRelayer } from "../src/lib/gasless/index.ts";
import { InMemoryUsageStore } from "../src/lib/gasless/policy/usage-store.ts";
import { OperationsReserve, MICRO } from "../src/lib/gasless/reserve/operations-reserve.ts";

const SOL_PROGRAM = "Per1geeProgram111111111111111111111111111111";
const FEE_PAYER = "FeePayer11111111111111111111111111111111111";
const TARGET = "0x1111111111111111111111111111111111111111";
const DELEGATE = "0x2222222222222222222222222222222222222222";

function setup(env = {}, reserveBalance) {
  const config = loadConfig({
    SOLANA_FEE_PAYER_PUBKEY: FEE_PAYER,
    SOLANA_ALLOWED_PROGRAMS: SOL_PROGRAM,
    EVM_ALLOWED_TARGETS: TARGET,
    EVM_ALLOWED_SELECTORS: "0xa9059cbb",
    EVM_ALLOWED_7702_DELEGATES: DELEGATE,
    ...env,
  });
  const reserve = new OperationsReserve({
    balanceMicro: reserveBalance ?? config.reserve.operationsMicro,
    floorMicro: config.reserve.floorMicro,
  });
  const usage = new InMemoryUsageStore();
  let t = Date.UTC(2026, 11, 27, 12, 0, 0);
  const relayer = createRelayer({ config, reserve, usage, now: () => t });
  return { config, reserve, usage, relayer, advance: (ms) => (t += ms) };
}

const sol = (over = {}) => ({
  chain: "solana",
  mode: "solana-fee-payer",
  userId: "u1",
  userWallet: "UserWallet111",
  serializedTxBase64: "AQ==",
  instructions: [{ programId: SOL_PROGRAM }],
  signers: ["UserWallet111"],
  feePayer: FEE_PAYER,
  estimatedFeeLamports: 5_000n,
  ...over,
});

const evm = (over = {}) => ({
  chain: "evm",
  mode: "evm-erc4337",
  userId: "u2",
  sender: "0xabc",
  chainId: 1,
  calls: [{ target: TARGET, selector: "0xa9059cbb" }],
  maxGasCostWei: 1_000_000_000_000_000n,
  ...over,
});

test("defaults are safe: dry-run on, live broadcast off, empty allowlists", () => {
  const c = loadConfig({});
  assert.equal(c.dryRun, true);
  assert.equal(c.allowLiveBroadcast, false);
  assert.equal(c.treasurySolanaAddress, "Aip4cMU5ZvSXf6t89bfp6WVH1aoPsM3ffYfoGuc4Bghg");
  assert.notEqual(c.solana.feePayerPubkey, c.treasurySolanaAddress);
  assert.deepEqual(c.solana.allowedPrograms, []);
  assert.deepEqual(c.evm.allowedTargets, []);
  assert.deepEqual(c.evm.allowedSelectors, []);
  assert.deepEqual(c.evm.allowedDelegates, []);
});

test("treasury address must be a base58 32-byte key and cannot be the fee payer", () => {
  assert.throws(() => loadConfig({ TREASURY_SOLANA_ADDRESS: "not-a-solana-key" }), /TREASURY_SOLANA_ADDRESS/);
  assert.throws(() => loadConfig({ TREASURY_SOLANA_ADDRESS: "Aip4cMU5ZvSXf6t89bfp6WVH1aoPsM3ffYfoGuc4Bg" }), /TREASURY_SOLANA_ADDRESS/);
  assert.throws(
    () =>
      loadConfig({
        TREASURY_SOLANA_ADDRESS: "Aip4cMU5ZvSXf6t89bfp6WVH1aoPsM3ffYfoGuc4Bghg",
        SOLANA_FEE_PAYER_PUBKEY: "Aip4cMU5ZvSXf6t89bfp6WVH1aoPsM3ffYfoGuc4Bghg",
      }),
    /must not equal TREASURY_SOLANA_ADDRESS/,
  );
});

test("empty allowlist denies everything", () => {
  const { relayer } = setup({ SOLANA_ALLOWED_PROGRAMS: "", EVM_ALLOWED_TARGETS: "" });
  assert.ok(relayer.quote(sol()).reasons.includes("target-not-allowlisted"));
  assert.ok(relayer.quote(evm()).reasons.includes("target-not-allowlisted"));
});

test("allowed Solana request is simulated in dry-run and charged to the reserve", async () => {
  const { relayer, reserve, usage } = setup();
  const before = reserve.balanceMicro;
  const r = await relayer.sponsor(sol());
  assert.equal(r.status, "simulated");
  assert.equal(r.dryRun, true);
  assert.equal(r.decision.reserveChargeMicro, 500_000n);
  assert.equal(reserve.balanceMicro, before - 500_000n);
  assert.equal(usage.size, 1);
  assert.equal(r.plan.kind, "solana-fee-payer");
});

test("quote does not record usage or charge the reserve", () => {
  const { relayer, reserve, usage } = setup();
  const before = reserve.balanceMicro;
  assert.equal(relayer.quote(sol()).allowed, true);
  assert.equal(usage.size, 0);
  assert.equal(reserve.balanceMicro, before);
});

test("Solana: missing user signature, fee payer as user, and foreign fee payer are denied", () => {
  const { relayer } = setup();
  assert.ok(relayer.quote(sol({ signers: [] })).reasons.includes("user-signature-missing"));
  assert.ok(relayer.quote(sol({ userWallet: FEE_PAYER, signers: [FEE_PAYER] })).reasons.includes("fee-payer-is-user"));
  assert.ok(relayer.quote(sol({ feePayer: "SomeoneElse111" })).reasons.includes("fee-payer-mismatch"));
});

test("Solana inspector overrides client-declared instructions", () => {
  const config = loadConfig({ SOLANA_FEE_PAYER_PUBKEY: FEE_PAYER, SOLANA_ALLOWED_PROGRAMS: SOL_PROGRAM });
  const reserve = new OperationsReserve({
    balanceMicro: config.reserve.operationsMicro,
    floorMicro: config.reserve.floorMicro,
  });
  const relayer = createRelayer({
    config,
    reserve,
    solanaInspector: () => ({
      feePayer: FEE_PAYER,
      signers: ["UserWallet111"],
      programIds: ["EvilProgram111"],
      estimatedFeeLamports: 5_000n,
    }),
  });
  const q = relayer.quote(sol());
  assert.equal(q.allowed, false);
  assert.ok(q.reasons.includes("target-not-allowlisted"));
});

test("per-tx cap and daily budget cap", async () => {
  const { relayer } = setup({ SOLANA_MAX_FEE_LAMPORTS_PER_TX: "10000", SOLANA_DAILY_FEE_LAMPORTS_CAP: "12000" });
  assert.ok(relayer.quote(sol({ estimatedFeeLamports: 10_001n })).reasons.includes("per-tx-cap-exceeded"));
  assert.equal((await relayer.sponsor(sol({ estimatedFeeLamports: 9_000n }))).status, "simulated");
  const second = await relayer.sponsor(sol({ userId: "u9", estimatedFeeLamports: 9_000n }));
  assert.equal(second.status, "denied");
  assert.ok(second.decision.reasons.includes("daily-budget-exceeded"));
});

test("per-user hourly and daily rate limits", async () => {
  const { relayer, advance } = setup({ POLICY_PER_USER_HOURLY_LIMIT: "2", POLICY_PER_USER_DAILY_LIMIT: "3" });
  assert.equal((await relayer.sponsor(sol())).status, "simulated");
  assert.equal((await relayer.sponsor(sol())).status, "simulated");
  const third = await relayer.sponsor(sol());
  assert.ok(third.decision.reasons.includes("user-rate-limit-hourly"));
  advance(2 * 60 * 60 * 1000);
  assert.equal((await relayer.sponsor(sol())).status, "simulated");
  advance(2 * 60 * 60 * 1000);
  const fifth = await relayer.sponsor(sol());
  assert.ok(fifth.decision.reasons.includes("user-rate-limit-daily"));
  assert.ok(!fifth.decision.reasons.includes("user-rate-limit-hourly"));
});

test("reserve floor stops sponsorship", async () => {
  const floor = 20_000_000n * MICRO;
  const { relayer } = setup({}, floor + 100_000n);
  const r = await relayer.sponsor(sol());
  assert.equal(r.status, "denied");
  assert.ok(r.decision.reasons.includes("reserve-floor"));
});

test("EVM 4337 allowed call simulated; selector, chain id, and value transfer denied", async () => {
  const { relayer } = setup();
  const ok = await relayer.sponsor(evm());
  assert.equal(ok.status, "simulated");
  assert.equal(ok.plan.kind, "evm-erc4337");
  assert.ok(relayer.quote(evm({ calls: [{ target: TARGET, selector: "0xdeadbeef" }] })).reasons.includes("method-not-allowlisted"));
  assert.ok(relayer.quote(evm({ chainId: 8453 })).reasons.includes("wrong-chain-id"));
  assert.ok(
    relayer.quote(evm({ calls: [{ target: TARGET, selector: "0xa9059cbb", valueWei: 1n }] })).reasons.includes("native-value-transfer"),
  );
});

test("EVM EIP-7702 requires an allowlisted delegate", async () => {
  const { relayer } = setup();
  const ok = await relayer.sponsor(evm({ mode: "evm-eip7702", delegate: DELEGATE }));
  assert.equal(ok.status, "simulated");
  assert.equal(ok.plan.txType, "0x04");
  assert.ok(relayer.quote(evm({ mode: "evm-eip7702" })).reasons.includes("delegate-not-allowlisted"));
  assert.ok(relayer.quote(evm({ mode: "evm-eip7702", delegate: "0xdead" })).reasons.includes("delegate-not-allowlisted"));
});

test("disabled chain is denied", () => {
  const { relayer } = setup({ ENABLED_CHAINS: "solana" });
  assert.ok(relayer.quote(evm()).reasons.includes("chain-disabled"));
});

test("empty identity fields and unset fee payer are denied", () => {
  const { relayer } = setup();
  assert.ok(relayer.quote(sol({ userId: "" })).reasons.includes("invalid-request"));
  assert.ok(relayer.quote(sol({ userWallet: "", signers: [""] })).reasons.includes("user-signature-missing"));
  const unset = setup({ SOLANA_FEE_PAYER_PUBKEY: "" });
  assert.ok(unset.relayer.quote(sol()).reasons.includes("invalid-request"));
  assert.ok(relayer.quote(evm({ sender: "" })).reasons.includes("invalid-request"));
});

test("live mode without broadcaster is blocked and stays simulated", async () => {
  const { relayer } = setup({ DRY_RUN: "false", ALLOW_LIVE_BROADCAST: "true" });
  const r = await relayer.sponsor(sol());
  assert.equal(r.status, "blocked");
  assert.equal(r.dryRun, true);
});

test("live broadcast is refused on mainnet even with a broadcaster", async () => {
  let submitted = 0;
  const config = loadConfig({
    SOLANA_FEE_PAYER_PUBKEY: FEE_PAYER,
    SOLANA_ALLOWED_PROGRAMS: SOL_PROGRAM,
    DRY_RUN: "false",
    ALLOW_LIVE_BROADCAST: "true",
    SOLANA_CLUSTER: "mainnet-beta",
    SOLANA_RPC_URL: "https://api.mainnet-beta.solana.com",
  });
  const reserve = new OperationsReserve({
    balanceMicro: config.reserve.operationsMicro,
    floorMicro: config.reserve.floorMicro,
  });
  const relayer = createRelayer({
    config,
    reserve,
    broadcaster: {
      async submit() {
        submitted += 1;
        return { txRef: "should-not-submit", actualFeeNative: 5000n };
      },
    },
  });
  const r = await relayer.sponsor(sol());
  assert.equal(config.solana.cluster, "mainnet-beta");
  assert.equal(r.status, "blocked");
  assert.equal(r.dryRun, true);
  assert.equal(submitted, 0);
  assert.ok(r.decision.notes.some((n) => /devnet/.test(n)));
});

test("default cluster is unset so live broadcast stays refused", () => {
  const c = loadConfig({});
  assert.equal(c.solana.cluster, "");
  assert.equal(c.dryRun, true);
});
