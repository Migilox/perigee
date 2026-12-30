/**
 * Shared types for the Perigee gasless relayer / paymaster starter.
 * All on-chain amounts are bigint in the chain's smallest unit
 * (lamports on Solana, wei on EVM). $PRG accounting uses integer micro-PRG.
 */

export type ChainKind = "solana" | "evm";

/** How the user's transaction gets its fee paid. */
export type SponsorshipMode =
  | "solana-fee-payer" // relayer sets itself as fee payer and co-signs
  | "evm-erc4337" // verifying paymaster sponsors a UserOperation
  | "evm-eip7702"; // sponsored call through an EIP-7702 delegated EOA

export interface SolanaInstructionRef {
  programId: string;
  /** Optional discriminator / method label, used only for logging and allowlists. */
  name?: string;
}

export interface SolanaSponsorRequest {
  chain: "solana";
  mode: "solana-fee-payer";
  /** Stable user identifier (wallet address, account id, ...). */
  userId: string;
  /** The user's wallet (base58). Must be a signer on the transaction, never the fee payer. */
  userWallet: string;
  /** Serialized transaction supplied by the client (base64). Parsed by an injected inspector. */
  serializedTxBase64: string;
  instructions: SolanaInstructionRef[];
  /** Signers already present on the transaction (base58). */
  signers: string[];
  /** Fee payer currently set on the transaction, if any. */
  feePayer?: string;
  /** Estimated fee in lamports (base fee + priority fee). */
  estimatedFeeLamports: bigint;
}

export interface EvmCall {
  target: string;
  /** 4-byte selector, e.g. "0xa9059cbb". */
  selector: string;
  valueWei?: bigint;
}

export interface EvmSponsorRequest {
  chain: "evm";
  mode: "evm-erc4337" | "evm-eip7702";
  userId: string;
  /** Smart account (4337) or delegated EOA (7702). */
  sender: string;
  chainId: number;
  calls: EvmCall[];
  /** Worst-case gas cost in wei: gas limits x max fee per gas (+ preVerificationGas). */
  maxGasCostWei: bigint;
  /** For 7702: the delegate contract the EOA points to. Must be allowlisted. */
  delegate?: string;
}

export type SponsorRequest = SolanaSponsorRequest | EvmSponsorRequest;

export type DenyReason =
  | "chain-disabled"
  | "mode-mismatch"
  | "user-rate-limit-hourly"
  | "user-rate-limit-daily"
  | "target-not-allowlisted"
  | "method-not-allowlisted"
  | "delegate-not-allowlisted"
  | "empty-call-list"
  | "per-tx-cap-exceeded"
  | "daily-budget-exceeded"
  | "reserve-floor"
  | "fee-payer-is-user"
  | "user-signature-missing"
  | "fee-payer-mismatch"
  | "wrong-chain-id"
  | "native-value-transfer"
  | "invalid-request"
  | "live-broadcast-disabled";

export interface PolicyDecision {
  allowed: boolean;
  reasons: DenyReason[];
  /** Estimated native fee the reserve would cover. */
  estimatedFeeNative: bigint;
  /** micro-PRG that would be charged to the Operations Reserve. */
  reserveChargeMicro: bigint;
  notes: string[];
}

export interface SponsorshipResult {
  request: { chain: ChainKind; mode: SponsorshipMode; userId: string };
  decision: PolicyDecision;
  dryRun: boolean;
  status: "simulated" | "denied" | "submitted" | "blocked";
  /** Unsigned plan describing what would be signed/submitted. Never contains secrets. */
  plan?: Record<string, unknown>;
  txRef?: string;
}
