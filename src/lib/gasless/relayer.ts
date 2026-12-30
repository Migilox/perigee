import type { RelayerConfig } from "./config.ts";
import { Eip7702Sponsor } from "./evm/eip7702-sponsor.ts";
import { Erc4337Paymaster } from "./evm/erc4337-paymaster.ts";
import { SponsorshipPolicy } from "./policy/sponsorship-policy.ts";
import type { UsageStore } from "./policy/usage-store.ts";
import { nativeFeeToMicroPrg, type OperationsReserve } from "./reserve/operations-reserve.ts";
import { liveBroadcastAllowedOnCluster } from "./solana/cluster.ts";
import { SolanaFeePayerRelayer, type SolanaTxInspector } from "./solana/fee-payer-relayer.ts";
import type { SponsorRequest, SponsorshipResult } from "./types.ts";

/**
 * Live submission is devnet-only. A host app must inject a broadcaster that
 * loads keys from its secret store, set DRY_RUN=false, ALLOW_LIVE_BROADCAST=true,
 * and SOLANA_CLUSTER=devnet. Mainnet stays dry-run/blocked.
 */
export interface LiveBroadcaster {
  submit(req: SponsorRequest, plan: Record<string, unknown>): Promise<{ txRef: string; actualFeeNative: bigint }>;
}

export interface RelayerDeps {
  config: RelayerConfig;
  usage: UsageStore;
  reserve: OperationsReserve;
  solanaInspector?: SolanaTxInspector;
  broadcaster?: LiveBroadcaster;
  now?: () => number;
}

export class GaslessRelayer {
  readonly policy: SponsorshipPolicy;
  readonly reserve: OperationsReserve;
  private readonly deps: RelayerDeps;
  private readonly solana: SolanaFeePayerRelayer;
  private readonly paymaster: Erc4337Paymaster;
  private readonly eip7702: Eip7702Sponsor;

  constructor(deps: RelayerDeps) {
    this.deps = deps;
    this.reserve = deps.reserve;
    this.policy = new SponsorshipPolicy(deps);
    this.solana = new SolanaFeePayerRelayer(deps.config.solana, deps.solanaInspector);
    this.paymaster = new Erc4337Paymaster(deps.config.evm);
    this.eip7702 = new Eip7702Sponsor(deps.config.evm);
  }

  get dryRun(): boolean {
    return this.deps.config.dryRun;
  }

  /** Public treasury receiving address. Never used as the fee payer. */
  get treasurySolanaAddress(): string {
    return this.deps.config.treasurySolanaAddress;
  }

  /** Evaluate only. Never records usage or charges the reserve. */
  quote(req: SponsorRequest) {
    const checked = this.checked(req);
    return { ...this.policy.evaluate(checked.request), verified: checked.verified };
  }

  async sponsor(req: SponsorRequest): Promise<SponsorshipResult> {
    const now = (this.deps.now ?? Date.now)();
    const checked = this.checked(req);
    const r = checked.request;
    const decision = this.policy.evaluate(r);
    if (!checked.verified && r.chain === "solana") {
      decision.notes.push("Solana instructions taken from client declaration (no inspector configured)");
    }
    const head = { chain: r.chain, mode: r.mode, userId: r.userId };

    if (!decision.allowed) return { request: head, decision, dryRun: this.dryRun, status: "denied" };

    const plan = this.plan(r, now) as unknown as Record<string, unknown>;
    const clusterOk = r.chain !== "solana" || liveBroadcastAllowedOnCluster(this.deps.config.solana.cluster);
    const live =
      !this.deps.config.dryRun && this.deps.config.allowLiveBroadcast && !!this.deps.broadcaster && clusterOk;

    if (!live) {
      // Dry-run (default): account for the simulated sponsorship so caps and
      // rate limits behave realistically, but never sign or broadcast.
      this.deps.usage.record({ userId: r.userId, chain: r.chain, feeNative: decision.estimatedFeeNative, at: now });
      this.reserve.chargeSponsorship(decision.reserveChargeMicro, `dry-run:${r.chain}:${r.userId}`, now);
      const blocked = !this.deps.config.dryRun; // live requested but not fully enabled
      if (blocked) {
        decision.notes.push(
          clusterOk
            ? "Live broadcast requested but not enabled (need ALLOW_LIVE_BROADCAST=true and an injected broadcaster); simulated instead"
            : "Live broadcast refused: Solana live submission is allowed only when SOLANA_CLUSTER=devnet",
        );
      }
      return { request: head, decision, dryRun: true, status: blocked ? "blocked" : "simulated", plan };
    }

    const sent = await this.deps.broadcaster!.submit(r, plan);
    this.deps.usage.record({ userId: r.userId, chain: r.chain, feeNative: sent.actualFeeNative, at: now });
    const rate = r.chain === "solana" ? this.deps.config.reserve.lamportPrice : this.deps.config.reserve.weiPrice;
    this.reserve.chargeSponsorship(nativeFeeToMicroPrg(sent.actualFeeNative, rate), sent.txRef, now);
    return { request: head, decision, dryRun: false, status: "submitted", plan, txRef: sent.txRef };
  }

  private checked(req: SponsorRequest): { request: SponsorRequest; verified: boolean } {
    if (req.chain === "solana") return this.solana.verify(req);
    return { request: req, verified: true };
  }

  private plan(req: SponsorRequest, now: number): unknown {
    if (req.chain === "solana") return this.solana.plan(req);
    if (req.mode === "evm-eip7702") return this.eip7702.plan(req);
    return this.paymaster.plan(req, now);
  }
}
