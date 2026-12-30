import type { ChainKind } from "./types.ts";
import {
  INITIAL_OPERATIONS_RESERVE_MICRO,
  type PriceRatio,
} from "./reserve/operations-reserve.ts";
import { isSolanaPublicKey } from "./solana/pubkey.ts";
import { parseCluster, type SolanaCluster } from "./solana/cluster.ts";

/**
 * Public Perigee treasury / Operations Reserve receiving address.
 * Incoming funds (direct payments, claimed Raydium LP fees) land here.
 * This is not a fee-payer and holds no signing key.
 */
export const DEFAULT_TREASURY_SOLANA_ADDRESS = "Aip4cMU5ZvSXf6t89bfp6WVH1aoPsM3ffYfoGuc4Bghg";

export interface SolanaConfig {
  cluster: SolanaCluster;
  rpcUrl: string;
  feePayerPubkey: string;
  feePayerSecretRef: string;
  allowedPrograms: string[];
  maxFeeLamportsPerTx: bigint;
  dailyFeeLamportsCap: bigint;
}

export interface EvmConfig {
  chainId: number;
  rpcUrl: string;
  entryPoint: string;
  paymaster: string;
  bundlerUrl: string;
  signerSecretRef: string;
  allowedTargets: string[];
  allowedSelectors: string[];
  /** EIP-7702 delegate contracts users may route sponsored calls through. */
  allowedDelegates: string[];
  maxGasWeiPerTx: bigint;
  dailyGasWeiCap: bigint;
}

export interface PolicyConfig {
  perUserHourlyLimit: number;
  perUserDailyLimit: number;
}

export interface ReserveConfig {
  operationsMicro: bigint;
  floorMicro: bigint;
  /**
   * Placeholder accounting prices. SOL/PRG and ETH/PRG conversion rates are
   * configurable stand-ins until a live price feed is connected.
   */
  lamportPrice: PriceRatio;
  weiPrice: PriceRatio;
}

export interface RelayerConfig {
  dryRun: boolean;
  allowLiveBroadcast: boolean;
  enabledChains: ChainKind[];
  /** Public receiving address for the Operations Reserve. Never used as fee payer. */
  treasurySolanaAddress: string;
  solana: SolanaConfig;
  evm: EvmConfig;
  policy: PolicyConfig;
  reserve: ReserveConfig;
}

type Env = Record<string, string | undefined>;

const list = (v: string | undefined, lower = false): string[] =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (lower ? s.toLowerCase() : s));

function big(env: Env, key: string, fallback: bigint): bigint {
  const raw = env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${key} must be a non-negative integer`);
  return BigInt(raw.trim());
}

function nonZero(v: bigint, key: string): bigint {
  if (v === 0n) throw new Error(`${key} must be > 0`);
  return v;
}

function int(env: Env, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${key} must be a non-negative integer`);
  return n;
}

/**
 * Build config from environment variables. Safe defaults:
 *  - DRY_RUN is true unless explicitly "false"
 *  - ALLOW_LIVE_BROADCAST is false unless explicitly "true"
 *  - allowlists are empty, which denies everything until configured
 */
function defaultEnv(): Env {
  const proc = (globalThis as { process?: { env?: Env } }).process;
  return proc?.env ?? {};
}

function treasuryAddress(env: Env): string {
  const raw = (env.TREASURY_SOLANA_ADDRESS ?? DEFAULT_TREASURY_SOLANA_ADDRESS).trim();
  if (!isSolanaPublicKey(raw)) {
    throw new Error("TREASURY_SOLANA_ADDRESS must be a base58 32-byte Solana public key");
  }
  return raw;
}

