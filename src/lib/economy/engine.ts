/**
 * Perigee self-subsistent economy engine.
 *
 * Pure, deterministic TypeScript with zero external dependencies.
 *
 * Two-tier currency
 *   - Orbits: zero-gas, off-chain in-game currency. Earned from missions/gameplay,
 *     spent on sinks. Orbits are NOT part of the $PRG supply.
 *   - $PRG: fixed 100,000,000 supply, never minted.
 *       40,000,000 Community Rewards Vault
 *       25,000,000 Operations / Treasury Reserve
 *       20,000,000 Liquidity Pool (Raydium Burn & Earn)
 *       15,000,000 Team
 *
 * Closed loop
 *   - Orbit sinks are settled by the Operations Reserve at ORBIT_SETTLEMENT_RATE
 *     ($PRG per Orbit). The settled $PRG is split 75% Rewards Vault / 20% back to
 *     Operations / 5% Locked-Burned. Because the 20% returns to Operations, the
 *     reserve funds rewards without being the thing players spend.
 *   - $PRG sinks move the player's $PRG through the same 75 / 20 / 5 split.
 *   - Dynamic Emission Governor: the daily $PRG payout pool is capped at
 *     emissionRate (default 0.5%) of the live Rewards Vault, and never exceeds the
 *     vault, so the vault cannot be drained to zero by emissions.
 *   - Raydium LP fees: a daily trading-fee inflow is transferred out of the
 *     Liquidity Pool (75% Rewards Vault / 25% Operations). It is a transfer, not a mint.
 *
 * All $PRG amounts are tracked in integer micro-PRG (1 PRG = 1e6 micro) so the
 * supply identity holds exactly.
 */

export const MICRO = 1_000_000;
export const PRG_TOTAL_SUPPLY = 100_000_000;
export const INITIAL_REWARDS_VAULT = 40_000_000;
export const INITIAL_OPERATIONS_RESERVE = 25_000_000;
export const INITIAL_LIQUIDITY_POOL = 20_000_000;
export const INITIAL_TEAM = 15_000_000;
export const STARTING_ORBITS = 1_200;
export const MISSION_ORBITS = 180;

export const SINK_SPLIT = { rewards: 0.75, operations: 0.2, burned: 0.05 } as const;
export const LP_FEE_SPLIT = { rewards: 0.75, operations: 0.25 } as const;

/** $PRG settled per Orbit spent on a sink. */
export const ORBIT_SETTLEMENT_RATE = 0.05;
/** Orbits a player burns to claim 1 $PRG. */
export const ORBITS_PER_PRG = 100;
export const DEFAULT_EMISSION_RATE = 0.005;
export const MARKETPLACE_FEE_RATE = 0.05;

export type SinkId = "mandala-skin" | "orbital-upgrade" | "tournament-entry" | "marketplace-fee";

export interface Sink {
  id: SinkId;
  name: string;
  /** Fixed Orbit price. Marketplace fee is computed from the trade instead. */
  orbits: number | null;
  feeRate?: number;
}

export const SINKS: Record<SinkId, Sink> = {
  "mandala-skin": { id: "mandala-skin", name: "Esoteric 5D Mandala Skin", orbits: 400 },
  "orbital-upgrade": { id: "orbital-upgrade", name: "Orbital Resonance Upgrade", orbits: 650 },
  "tournament-entry": { id: "tournament-entry", name: "Ranked Eclipse Tournament Entry", orbits: 250 },
  "marketplace-fee": { id: "marketplace-fee", name: "Marketplace Trade Fee", orbits: null, feeRate: MARKETPLACE_FEE_RATE },
};

export interface Split {
  rewards: number;
  operations: number;
  burned: number;
}

export interface LedgerEntry {
  day: number;
  kind: "mission" | "sink" | "claim" | "day" | "reset";
  label: string;
  orbitsDelta: number;
  prgDelta: number;
  split?: Split;
}

export interface DayReport {
  day: number;
  activePlayers: number;
  orbitSinks: number;
  prgSpentByPlayers: number;
  governorCap: number;
  governorEmitted: number;
  lpFees: number;
  rewardsStart: number;
  rewardsEnd: number;
  netVaultChange: number;
  operationsEnd: number;
  burnedEnd: number;
  /** Days the vault can sustain the current net outflow; null when the vault is flat or growing. */
  runwayDays: number | null;
}

