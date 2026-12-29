/** Solana cluster selection for the fee-payer relayer. Live broadcast is devnet-only. */

export type SolanaCluster = "devnet" | "testnet" | "mainnet-beta" | "";

export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const TESTNET_GENESIS_HASH = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
export const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const DEVNET_RPC_URL = "https://api.devnet.solana.com";
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

export function parseCluster(value: string | undefined): SolanaCluster {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "devnet" || v === "testnet" || v === "mainnet-beta" || v === "mainnet") {
    return v === "mainnet" ? "mainnet-beta" : v;
  }
  return "";
}

export function isDevnetCluster(cluster: SolanaCluster): boolean {
  return cluster === "devnet";
}

export function genesisHashForCluster(cluster: SolanaCluster): string {
  if (cluster === "devnet") return DEVNET_GENESIS_HASH;
  if (cluster === "testnet") return TESTNET_GENESIS_HASH;
  if (cluster === "mainnet-beta") return MAINNET_GENESIS_HASH;
  return "";
}

/** Live signing/broadcast is allowed only for an explicit devnet cluster. */
export function liveBroadcastAllowedOnCluster(cluster: SolanaCluster): boolean {
  return isDevnetCluster(cluster);
}
