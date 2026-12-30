import type { RelayerConfig } from "../config.ts";
import type { OperationsReserve } from "../reserve/operations-reserve.ts";
import { nativeFeeToMicroPrg } from "../reserve/operations-reserve.ts";
import type { DenyReason, PolicyDecision, SponsorRequest } from "../types.ts";
import type { UsageStore } from "./usage-store.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface PolicyDeps {
  config: RelayerConfig;
  usage: UsageStore;
  reserve: OperationsReserve;
  now?: () => number;
}

const norm = (s: string | undefined): string => (s ?? "").trim();
const lower = (s: string | undefined): string => norm(s).toLowerCase();

/**
 * Operations Reserve / Sponsorship Policy.
 * Every check runs (no early exit) so the caller sees all reasons a request was denied.
 */
export class SponsorshipPolicy {
  private readonly deps: PolicyDeps;

  constructor(deps: PolicyDeps) {
    this.deps = deps;
  }

  evaluate(req: SponsorRequest): PolicyDecision {
    const { config, usage, reserve } = this.deps;
    const now = (this.deps.now ?? Date.now)();
    const reasons: DenyReason[] = [];
    const notes: string[] = [];

    if (!req || !norm(req.userId) || (req.chain !== "solana" && req.chain !== "evm")) {
      return { allowed: false, reasons: ["invalid-request"], estimatedFeeNative: 0n, reserveChargeMicro: 0n, notes };
    }
    if (!config.enabledChains.includes(req.chain)) reasons.push("chain-disabled");

    // Per-user rate limits (rolling hour + rolling 24h), across chains.
    if (usage.countForUserSince(req.userId, now - HOUR) >= config.policy.perUserHourlyLimit) {
      reasons.push("user-rate-limit-hourly");
    }
    if (usage.countForUserSince(req.userId, now - DAY) >= config.policy.perUserDailyLimit) {
      reasons.push("user-rate-limit-daily");
    }

    let fee = 0n;
    let rate = { microPrg: 0n, perNativeUnits: 1n };
    let dailyCap = 0n;

    if (req.chain === "solana") {
      if (req.mode !== "solana-fee-payer") reasons.push("mode-mismatch");
      fee = req.estimatedFeeLamports ?? 0n;
      rate = config.reserve.lamportPrice;
      dailyCap = config.solana.dailyFeeLamportsCap;

      const allowed = new Set(config.solana.allowedPrograms.map(norm));
      if (!req.instructions || req.instructions.length === 0) reasons.push("empty-call-list");
      else if (req.instructions.some((ix) => !allowed.has(norm(ix.programId)))) reasons.push("target-not-allowlisted");

      // The user must sign; the ecosystem fee payer must not be the user's own wallet.
      if (!norm(req.userWallet) || !(req.signers ?? []).map(norm).filter(Boolean).includes(norm(req.userWallet))) {
        reasons.push("user-signature-missing");
      }
      if (!config.solana.feePayerPubkey) reasons.push("invalid-request");
      if (config.solana.feePayerPubkey && config.solana.feePayerPubkey === config.treasurySolanaAddress) {
        reasons.push("invalid-request");
      }
      if (req.feePayer && norm(req.feePayer) === config.treasurySolanaAddress) {
        reasons.push("fee-payer-mismatch");
      }
      if (config.solana.feePayerPubkey && norm(req.userWallet) === config.solana.feePayerPubkey) {
        reasons.push("fee-payer-is-user");
      }
      if (req.feePayer && config.solana.feePayerPubkey && norm(req.feePayer) !== config.solana.feePayerPubkey
          && norm(req.feePayer) !== norm(req.userWallet)) {
        reasons.push("fee-payer-mismatch");
      }
      if (fee <= 0n) reasons.push("invalid-request");
      if (fee > config.solana.maxFeeLamportsPerTx) reasons.push("per-tx-cap-exceeded");
    } else {
      if (req.mode !== "evm-erc4337" && req.mode !== "evm-eip7702") reasons.push("mode-mismatch");
      if (!norm(req.sender)) reasons.push("invalid-request");
      fee = req.maxGasCostWei ?? 0n;
      rate = config.reserve.weiPrice;
      dailyCap = config.evm.dailyGasWeiCap;

      if (req.chainId !== config.evm.chainId) reasons.push("wrong-chain-id");
      const targets = new Set(config.evm.allowedTargets.map(lower));
      const selectors = new Set(config.evm.allowedSelectors.map(lower));
      if (!req.calls || req.calls.length === 0) reasons.push("empty-call-list");
      else {
        if (req.calls.some((c) => !targets.has(lower(c.target)))) reasons.push("target-not-allowlisted");
        if (req.calls.some((c) => !selectors.has(lower(c.selector)))) reasons.push("method-not-allowlisted");
        // Sponsoring plain native-value transfers would let users drain the reserve directly.
        if (req.calls.some((c) => (c.valueWei ?? 0n) > 0n)) reasons.push("native-value-transfer");
      }
      if (req.mode === "evm-eip7702") {
        const delegates = new Set(config.evm.allowedDelegates.map(lower));
        if (!req.delegate || !delegates.has(lower(req.delegate))) reasons.push("delegate-not-allowlisted");
      }
      if (fee <= 0n) reasons.push("invalid-request");
      if (fee > config.evm.maxGasWeiPerTx) reasons.push("per-tx-cap-exceeded");
    }

    if (usage.spentToday(req.chain, now) + fee > dailyCap) reasons.push("daily-budget-exceeded");

    const charge = nativeFeeToMicroPrg(fee, rate);
    if (!reserve.canSponsor(charge)) reasons.push("reserve-floor");
    notes.push(`reserve balance ${reserve.balanceMicro} micro-PRG, floor ${reserve.floorMicro} micro-PRG`);

    return {
      allowed: reasons.length === 0,
      reasons: [...new Set(reasons)],
      estimatedFeeNative: fee,
      reserveChargeMicro: charge,
      notes,
    };
  }
}
