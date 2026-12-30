import type { RelayerConfig } from "../config.ts";
import type { LiveBroadcaster } from "../relayer.ts";
import type { SponsorRequest } from "../types.ts";
import { DEVNET_GENESIS_HASH, liveBroadcastAllowedOnCluster } from "./cluster.ts";
import { keypairFromSecretKey, parseSecretKey } from "./keys.ts";
import { decodeLegacyTransaction, fromBase64, signLegacyTransaction, toBase64 } from "./legacy-tx.ts";
import {
  confirmSignature,
  createRpcClient,
  getFeeForSignature,
  getGenesisHash,
  sendRawTransaction,
  type RpcClient,
} from "./rpc.ts";

export interface DevnetBroadcasterOptions {
  config: RelayerConfig;
  /** Fee-payer secret from env/secret store. Never logged. */
  feePayerSecret: string;
  rpc?: RpcClient;
}

/**
 * Live Solana broadcaster that refuses every cluster except devnet.
 * A genesis-hash check against the RPC prevents a mislabeled mainnet endpoint.
 */
export class DevnetSolanaBroadcaster implements LiveBroadcaster {
  private readonly config: RelayerConfig;
  private readonly feePayerSecret: string;
  private readonly rpc: RpcClient;

  constructor(opts: DevnetBroadcasterOptions) {
    this.config = opts.config;
    this.feePayerSecret = opts.feePayerSecret;
    this.rpc = opts.rpc ?? createRpcClient(opts.config.solana.rpcUrl);
  }

  async submit(req: SponsorRequest, _plan: Record<string, unknown>): Promise<{ txRef: string; actualFeeNative: bigint }> {
    if (req.chain !== "solana") throw new Error("DevnetSolanaBroadcaster only submits Solana transactions");
    if (!liveBroadcastAllowedOnCluster(this.config.solana.cluster)) {
      throw new Error("live broadcast refused: SOLANA_CLUSTER must be devnet");
    }
    if (!this.config.solana.rpcUrl) throw new Error("SOLANA_RPC_URL is required for devnet broadcast");
    const genesis = await getGenesisHash(this.rpc);
    if (genesis !== DEVNET_GENESIS_HASH) {
      throw new Error(`live broadcast refused: RPC genesis hash is not Solana devnet`);
    }
    const feePayer = keypairFromSecretKey(parseSecretKey(this.feePayerSecret));
    if (feePayer.publicKey !== this.config.solana.feePayerPubkey) {
      throw new Error("fee-payer secret does not match SOLANA_FEE_PAYER_PUBKEY");
    }
    if (feePayer.publicKey === this.config.treasurySolanaAddress) {
      throw new Error("fee-payer must not equal TREASURY_SOLANA_ADDRESS");
    }
    const decoded = decodeLegacyTransaction(fromBase64(req.serializedTxBase64));
    if (decoded.feePayer !== feePayer.publicKey) {
      throw new Error("transaction fee payer does not match the configured fee-payer");
    }
    const signed = await signLegacyTransaction(
      { message: decoded.message, signers: decoded.signers },
      [feePayer],
      decoded.signatures,
    );
    const signature = await sendRawTransaction(this.rpc, toBase64(signed));
    await confirmSignature(this.rpc, signature);
    const fee = await getFeeForSignature(this.rpc, signature);
    return { txRef: signature, actualFeeNative: fee > 0n ? fee : req.estimatedFeeLamports };
  }
}