export interface EconomyState {
  version: 1;
  day: number;
  playerOrbits: number;
  /** micro-PRG */
  playerPrgMicro: number;
  rewardsVaultMicro: number;
  operationsReserveMicro: number;
  liquidityPoolMicro: number;
  teamMicro: number;
  burnedMicro: number;
  /** $PRG held by the rest of the player base (micro). */
  otherPlayersPrgMicro: number;
  /** Governor emissions already paid out today (micro). */
  emittedTodayMicro: number;
  emissionRate: number;
  orbitSettlementRate: number;
  orbitsPerPrg: number;
  /** Recycled Orbits waiting to fund future missions. */
  orbitRewardsPool: number;
  orbitOpsPool: number;
  orbitBurnedPool: number;
  orbitsIssued: number;
  ledger: LedgerEntry[];
  lastDay: DayReport | null;
}

export interface SimulationOptions {
  activePlayers?: number;
  /** Average Orbit sink spend per active player per day. */
  avgOrbitSpend?: number;
  /** Average $PRG sink spend per active player per day. */
  avgPrgSpend?: number;
  /** Share of the daily governor cap that players claim (0..1). */
  claimShare?: number;
  /** Daily Raydium LP trading-fee inflow in $PRG, taken from the Liquidity Pool. */
  lpFeePrg?: number;
  /** When true, players spend and claim nothing; used to prove the vault cannot be drained by idleness. */
  zeroActivity?: boolean;
}

const STORAGE_KEY = "perigee.economy.v1";
const LEDGER_LIMIT = 40;

export function toMicro(prg: number): number {
  return Math.round(prg * MICRO);
}

export function fromMicro(micro: number): number {
  return micro / MICRO;
}

