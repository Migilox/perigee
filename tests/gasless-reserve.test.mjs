import test from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_OPERATIONS_RESERVE,
  LP_FEE_SPLIT,
  MICRO as ENGINE_MICRO,
  SINK_SPLIT,
  splitMicro as engineSplitMicro,
  toMicro,
} from "../src/lib/economy/engine.ts";
import {
  INITIAL_OPERATIONS_RESERVE_MICRO,
  MICRO,
  OperationsReserve,
  nativeFeeToMicroPrg,
  splitMicro,
} from "../src/lib/gasless/reserve/operations-reserve.ts";
import { loadConfig } from "../src/lib/gasless/config.ts";

test("reserve accounting uses the same micro-PRG unit and 25M Operations Reserve as the economy engine", () => {
  assert.equal(MICRO, BigInt(ENGINE_MICRO));
  assert.equal(INITIAL_OPERATIONS_RESERVE_MICRO, BigInt(toMicro(INITIAL_OPERATIONS_RESERVE)));
  const c = loadConfig({});
  assert.equal(c.reserve.operationsMicro, INITIAL_OPERATIONS_RESERVE_MICRO);
  const reserve = new OperationsReserve({
    balanceMicro: c.reserve.operationsMicro,
    floorMicro: c.reserve.floorMicro,
  });
  assert.equal(reserve.balanceMicro, 25_000_000n * MICRO);
  assert.equal(reserve.snapshot().healthy, true);
});

test("sink split matches the economy engine 75 / 20 / 5 rounding", () => {
  for (const amount of [1, 7, 40, 400, 1_000_003, 123_456_789]) {
    const engine = engineSplitMicro(amount);
    const gasless = splitMicro(BigInt(amount));
    assert.equal(gasless.rewards, BigInt(engine.rewards), String(amount));
    assert.equal(gasless.operations, BigInt(engine.operations), String(amount));
    assert.equal(gasless.burned, BigInt(engine.burned), String(amount));
    assert.equal(gasless.rewards + gasless.operations + gasless.burned, BigInt(amount));
  }
  assert.equal(SINK_SPLIT.operations, 0.2);
  assert.equal(LP_FEE_SPLIT.operations, 0.25);
});

test("sink settlement credits the 20% Operations share and LP fees credit 25%", () => {
  const r = new OperationsReserve({ balanceMicro: 0n, floorMicro: 0n });
  assert.equal(r.recordSinkSettlement(40n * MICRO), 8n * MICRO);
  assert.equal(r.recordLpFees(10n * MICRO), 2_500_000n);
  assert.equal(r.balanceMicro, 10_500_000n);
  assert.equal(r.snapshot().replenishedMicro, 10_500_000n);
});

test("sponsorship charges the reserve and refuses to breach the floor", () => {
  const r = new OperationsReserve({ balanceMicro: 1_000_000n, floorMicro: 600_000n });
  r.chargeSponsorship(400_000n, "fee-1", 1);
  assert.equal(r.balanceMicro, 600_000n);
  assert.equal(r.canSponsor(1n), false);
  assert.throws(() => r.chargeSponsorship(1n, "fee-2", 2), /floor/);
  assert.equal(r.snapshot().sponsoredMicro, 400_000n);
});

test("native fee conversion rounds up and treats placeholder ratios as configurable", () => {
  const lamport = { microPrg: 100n, perNativeUnits: 1n };
  assert.equal(nativeFeeToMicroPrg(5_000n, lamport), 500_000n);
  const wei = { microPrg: 1n, perNativeUnits: 2_000_000_000n };
  assert.equal(nativeFeeToMicroPrg(2_000_000_000n, wei), 1n);
  assert.equal(nativeFeeToMicroPrg(1n, wei), 1n);
  const custom = loadConfig({
    RESERVE_MICRO_PRG_PER_LAMPORT_NUM: "250",
    RESERVE_LAMPORTS_PER_PRICE_UNIT: "1",
  });
  assert.equal(custom.reserve.lamportPrice.microPrg, 250n);
});
