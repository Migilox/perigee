import test from "node:test";
import assert from "node:assert/strict";
import {
  MICRO,
  PRG_TOTAL_SUPPLY,
  STARTING_ORBITS,
  claimPrgReward,
  completeMission,
  computeDailyCap,
  createInitialState,
  fromMicro,
  getBalances,
  isConserved,
  loadEconomy,
  resetEconomy,
  simulateDay,
  simulateDays,
  spendOrbits,
  spendPrg,
  splitMicro,
  toMicro,
  totalSupplyMicro,
} from "../src/lib/economy/engine.ts";

const SUPPLY = toMicro(PRG_TOTAL_SUPPLY);

function assertConserved(state, label) {
  assert.equal(totalSupplyMicro(state), SUPPLY, label);
  assert.ok(isConserved(state), label);
}

test("initial allocation is the fixed 100M $PRG supply and 1,200 Orbits", () => {
  const s = createInitialState();
  const b = getBalances(s);
  assert.equal(s.playerOrbits, STARTING_ORBITS);
  assert.equal(b.rewardsVault, 40_000_000);
  assert.equal(b.operationsReserve, 25_000_000);
  assert.equal(b.liquidityPool, 20_000_000);
  assert.equal(b.team, 15_000_000);
  assert.equal(b.burned, 0);
  assert.equal(b.playerPrg, 0);
  assertConserved(s, "initial");
});

test("sink split routes 75% / 20% / 5% and parts sum to the spend", () => {
  for (const amount of [1, 7, 400, 650, 250, 123_456_789]) {
    const s = splitMicro(amount);
    assert.equal(s.rewards + s.operations + s.burned, amount);
    assert.equal(s.operations, Math.floor(amount * 0.2));
    assert.equal(s.burned, Math.floor(amount * 0.05));
    assert.ok(Math.abs(s.rewards / amount - 0.75) < 0.01 || amount < 100);
  }
});

test("spendOrbits recycles the settled $PRG 75 / 20 / 5 and conserves supply", () => {
  let s = createInitialState();
  const before = { ...s };
  const r = spendOrbits(s, "mandala-skin");
  assert.equal(r.ok, true);
  s = r.state;
  assert.equal(s.playerOrbits, STARTING_ORBITS - 400);
  const settled = Math.round(400 * s.orbitSettlementRate * MICRO);
  const expected = splitMicro(settled);
  assert.equal(s.rewardsVaultMicro - before.rewardsVaultMicro, expected.rewards);
  assert.equal(s.operationsReserveMicro - before.operationsReserveMicro, expected.operations - settled);
  assert.equal(s.burnedMicro - before.burnedMicro, expected.burned);
  assert.ok(Math.abs(r.split.rewards / fromMicro(settled) - 0.75) < 1e-6);
  assert.ok(Math.abs(r.split.operations / fromMicro(settled) - 0.2) < 1e-6);
  assert.ok(Math.abs(r.split.burned / fromMicro(settled) - 0.05) < 1e-6);
  assertConserved(s, "after orbit sink");

  const up = spendOrbits(s, "orbital-upgrade");
  assert.equal(up.ok, true);
  assert.equal(up.state.playerOrbits, STARTING_ORBITS - 400 - 650);
  const tour = spendOrbits(up.state, "tournament-entry");
  assert.equal(tour.ok, false, "not enough Orbits left for tournament");
  assertConserved(tour.state, "failed spend unchanged");
});

test("marketplace fee charges 5% of the trade", () => {
  const s = createInitialState();
  const r = spendOrbits(s, "marketplace-fee", 1000);
  assert.equal(r.ok, true);
  assert.equal(r.state.playerOrbits, STARTING_ORBITS - 50);
  assertConserved(r.state, "marketplace");
});

test("spendPrg recycles player $PRG 75 / 20 / 5", () => {
  let s = completeMission(createInitialState(), 10_000).state;
  s = claimPrgReward(s).state;
  assert.ok(s.playerPrgMicro > 0);
  const spend = Math.floor(s.playerPrgMicro / 2);
  const before = { ...s };
  const r = spendPrg(s, fromMicro(spend));
  assert.equal(r.ok, true);
  const expected = splitMicro(spend);
  assert.equal(r.state.playerPrgMicro, before.playerPrgMicro - spend);
  assert.equal(r.state.rewardsVaultMicro - before.rewardsVaultMicro, expected.rewards);
  assert.equal(r.state.operationsReserveMicro - before.operationsReserveMicro, expected.operations);
  assert.equal(r.state.burnedMicro - before.burnedMicro, expected.burned);
  assertConserved(r.state, "prg sink");
});

test("missions award Orbits without minting $PRG", () => {
  const s = completeMission(createInitialState()).state;
  assert.equal(s.playerOrbits, STARTING_ORBITS + 180);
  assertConserved(s, "mission");
});

test("governor caps claims at 0.5% of the live vault", () => {
  let s = createInitialState();
  assert.equal(computeDailyCap(s), 200_000);
  s = completeMission(s, 100_000_000).state;
  const before = s.rewardsVaultMicro;
  const r = claimPrgReward(s);
  assert.equal(r.ok, true);
  const claimed = before - r.state.rewardsVaultMicro;
  assert.ok(claimed <= toMicro(200_000));
  assert.equal(claimed, toMicro(200_000));
  assert.equal(r.state.playerPrgMicro, claimed);
  assertConserved(r.state, "claim");

  const again = claimPrgReward(r.state);
  assert.equal(again.ok, false, "cap already used today");
  assert.equal(again.state.rewardsVaultMicro, r.state.rewardsVaultMicro);
});

test("365 days of zero spending never drains the Rewards Vault to <= 0", () => {
  let s = createInitialState();
  s = simulateDays(s, 365, { zeroActivity: true });
  assert.ok(s.rewardsVaultMicro > 0);
  assert.equal(s.day, 365);
  assertConserved(s, "idle year");

  // Worst case: the entire daily cap is emitted every day and nothing is spent.
  let worst = createInitialState();
  for (let d = 0; d < 365; d++) {
    worst = simulateDay(worst, { claimShare: 1, avgOrbitSpend: 0, avgPrgSpend: 0, lpFeePrg: 0, activePlayers: 1 });
    assert.ok(worst.rewardsVaultMicro > 0, `vault drained on day ${worst.day}`);
    assertConserved(worst, `day ${worst.day}`);
  }
  const expected = 40_000_000 * Math.pow(0.995, 365);
  assert.ok(Math.abs(fromMicro(worst.rewardsVaultMicro) - expected) / expected < 0.001);
});

test("simulation stays conserved and reports sustainability metrics", () => {
  let s = createInitialState();
  s = spendOrbits(s, "tournament-entry").state;
  s = simulateDays(s, 90);
  assert.equal(s.day, 90);
  assert.ok(s.lastDay);
  assert.equal(typeof s.lastDay.netVaultChange, "number");
  assert.ok(s.lastDay.burnedEnd > 0);
  assert.ok(s.liquidityPoolMicro < toMicro(20_000_000), "LP fees left the pool");
  assert.ok(s.rewardsVaultMicro > 0);
  assertConserved(s, "90 day sim");
});

test("resetEconomy restores the initial state", () => {
  const s = simulateDays(completeMission(createInitialState()).state, 5);
  assert.notEqual(s.day, 0);
  const fresh = resetEconomy();
  assert.deepEqual(fresh, createInitialState());
  assert.deepEqual(loadEconomy(), createInitialState());
});
