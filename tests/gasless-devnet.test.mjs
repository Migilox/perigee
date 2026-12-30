import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_TREASURY_SOLANA_ADDRESS, loadConfig } from "../src/lib/gasless/config.ts";
import { DEVNET_GENESIS_HASH, MEMO_PROGRAM_ID, liveBroadcastAllowedOnCluster } from "../src/lib/gasless/solana/cluster.ts";
import { generateSolanaKeypair } from "../src/lib/gasless/solana/keys.ts";
import {
  compileLegacyMessage,
  inspectSerializedTransaction,
  signLegacyTransaction,
  toBase64,
} from "../src/lib/gasless/solana/legacy-tx.ts";
import { decodeBase58, encodeBase58 } from "../src/lib/gasless/solana/pubkey.ts";
import { DevnetSolanaBroadcaster } from "../src/lib/gasless/solana/devnet-broadcaster.ts";

test("base58 roundtrip preserves the treasury public key", () => {
  const decoded = decodeBase58(DEFAULT_TREASURY_SOLANA_ADDRESS);
  assert.equal(decoded.length, 32);
  assert.equal(encodeBase58(decoded), DEFAULT_TREASURY_SOLANA_ADDRESS);
});

test("live broadcast is allowed only on the devnet cluster label", () => {
  assert.equal(liveBroadcastAllowedOnCluster("devnet"), true);
  assert.equal(liveBroadcastAllowedOnCluster("mainnet-beta"), false);
  assert.equal(liveBroadcastAllowedOnCluster("testnet"), false);
  assert.equal(liveBroadcastAllowedOnCluster(""), false);
});

test("legacy memo tx can be compiled, partially signed, and inspected offline", async () => {
  const feePayer = await generateSolanaKeypair();
  const player = await generateSolanaKeypair();
  assert.notEqual(feePayer.publicKey, DEFAULT_TREASURY_SOLANA_ADDRESS);
  const compiled = compileLegacyMessage({
    feePayer: feePayer.publicKey,
    recentBlockhash: "11111111111111111111111111111111",
    instructions: [
      {
        programId: MEMO_PROGRAM_ID,
        keys: [{ pubkey: player.publicKey, isSigner: true, isWritable: false }],
        data: new TextEncoder().encode("Perigee gasless devnet test"),
      },
    ],
  });
  const partial = await signLegacyTransaction(compiled, [player], compiled.signers.map(() => null), { requireAll: false });
  const inspected = inspectSerializedTransaction(toBase64(partial));
  assert.equal(inspected.feePayer, feePayer.publicKey);
  assert.ok(inspected.signers.includes(player.publicKey));
  assert.deepEqual(inspected.programIds, [MEMO_PROGRAM_ID]);
  assert.equal(inspected.estimatedFeeLamports, 10_000n);
});

test("devnet broadcaster refuses a non-devnet genesis hash without submitting", async () => {
  const feePayer = await generateSolanaKeypair();
  const config = loadConfig({
    DRY_RUN: "false",
    ALLOW_LIVE_BROADCAST: "true",
    SOLANA_CLUSTER: "devnet",
    SOLANA_RPC_URL: "https://api.devnet.solana.com",
    SOLANA_FEE_PAYER_PUBKEY: feePayer.publicKey,
  });
  let sent = 0;
  const broadcaster = new DevnetSolanaBroadcaster({
    config,
    feePayerSecret: JSON.stringify([...feePayer.secretKey]),
    rpc: {
      async call(method) {
        if (method === "getGenesisHash") return "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
        sent += 1;
        throw new Error(`unexpected RPC ${method}`);
      },
    },
  });
  await assert.rejects(
    () =>
      broadcaster.submit(
        {
          chain: "solana",
          mode: "solana-fee-payer",
          userId: "u",
          userWallet: "u",
          serializedTxBase64: "AQ==",
          instructions: [],
          signers: [],
          estimatedFeeLamports: 5000n,
        },
        {},
      ),
    /genesis hash is not Solana devnet/,
  );
  assert.equal(sent, 0);
  assert.equal(DEVNET_GENESIS_HASH, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
});
