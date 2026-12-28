import type { EvmConfig } from "../config.ts";
import type { EvmSponsorRequest } from "../types.ts";

/**
 * EIP-7702 sponsored calls.
 *
 * An EOA signs an authorization that delegates its code to a smart-account
 * implementation (e.g. a batch executor). A sponsor/relayer EOA then sends a
 * type-0x04 transaction that carries the authorization list and calls the
 * delegated EOA, paying the gas itself. The user's EOA keeps its address.
 *
 * Safety: only allowlisted delegate contracts are accepted, and the delegated
 * implementation must verify the user's signature over the batch (nonce + chainId
 * + calls) so the sponsor cannot be tricked into executing arbitrary calls.
 */

export interface Authorization7702 {
  chainId: number;
  address: string; // delegate implementation
  nonce: bigint;
}

export interface Eip7702Plan {
  kind: "evm-eip7702";
  txType: "0x04";
  sponsorPaysGas: true;
  authority: string;
  delegate: string;
  chainId: number;
  calls: { target: string; selector: string }[];
  maxGasCostWei: string;
  steps: string[];
}

export class Eip7702Sponsor {
  private readonly cfg: EvmConfig;
  constructor(cfg: EvmConfig) {
    this.cfg = cfg;
  }

  plan(req: EvmSponsorRequest): Eip7702Plan {
    return {
      kind: "evm-eip7702",
      txType: "0x04",
      sponsorPaysGas: true,
      authority: req.sender,
      delegate: req.delegate ?? "<missing delegate>",
      chainId: req.chainId,
      calls: req.calls.map((c) => ({ target: c.target, selector: c.selector })),
      maxGasCostWei: req.maxGasCostWei.toString(),
      steps: [
        "Verify the user's signed authorization (chainId, delegate, nonce) and that the delegate is allowlisted",
        "Verify the user's signature over the call batch (nonce, expiry, chainId, calls)",
        "Estimate gas with eth_estimateGas on the type-0x04 transaction",
        "Sponsor signs and sends the type-0x04 tx with the authorization list (key from secret reference)",
        "Record gasUsed x effectiveGasPrice against the Operations Reserve",
      ],
    };
  }
}
