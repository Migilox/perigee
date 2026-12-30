/**
 * Operations Reserve accounting hook for the Perigee Orbits + $PRG loop.
 *
 * Aligned with src/lib/economy/engine.ts:
 *   - $PRG tracked in integer micro-PRG (1 PRG = 1,000,000 micro)
 *   - Operations / Treasury Reserve starts at 25,000,000 PRG
 *   - Sink splits recycle 75% Rewards Vault / 20% Operations / 5% Locked-Burned
 *   - Raydium LP fees route 75% Rewards Vault / 25% Operations
 *
 * Sponsored gas is an Operations expense: the reserve is charged the
 * micro-PRG equivalent of the native fee the fee payer / paymaster advanced.
 * Replenishment arrives through the same loop (the 20% Operations share of
 * sink settlements and the 25% Operations share of LP fees).
 *
 * This is an accounting ledger only. It never moves tokens on-chain.
 */

import {
  INITIAL_OPERATIONS_RESERVE,
  LP_FEE_SPLIT,
  MICRO as ENGINE_MICRO,
  SINK_SPLIT,
  toMicro,
} from "../../economy/engine.ts";

export const MICRO = BigInt(ENGINE_MICRO);
export const INITIAL_OPERATIONS_RESERVE_MICRO = BigInt(toMicro(INITIAL_OPERATIONS_RESERVE));

const SINK_OPERATIONS_PCT = BigInt(Math.round(SINK_SPLIT.operations * 100));
const SINK_BURNED_PCT = BigInt(Math.round(SINK_SPLIT.burned * 100));
const LP_OPERATIONS_PCT = BigInt(Math.round(LP_FEE_SPLIT.operations * 100));

/** Same rounding as engine.splitMicro: floor 20% ops, floor 5% burn, rest rewards. */
export function splitMicro(amountMicro: bigint): { rewards: bigint; operations: bigint; burned: bigint } {
  const amount = amountMicro < 0n ? 0n : amountMicro;
  const operations = (amount * SINK_OPERATIONS_PCT) / 100n;
  const burned = (amount * SINK_BURNED_PCT) / 100n;
  return { rewards: amount - operations - burned, operations, burned };
}

export type ReserveEntryKind = "sponsorship" | "sink-recycle" | "lp-fee" | "manual-topup";

export interface ReserveEntry {
  at: number;
  kind: ReserveEntryKind;
  label: string;
  deltaMicro: bigint;
  balanceAfterMicro: bigint;
  ref?: string;
}

export interface ReserveSnapshot {
  balanceMicro: bigint;
  floorMicro: bigint;
  sponsoredMicro: bigint;
  replenishedMicro: bigint;
  healthy: boolean;
}

export class OperationsReserve {
  private balance: bigint;
  private readonly floor: bigint;
  private sponsored = 0n;
  private replenished = 0n;
  readonly ledger: ReserveEntry[] = [];

  constructor(opts: { balanceMicro: bigint; floorMicro: bigint }) {
    if (opts.balanceMicro < 0n || opts.floorMicro < 0n) throw new Error("reserve amounts must be >= 0");
    this.balance = opts.balanceMicro;
    this.floor = opts.floorMicro;
  }

  get balanceMicro(): bigint {
    return this.balance;
  }

  get floorMicro(): bigint {
    return this.floor;
  }

  /** True if charging `amountMicro` keeps the reserve at or above the floor. */
  canSponsor(amountMicro: bigint): boolean {
    return amountMicro >= 0n && this.balance - amountMicro >= this.floor;
  }

  /** Record a sponsored fee. Throws if it would breach the floor. */
  chargeSponsorship(amountMicro: bigint, ref: string, at = Date.now()): void {
    if (!this.canSponsor(amountMicro)) throw new Error("Operations Reserve floor would be breached");
    this.balance -= amountMicro;
    this.sponsored += amountMicro;
    this.push({ at, kind: "sponsorship", label: "Sponsored network fee", deltaMicro: -amountMicro, ref });
  }

  /**
   * Hook for the Orbits + $PRG loop: an Orbit sink settled `settledMicro` $PRG
   * from the Operations Reserve and recycled it 75 / 20 / 5. The 20% Operations
   * share comes back to the reserve and helps refill what sponsorship spent.
   */
  recordSinkSettlement(settledMicro: bigint, at = Date.now()): bigint {
    const { operations } = splitMicro(settledMicro);
    this.credit(operations, "sink-recycle", "Operations share (20%) of sink settlement", at);
    return operations;
  }

  /** Hook for Raydium LP fee inflow: 25% goes to Operations. */
  recordLpFees(lpFeeMicro: bigint, at = Date.now()): bigint {
    const ops = ((lpFeeMicro < 0n ? 0n : lpFeeMicro) * LP_OPERATIONS_PCT) / 100n;
    this.credit(ops, "lp-fee", "Operations share (25%) of Raydium LP fees", at);
    return ops;
  }

  topUp(amountMicro: bigint, label = "Manual reserve top-up", at = Date.now()): void {
    this.credit(amountMicro < 0n ? 0n : amountMicro, "manual-topup", label, at);
  }

  snapshot(): ReserveSnapshot {
    return {
      balanceMicro: this.balance,
      floorMicro: this.floor,
      sponsoredMicro: this.sponsored,
      replenishedMicro: this.replenished,
      healthy: this.balance >= this.floor,
    };
  }

  private credit(amount: bigint, kind: ReserveEntryKind, label: string, at: number): void {
    if (amount === 0n) return;
    this.balance += amount;
    this.replenished += amount;
    this.push({ at, kind, label, deltaMicro: amount });
  }

  private push(e: Omit<ReserveEntry, "balanceAfterMicro">): void {
    this.ledger.push({ ...e, balanceAfterMicro: this.balance });
  }
}

export interface PriceRatio {
  /** micro-PRG charged per `perNativeUnits` of the native unit. */
  microPrg: bigint;
  /** Native units (lamports or wei) that `microPrg` pays for. */
  perNativeUnits: bigint;
}

/** Convert a native fee to micro-PRG, rounding up so the reserve never under-charges. */
export function nativeFeeToMicroPrg(feeNative: bigint, ratio: PriceRatio): bigint {
  if (feeNative <= 0n || ratio.microPrg <= 0n || ratio.perNativeUnits <= 0n) return 0n;
  const num = feeNative * ratio.microPrg;
  return (num + ratio.perNativeUnits - 1n) / ratio.perNativeUnits;
}
