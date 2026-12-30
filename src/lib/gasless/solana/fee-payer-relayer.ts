import type { SolanaConfig } from "../config.ts";
import type { SolanaSponsorRequest } from "../types.ts";

/**
 * Solana sponsored-transaction (fee-payer) relayer.
 *
 * Flow:
 *  1. Client builds a transaction with the ecosystem fee payer set as fee payer,
 *     and the user signs it (the user's signature covers the message, including fee payer).
 *  2. Relayer re-derives the instructions from the serialized bytes (inspector),
 *     so a client cannot claim allowlisted programs while sending others.
 *  3. Policy checks run (allowlist, caps, rate limits, reserve floor).
 *  4. Fee payer co-signs and the relayer submits. In dry-run, steps 4 is only planned.
 */

export interface InspectedSolanaTx {
  feePayer: string;
  signers: string[];
  programIds: string[];
  estimatedFeeLamports: bigint;
}

/** Host apps plug in a real decoder (e.g. @solana/web3.js VersionedTransaction.deserialize). */
export type SolanaTxInspector = (serializedTxBase64: string) => InspectedSolanaTx;

export interface SolanaPlan {
  kind: "solana-fee-payer";
  feePayer: string;
  feePayerSecretRef: string;
  userWallet: string;
  programIds: string[];
  estimatedFeeLamports: string;
  rpcUrl: string;
  steps: string[];
}

export class SolanaFeePayerRelayer {
  private readonly cfg: SolanaConfig;
  private readonly inspector?: SolanaTxInspector;

  constructor(cfg: SolanaConfig, inspector?: SolanaTxInspector) {
    this.cfg = cfg;
    this.inspector = inspector;
  }

  /**
   * Returns a request whose security-relevant fields come from the serialized
   * transaction when an inspector is configured. Without one, the client's
   * declared fields are used and flagged (acceptable for dry-run demos only).
   */
  verify(req: SolanaSponsorRequest): { request: SolanaSponsorRequest; verified: boolean } {
    if (!this.inspector) return { request: req, verified: false };
    const seen = this.inspector(req.serializedTxBase64);
    return {
      verified: true,
      request: {
        ...req,
        feePayer: seen.feePayer,
        signers: seen.signers,
        instructions: seen.programIds.map((programId) => ({ programId })),
        estimatedFeeLamports: seen.estimatedFeeLamports,
      },
    };
  }

  plan(req: SolanaSponsorRequest): SolanaPlan {
    return {
      kind: "solana-fee-payer",
      feePayer: this.cfg.feePayerPubkey || "<SOLANA_FEE_PAYER_PUBKEY not set>",
      feePayerSecretRef: this.cfg.feePayerSecretRef,
      userWallet: req.userWallet,
      programIds: req.instructions.map((i) => i.programId),
      estimatedFeeLamports: req.estimatedFeeLamports.toString(),
      rpcUrl: this.cfg.rpcUrl,
      steps: [
        "Confirm the user signature is present and valid over the message",
        "Set/verify fee payer = ecosystem fee-payer wallet",
        "Co-sign with the fee payer key loaded from the secret reference (never from source)",
        "Simulate with sigVerify before sending",
        "Submit and record the fee against the Operations Reserve",
      ],
    };
  }
}
