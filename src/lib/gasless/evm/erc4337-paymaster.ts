import type { EvmConfig } from "../config.ts";
import type { EvmSponsorRequest } from "../types.ts";

/**
 * ERC-4337 verifying paymaster (EntryPoint v0.7 layout).
 *
 * The paymaster signs an approval over the UserOperation; the bundler submits it,
 * and the EntryPoint charges the paymaster's deposit for the gas.
 * paymasterAndData = paymaster(20) ++ verificationGasLimit(16) ++ postOpGasLimit(16)
 *                    ++ validUntil(6) ++ validAfter(6) ++ signature(65)
 */

export interface UserOperationV07 {
  sender: string;
  nonce: bigint;
  callData: string;
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  paymasterVerificationGasLimit?: bigint;
  paymasterPostOpGasLimit?: bigint;
}

export interface PaymasterPlan {
  kind: "evm-erc4337";
  entryPoint: string;
  paymaster: string;
  signerSecretRef: string;
  chainId: number;
  sender: string;
  calls: { target: string; selector: string }[];
  maxGasCostWei: string;
  validUntil: number;
  validAfter: number;
  hashScheme: string;
  bundlerUrl: string;
  steps: string[];
}

const hex = (n: bigint, bytes: number): string => n.toString(16).padStart(bytes * 2, "0");

/** Pack the unsigned paymasterAndData prefix (signature appended after signing). */
export function packPaymasterData(opts: {
  paymaster: string;
  verificationGasLimit: bigint;
  postOpGasLimit: bigint;
  validUntil: number;
  validAfter: number;
  signature?: string;
}): string {
  const pm = opts.paymaster.toLowerCase().replace(/^0x/, "").padStart(40, "0");
  return (
    "0x" +
    pm +
    hex(opts.verificationGasLimit, 16) +
    hex(opts.postOpGasLimit, 16) +
    hex(BigInt(opts.validUntil), 6) +
    hex(BigInt(opts.validAfter), 6) +
    (opts.signature ? opts.signature.replace(/^0x/, "") : "")
  );
}

/** Worst-case cost the paymaster deposit could be charged. */
export function maxUserOpCostWei(op: UserOperationV07): bigint {
  const totalGas =
    op.callGasLimit +
    op.verificationGasLimit +
    op.preVerificationGas +
    (op.paymasterVerificationGasLimit ?? 0n) +
    (op.paymasterPostOpGasLimit ?? 0n);
  return totalGas * op.maxFeePerGas;
}

export class Erc4337Paymaster {
  private readonly cfg: EvmConfig;
  constructor(cfg: EvmConfig) {
    this.cfg = cfg;
  }

  plan(req: EvmSponsorRequest, nowMs = Date.now()): PaymasterPlan {
    const now = Math.floor(nowMs / 1000);
    return {
      kind: "evm-erc4337",
      entryPoint: this.cfg.entryPoint,
      paymaster: this.cfg.paymaster || "<EVM_PAYMASTER_ADDRESS not set>",
      signerSecretRef: this.cfg.signerSecretRef,
      chainId: req.chainId,
      sender: req.sender,
      calls: req.calls.map((c) => ({ target: c.target, selector: c.selector })),
      maxGasCostWei: req.maxGasCostWei.toString(),
      validUntil: now + 600,
      validAfter: now,
      hashScheme:
        "EIP-712/packed hash over (sender, nonce, keccak(initCode), keccak(callData), accountGasLimits, preVerificationGas, gasFees, chainId, paymaster, validUntil, validAfter)",
      bundlerUrl: this.cfg.bundlerUrl || "<EVM_BUNDLER_URL not set>",
      steps: [
        "Decode callData (execute / executeBatch) into target + selector list and re-run policy on decoded calls",
        "Simulate the UserOperation against the EntryPoint (eth_estimateUserOperationGas)",
        "Sign the paymaster hash with the verifying signer loaded from the secret reference",
        "Attach paymasterAndData and send via the bundler (eth_sendUserOperation)",
        "Record actualGasCost from the UserOperationEvent against the Operations Reserve",
      ],
    };
  }
}