export function loadConfig(env: Env = defaultEnv()): RelayerConfig {
  const chains = list(env.ENABLED_CHAINS ?? "solana,evm", true).filter(
    (c): c is ChainKind => c === "solana" || c === "evm",
  );
  const treasurySolanaAddress = treasuryAddress(env);
  const feePayerPubkey = (env.SOLANA_FEE_PAYER_PUBKEY ?? "").trim();
  if (feePayerPubkey && feePayerPubkey === treasurySolanaAddress) {
    throw new Error("SOLANA_FEE_PAYER_PUBKEY must not equal TREASURY_SOLANA_ADDRESS");
  }
  return {
    dryRun: (env.DRY_RUN ?? "true").trim().toLowerCase() !== "false",
    allowLiveBroadcast: (env.ALLOW_LIVE_BROADCAST ?? "false").trim().toLowerCase() === "true",
    enabledChains: chains,
    treasurySolanaAddress,
    solana: {
      cluster: parseCluster(env.SOLANA_CLUSTER),
      rpcUrl: env.SOLANA_RPC_URL ?? "",
      feePayerPubkey,
      feePayerSecretRef: env.SOLANA_FEE_PAYER_SECRET_REF ?? "SOLANA_FEE_PAYER_SECRET",
      allowedPrograms: list(env.SOLANA_ALLOWED_PROGRAMS),
      maxFeeLamportsPerTx: big(env, "SOLANA_MAX_FEE_LAMPORTS_PER_TX", 100_000n),
      dailyFeeLamportsCap: big(env, "SOLANA_DAILY_FEE_LAMPORTS_CAP", 50_000_000n),
    },
    evm: {
      chainId: int(env, "EVM_CHAIN_ID", 1),
      rpcUrl: env.EVM_RPC_URL ?? "",
      entryPoint: (env.EVM_ENTRYPOINT_ADDRESS ?? "0x0000000071727De22E5E9d8BAf0edAc6f37da032").toLowerCase(),
      paymaster: (env.EVM_PAYMASTER_ADDRESS ?? "").toLowerCase(),
      bundlerUrl: env.EVM_BUNDLER_URL ?? "",
      signerSecretRef: env.EVM_PAYMASTER_SIGNER_SECRET_REF ?? "EVM_PAYMASTER_SIGNER_SECRET",
      allowedTargets: list(env.EVM_ALLOWED_TARGETS, true),
      allowedSelectors: list(env.EVM_ALLOWED_SELECTORS, true),
      allowedDelegates: list(env.EVM_ALLOWED_7702_DELEGATES, true),
      maxGasWeiPerTx: big(env, "EVM_MAX_GAS_WEI_PER_TX", 2_000_000_000_000_000n),
      dailyGasWeiCap: big(env, "EVM_DAILY_GAS_WEI_CAP", 100_000_000_000_000_000n),
    },
    policy: {
      perUserHourlyLimit: int(env, "POLICY_PER_USER_HOURLY_LIMIT", 5),
      perUserDailyLimit: int(env, "POLICY_PER_USER_DAILY_LIMIT", 20),
    },
    reserve: {
      operationsMicro: big(env, "RESERVE_OPERATIONS_MICRO", INITIAL_OPERATIONS_RESERVE_MICRO),
      floorMicro: big(env, "RESERVE_FLOOR_MICRO", 20_000_000n * 1_000_000n),
      lamportPrice: {
        microPrg: big(env, "RESERVE_MICRO_PRG_PER_LAMPORT_NUM", 100n),
        perNativeUnits: nonZero(big(env, "RESERVE_LAMPORTS_PER_PRICE_UNIT", 1n), "RESERVE_LAMPORTS_PER_PRICE_UNIT"),
      },
      weiPrice: {
        microPrg: big(env, "RESERVE_MICRO_PRG_PER_WEI_NUM", 1n),
        // 1 micro-PRG per 2 gwei by default (placeholder).
        perNativeUnits: nonZero(big(env, "RESERVE_WEI_PER_PRICE_UNIT", 2_000_000_000n), "RESERVE_WEI_PER_PRICE_UNIT"),
      },
    },
  };
}