function roundOrbits(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Split an integer micro amount 75 / 20 / 5. Parts always sum to the input. */
export function splitMicro(amountMicro: number): { rewards: number; operations: number; burned: number } {
  const amount = Math.max(0, Math.round(amountMicro));
  const operations = Math.floor(amount * 0.2);
  const burned = Math.floor(amount * 0.05);
  const rewards = amount - operations - burned;
  return { rewards, operations, burned };
}

export function splitPrg(amountPrg: number): Split {
  const s = splitMicro(toMicro(amountPrg));
  return { rewards: fromMicro(s.rewards), operations: fromMicro(s.operations), burned: fromMicro(s.burned) };
}

export function createInitialState(): EconomyState {
  return {
    version: 1,
    day: 0,
    playerOrbits: STARTING_ORBITS,
    playerPrgMicro: 0,
    rewardsVaultMicro: toMicro(INITIAL_REWARDS_VAULT),
    operationsReserveMicro: toMicro(INITIAL_OPERATIONS_RESERVE),
    liquidityPoolMicro: toMicro(INITIAL_LIQUIDITY_POOL),
    teamMicro: toMicro(INITIAL_TEAM),
    burnedMicro: 0,
    otherPlayersPrgMicro: 0,
    emittedTodayMicro: 0,
    emissionRate: DEFAULT_EMISSION_RATE,
    orbitSettlementRate: ORBIT_SETTLEMENT_RATE,
    orbitsPerPrg: ORBITS_PER_PRG,
    orbitRewardsPool: 0,
    orbitOpsPool: 0,
    orbitBurnedPool: 0,
    orbitsIssued: STARTING_ORBITS,
    ledger: [],
    lastDay: null,
  };
}

function clone(state: EconomyState): EconomyState {
  return { ...state, ledger: state.ledger.map((e) => ({ ...e, split: e.split ? { ...e.split } : undefined })) };
}

function pushLedger(state: EconomyState, entry: LedgerEntry): void {
  state.ledger = [entry, ...state.ledger].slice(0, LEDGER_LIMIT);
}

/** Sum of every $PRG bucket, in micro. Must always equal the fixed supply. */
export function totalSupplyMicro(state: EconomyState): number {
  return (
    state.rewardsVaultMicro +
    state.operationsReserveMicro +
    state.liquidityPoolMicro +
    state.teamMicro +
    state.burnedMicro +
    state.playerPrgMicro +
    state.otherPlayersPrgMicro
  );
}

export function isConserved(state: EconomyState): boolean {
  return totalSupplyMicro(state) === toMicro(PRG_TOTAL_SUPPLY);
}

export interface Balances {
  day: number;
  playerOrbits: number;
  playerPrg: number;
  rewardsVault: number;
  operationsReserve: number;
  liquidityPool: number;
  team: number;
  burned: number;
  otherPlayersPrg: number;
  dailyCap: number;
  remainingCapToday: number;
  emissionRate: number;
  totalSupply: number;
  conserved: boolean;
}

export function getBalances(state: EconomyState): Balances {
  const cap = computeDailyCap(state);
  return {
    day: state.day,
    playerOrbits: state.playerOrbits,
    playerPrg: fromMicro(state.playerPrgMicro),
    rewardsVault: fromMicro(state.rewardsVaultMicro),
    operationsReserve: fromMicro(state.operationsReserveMicro),
    liquidityPool: fromMicro(state.liquidityPoolMicro),
    team: fromMicro(state.teamMicro),
    burned: fromMicro(state.burnedMicro),
    otherPlayersPrg: fromMicro(state.otherPlayersPrgMicro),
    dailyCap: cap,
    remainingCapToday: fromMicro(Math.max(0, toMicro(cap) - state.emittedTodayMicro)),
    emissionRate: state.emissionRate,
    totalSupply: fromMicro(totalSupplyMicro(state)),
    conserved: isConserved(state),
  };
}

/**
 * Daily $PRG payout pool: emissionRate of the live Rewards Vault, never more
 * than the vault itself. With a rate below 1 the vault keeps a remainder.
 */
export function computeDailyCap(state: EconomyState, rate: number = state.emissionRate): number {
  const r = Math.min(Math.max(rate, 0), 0.999999);
  const cap = Math.floor(state.rewardsVaultMicro * r);
  return fromMicro(Math.min(cap, Math.max(0, state.rewardsVaultMicro - 1)));
}

export interface ActionResult {
  state: EconomyState;
  ok: boolean;
  message: string;
  split?: Split;
}

export function completeMission(state: EconomyState, orbits: number = MISSION_ORBITS): ActionResult {
  const next = clone(state);
  const reward = Math.max(0, roundOrbits(orbits));
  // Pay from recycled Orbits first; issue new Orbits only for the shortfall.
  const fromPool = Math.min(next.orbitRewardsPool, reward);
  next.orbitRewardsPool = roundOrbits(next.orbitRewardsPool - fromPool);
  next.orbitsIssued = roundOrbits(next.orbitsIssued + (reward - fromPool));
  next.playerOrbits = roundOrbits(next.playerOrbits + reward);
  pushLedger(next, {
    day: next.day,
    kind: "mission",
    label: `Mission complete (+${reward} Orbits${fromPool > 0 ? `, ${fromPool} recycled` : ""})`,
    orbitsDelta: reward,
    prgDelta: 0,
  });
  return { state: next, ok: true, message: `+${reward} Orbits` };
}

function applyPrgSplit(state: EconomyState, amountMicro: number): Split {
  const s = splitMicro(amountMicro);
  state.rewardsVaultMicro += s.rewards;
  state.operationsReserveMicro += s.operations;
  state.burnedMicro += s.burned;
  return { rewards: fromMicro(s.rewards), operations: fromMicro(s.operations), burned: fromMicro(s.burned) };
}

function recycleOrbits(state: EconomyState, orbits: number): void {
  state.orbitRewardsPool = roundOrbits(state.orbitRewardsPool + orbits * SINK_SPLIT.rewards);
  state.orbitOpsPool = roundOrbits(state.orbitOpsPool + orbits * SINK_SPLIT.operations);
  state.orbitBurnedPool = roundOrbits(state.orbitBurnedPool + orbits * SINK_SPLIT.burned);
}

/**
 * Spend Orbits on a sink. The Operations Reserve settles the spend in $PRG at
 * orbitSettlementRate, and that $PRG is recycled 75 / 20 / 5.
 * Pass sink "marketplace-fee" with a trade amount to charge the 5% fee.
 */
export function spendOrbits(
  state: EconomyState,
  sinkId: SinkId,
  tradeAmountOrbits?: number,
): ActionResult {
  const sink = SINKS[sinkId];
  const next = clone(state);
  let cost: number;
  if (sink.orbits === null) {
    const trade = Math.max(0, tradeAmountOrbits ?? 0);
    cost = roundOrbits(trade * (sink.feeRate ?? MARKETPLACE_FEE_RATE));
  } else {
    cost = sink.orbits;
  }
  if (cost <= 0) return { state, ok: false, message: "Nothing to spend." };
  if (next.playerOrbits < cost) {
    return { state, ok: false, message: `Need ${cost} Orbits (you have ${next.playerOrbits}).` };
  }

  const settledMicro = Math.round(cost * next.orbitSettlementRate * MICRO);
  if (next.operationsReserveMicro < settledMicro) {
    return { state, ok: false, message: "Operations Reserve cannot settle this sink right now." };
  }

  next.playerOrbits = roundOrbits(next.playerOrbits - cost);
  recycleOrbits(next, cost);
  next.operationsReserveMicro -= settledMicro;
  const split = applyPrgSplit(next, settledMicro);

  pushLedger(next, {
    day: next.day,
    kind: "sink",
    label: `${sink.name} (-${cost} Orbits)`,
    orbitsDelta: -cost,
    prgDelta: 0,
    split,
  });
  return { state: next, ok: true, message: `${sink.name}: -${cost} Orbits`, split };
}

/** Spend $PRG on a sink. The spent $PRG is recycled 75 / 20 / 5. */
export function spendPrg(state: EconomyState, amountPrg: number, label = "$PRG sink"): ActionResult {
  const amountMicro = toMicro(Math.max(0, amountPrg));
  if (amountMicro <= 0) return { state, ok: false, message: "Nothing to spend." };
  if (state.playerPrgMicro < amountMicro) {
    return { state, ok: false, message: "Not enough $PRG." };
  }
  const next = clone(state);
  next.playerPrgMicro -= amountMicro;
  const split = applyPrgSplit(next, amountMicro);
  pushLedger(next, {
    day: next.day,
    kind: "sink",
    label: `${label} (-${fromMicro(amountMicro)} $PRG)`,
    orbitsDelta: 0,
    prgDelta: -fromMicro(amountMicro),
    split,
  });
  return { state: next, ok: true, message: `-${fromMicro(amountMicro)} $PRG`, split };
}

/**
 * Convert Orbits into $PRG from the Rewards Vault, limited by the remaining
 * daily governor cap, the vault, and the player's Orbits.
 */
export function claimPrgReward(state: EconomyState, orbitsToConvert?: number): ActionResult {
  const next = clone(state);
  const orbits = Math.max(0, orbitsToConvert ?? next.playerOrbits);
  const wantedMicro = Math.floor((Math.min(orbits, next.playerOrbits) / next.orbitsPerPrg) * MICRO);
  const remainingCap = Math.max(0, toMicro(computeDailyCap(next)) - next.emittedTodayMicro);
  // Leave at least 1 micro-PRG in the vault.
  const vaultAvailable = Math.max(0, next.rewardsVaultMicro - 1);
  const granted = Math.min(wantedMicro, remainingCap, vaultAvailable);

  if (granted <= 0) {
    const reason =
      next.playerOrbits <= 0
        ? "No Orbits to convert."
        : remainingCap <= 0
          ? "Today's governor cap is fully claimed. Simulate the next day."
          : "Nothing to claim.";
    return { state, ok: false, message: reason };
  }

  const orbitsBurned = roundOrbits((granted / MICRO) * next.orbitsPerPrg);
  next.playerOrbits = roundOrbits(Math.max(0, next.playerOrbits - orbitsBurned));
  next.rewardsVaultMicro -= granted;
  next.playerPrgMicro += granted;
  next.emittedTodayMicro += granted;
  pushLedger(next, {
    day: next.day,
    kind: "claim",
    label: `Converted ${orbitsBurned} Orbits → ${fromMicro(granted)} $PRG`,
    orbitsDelta: -orbitsBurned,
    prgDelta: fromMicro(granted),
  });
  return { state: next, ok: true, message: `+${fromMicro(granted)} $PRG` };
}

function deterministicPlayers(day: number): number {
  // Smooth deterministic wave between ~80 and ~160 active players.
  return Math.round(120 + 40 * Math.sin(day * 0.7));
}

/**
 * Advance one day: active players spend on sinks, claim governor emissions,
 * and Raydium LP fees flow back from the Liquidity Pool.
 */
export function simulateDay(state: EconomyState, options: SimulationOptions = {}): EconomyState {
  const next = clone(state);
  next.day += 1;
  next.emittedTodayMicro = 0;

  const rewardsStart = next.rewardsVaultMicro;
  const idle = options.zeroActivity === true;
  const activePlayers = idle ? 0 : Math.max(0, Math.round(options.activePlayers ?? deterministicPlayers(next.day)));
  const avgOrbitSpend = idle ? 0 : Math.max(0, options.avgOrbitSpend ?? 90);
  const avgPrgSpend = idle ? 0 : Math.max(0, options.avgPrgSpend ?? 1.5);
  const claimShare = idle ? 0 : Math.min(1, Math.max(0, options.claimShare ?? 0.6));
  const lpFeePrg = idle ? 0 : Math.max(0, options.lpFeePrg ?? 250);

  // Orbit sinks from the player base, settled by Operations.
  const orbitSinks = roundOrbits(activePlayers * avgOrbitSpend);
  let settledMicro = Math.round(orbitSinks * next.orbitSettlementRate * MICRO);
  settledMicro = Math.min(settledMicro, next.operationsReserveMicro);
  if (settledMicro > 0) {
    recycleOrbits(next, orbitSinks);
    next.operationsReserveMicro -= settledMicro;
    applyPrgSplit(next, settledMicro);
  }

  // $PRG sinks from other players: their $PRG returns through the 75 / 20 / 5 split.
  let prgSpentMicro = Math.min(toMicro(activePlayers * avgPrgSpend), next.otherPlayersPrgMicro);
  if (prgSpentMicro > 0) {
    next.otherPlayersPrgMicro -= prgSpentMicro;
    applyPrgSplit(next, prgSpentMicro);
  } else {
    prgSpentMicro = 0;
  }

  // Raydium Burn & Earn LP fee inflow: transfer from the Liquidity Pool.
  let lpMicro = Math.min(toMicro(lpFeePrg), next.liquidityPoolMicro);
  if (lpMicro > 0) {
    const toOps = Math.floor(lpMicro * LP_FEE_SPLIT.operations);
    const toRewards = lpMicro - toOps;
    next.liquidityPoolMicro -= lpMicro;
    next.rewardsVaultMicro += toRewards;
    next.operationsReserveMicro += toOps;
  } else {
    lpMicro = 0;
  }

  // Governor emissions to the player base, capped for the day.
  const capMicro = toMicro(computeDailyCap(next));
  let emitted = Math.floor(capMicro * claimShare);
  emitted = Math.min(emitted, Math.max(0, next.rewardsVaultMicro - 1), Math.max(0, capMicro - next.emittedTodayMicro));
  if (emitted > 0) {
    next.rewardsVaultMicro -= emitted;
    next.otherPlayersPrgMicro += emitted;
    next.emittedTodayMicro += emitted;
  } else {
    emitted = 0;
  }

  const net = next.rewardsVaultMicro - rewardsStart;
  const runwayDays = net < 0 ? Math.floor(next.rewardsVaultMicro / -net) : null;
  const report: DayReport = {
    day: next.day,
    activePlayers,
    orbitSinks,
    prgSpentByPlayers: fromMicro(prgSpentMicro),
    governorCap: fromMicro(capMicro),
    governorEmitted: fromMicro(emitted),
    lpFees: fromMicro(lpMicro),
    rewardsStart: fromMicro(rewardsStart),
    rewardsEnd: fromMicro(next.rewardsVaultMicro),
    netVaultChange: fromMicro(net),
    operationsEnd: fromMicro(next.operationsReserveMicro),
    burnedEnd: fromMicro(next.burnedMicro),
    runwayDays,
  };
  next.lastDay = report;
  pushLedger(next, {
    day: next.day,
    kind: "day",
    label: `Day ${next.day}: ${activePlayers} players, vault ${report.netVaultChange >= 0 ? "+" : ""}${report.netVaultChange.toFixed(2)} $PRG, LP fees ${report.lpFees.toFixed(2)}`,
    orbitsDelta: 0,
    prgDelta: 0,
  });
  return next;
}

export function simulateDays(state: EconomyState, days: number, options: SimulationOptions = {}): EconomyState {
  let next = state;
  const n = Math.max(0, Math.floor(days));
  for (let i = 0; i < n; i++) next = simulateDay(next, options);
  return next;
}

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function isState(value: unknown): value is EconomyState {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<EconomyState>;
  return (
    v.version === 1 &&
    typeof v.rewardsVaultMicro === "number" &&
    typeof v.operationsReserveMicro === "number" &&
    typeof v.playerOrbits === "number" &&
    Array.isArray(v.ledger)
  );
}

export function loadEconomy(): EconomyState {
  const store = storage();
  if (!store) return createInitialState();
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as unknown;
    if (isState(parsed) && isConserved(parsed)) return parsed;
  } catch {
    // Corrupt or unavailable storage falls back to a fresh economy.
  }
  return createInitialState();
}

export function saveEconomy(state: EconomyState): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota / privacy-mode failures; in-memory state still works.
  }
}

export function resetEconomy(): EconomyState {
  const fresh = createInitialState();
  const store = storage();
  if (store) {
    try {
      store.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  saveEconomy(fresh);
  return fresh;
}
