export * from "./types.ts";
export * from "./config.ts";
export * from "./reserve/operations-reserve.ts";
export * from "./policy/usage-store.ts";
export * from "./policy/sponsorship-policy.ts";
export * from "./solana/pubkey.ts";
export * from "./solana/cluster.ts";
export * from "./solana/fee-payer-relayer.ts";
export * from "./evm/erc4337-paymaster.ts";
export * from "./evm/eip7702-sponsor.ts";
export * from "./relayer.ts";
export * from "./api/handler.ts";

import { loadConfig, type RelayerConfig } from "./config.ts";
import { InMemoryUsageStore, type UsageStore } from "./policy/usage-store.ts";
import { OperationsReserve } from "./reserve/operations-reserve.ts";
import { GaslessRelayer, type LiveBroadcaster } from "./relayer.ts";
import type { SolanaTxInspector } from "./solana/fee-payer-relayer.ts";

/** Convenience factory: builds a relayer from env vars with in-memory defaults. */
export function createRelayer(opts: {
  env?: Record<string, string | undefined>;
  config?: RelayerConfig;
  usage?: UsageStore;
  reserve?: OperationsReserve;
  solanaInspector?: SolanaTxInspector;
  broadcaster?: LiveBroadcaster;
  now?: () => number;
} = {}): GaslessRelayer {
  const config = opts.config ?? loadConfig(opts.env ?? {});
  const reserve =
    opts.reserve ??
    new OperationsReserve({ balanceMicro: config.reserve.operationsMicro, floorMicro: config.reserve.floorMicro });
  return new GaslessRelayer({
    config,
    reserve,
    usage: opts.usage ?? new InMemoryUsageStore(),
    ...(opts.solanaInspector ? { solanaInspector: opts.solanaInspector } : {}),
    ...(opts.broadcaster ? { broadcaster: opts.broadcaster } : {}),
    ...(opts.now ? { now: opts.now } : {}),
  });
}
