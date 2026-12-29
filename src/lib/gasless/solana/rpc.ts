export type FetchLike = typeof fetch;

export interface RpcClient {
  call<T>(method: string, params?: unknown[]): Promise<T>;
}

export function createRpcClient(rpcUrl: string, fetchImpl: FetchLike = fetch): RpcClient {
  return {
    async call<T>(method: string, params: unknown[] = []): Promise<T> {
      const res = await fetchImpl(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (!res.ok) throw new Error(`RPC ${method} HTTP ${res.status}`);
      const body = (await res.json()) as { result?: T; error?: { message?: string } };
      if (body.error) throw new Error(`RPC ${method}: ${body.error.message ?? "error"}`);
      return body.result as T;
    },
  };
}

export async function getGenesisHash(rpc: RpcClient): Promise<string> {
  return rpc.call<string>("getGenesisHash");
}

export async function getBalanceLamports(rpc: RpcClient, pubkey: string): Promise<bigint> {
  const result = await rpc.call<{ value: number }>("getBalance", [pubkey]);
  return BigInt(result.value);
}

export async function getLatestBlockhash(rpc: RpcClient): Promise<string> {
  const result = await rpc.call<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  return result.value.blockhash;
}

export async function requestAirdrop(rpc: RpcClient, pubkey: string, lamports: number): Promise<string> {
  return rpc.call<string>("requestAirdrop", [pubkey, lamports]);
}

export async function sendRawTransaction(rpc: RpcClient, serializedBase64: string): Promise<string> {
  return rpc.call<string>("sendTransaction", [serializedBase64, { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed" }]);
}

export async function confirmSignature(rpc: RpcClient, signature: string, timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const result = await rpc.call<{ value: ({ confirmationStatus?: string; err?: unknown } | null)[] }>("getSignatureStatuses", [
      [signature],
      { searchTransactionHistory: true },
    ]);
    const status = result.value[0];
    if (status?.err) throw new Error(`transaction failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`timed out confirming ${signature}`);
}

export async function getFeeForSignature(rpc: RpcClient, signature: string): Promise<bigint> {
  const tx = await rpc.call<{ meta?: { fee?: number } } | null>("getTransaction", [
    signature,
    { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 },
  ]);
  return BigInt(tx?.meta?.fee ?? 0);
}
