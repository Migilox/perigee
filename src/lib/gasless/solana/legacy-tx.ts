import { decodeBase58, encodeBase58 } from "./pubkey.ts";
import { signMessage, type SolanaKeypair } from "./keys.ts";
import type { InspectedSolanaTx } from "./fee-payer-relayer.ts";

export interface LegacyInstruction {
  programId: string;
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: Uint8Array;
}

export interface CompiledLegacyTx {
  feePayer: string;
  signers: string[];
  programIds: string[];
  message: Uint8Array;
  signatures: (Uint8Array | null)[];
}

function encodeCompactU16(n: number): number[] {
  const out: number[] = [];
  let rem = n;
  for (;;) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    }
    out.push(elem | 0x80);
  }
  return out;
}

function decodeCompactU16(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let i = offset;
  for (;;) {
    if (i >= bytes.length) throw new Error("truncated compact-u16");
    const b = bytes[i++];
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  return { value, next: i };
}

function pubkeyBytes(value: string): Uint8Array {
  const decoded = decodeBase58(value);
  if (!decoded || decoded.length !== 32) throw new Error(`invalid pubkey ${value}`);
  return decoded;
}

function accountOrder(feePayer: string, instructions: LegacyInstruction[]): { pubkey: string; isSigner: boolean; isWritable: boolean }[] {
  const map = new Map<string, { pubkey: string; isSigner: boolean; isWritable: boolean }>();
  const touch = (pubkey: string, isSigner: boolean, isWritable: boolean) => {
    const prev = map.get(pubkey);
    map.set(pubkey, {
      pubkey,
      isSigner: Boolean(prev?.isSigner || isSigner),
      isWritable: Boolean(prev?.isWritable || isWritable),
    });
  };
  touch(feePayer, true, true);
  for (const ix of instructions) {
    for (const key of ix.keys) touch(key.pubkey, key.isSigner, key.isWritable);
    touch(ix.programId, false, false);
  }
  const all = [...map.values()];
  const rank = (a: { isSigner: boolean; isWritable: boolean }) =>
    a.isSigner && a.isWritable ? 0 : a.isSigner ? 1 : a.isWritable ? 2 : 3;
  all.sort((a, b) => rank(a) - rank(b));
  const fee = all.find((a) => a.pubkey === feePayer);
  if (!fee) throw new Error("fee payer missing");
  return [fee, ...all.filter((a) => a.pubkey !== feePayer)];
}

export function compileLegacyMessage(opts: {
  feePayer: string;
  recentBlockhash: string;
  instructions: LegacyInstruction[];
}): { message: Uint8Array; signers: string[]; programIds: string[] } {
  const accounts = accountOrder(opts.feePayer, opts.instructions);
  const signers = accounts.filter((a) => a.isSigner).map((a) => a.pubkey);
  const numRequiredSignatures = signers.length;
  const numReadonlySigned = accounts.filter((a) => a.isSigner && !a.isWritable).length;
  const numReadonlyUnsigned = accounts.filter((a) => !a.isSigner && !a.isWritable).length;
  const parts: number[] = [numRequiredSignatures, numReadonlySigned, numReadonlyUnsigned];
  parts.push(...encodeCompactU16(accounts.length));
  for (const account of accounts) parts.push(...pubkeyBytes(account.pubkey));
  parts.push(...pubkeyBytes(opts.recentBlockhash));
  parts.push(...encodeCompactU16(opts.instructions.length));
  const indexOf = (pubkey: string) => {
    const i = accounts.findIndex((a) => a.pubkey === pubkey);
    if (i < 0) throw new Error(`missing account ${pubkey}`);
    return i;
  };
  for (const ix of opts.instructions) {
    parts.push(indexOf(ix.programId));
    parts.push(...encodeCompactU16(ix.keys.length));
    for (const key of ix.keys) parts.push(indexOf(key.pubkey));
    parts.push(...encodeCompactU16(ix.data.length));
    parts.push(...ix.data);
  }
  return {
    message: Uint8Array.from(parts),
    signers,
    programIds: opts.instructions.map((ix) => ix.programId),
  };
}

export function serializeLegacyTransaction(message: Uint8Array, signatures: (Uint8Array | null)[]): Uint8Array {
  const parts: number[] = [...encodeCompactU16(signatures.length)];
  for (const sig of signatures) {
    parts.push(...(sig ?? new Uint8Array(64)));
  }
  parts.push(...message);
  return Uint8Array.from(parts);
}

export function decodeLegacyTransaction(serialized: Uint8Array): CompiledLegacyTx {
  let offset = 0;
  const sigLen = decodeCompactU16(serialized, offset);
  offset = sigLen.next;
  const signatures: (Uint8Array | null)[] = [];
  for (let i = 0; i < sigLen.value; i++) {
    const sig = serialized.slice(offset, offset + 64);
    if (sig.length !== 64) throw new Error("truncated signature");
    signatures.push(sig.every((b) => b === 0) ? null : sig);
    offset += 64;
  }
  const message = serialized.slice(offset);
  if (message.length < 3) throw new Error("truncated message");
  const numRequired = message[0];
  let cursor = 3;
  const keyLen = decodeCompactU16(message, cursor);
  cursor = keyLen.next;
  const accounts: string[] = [];
  for (let i = 0; i < keyLen.value; i++) {
    accounts.push(encodeBase58(message.slice(cursor, cursor + 32)));
    cursor += 32;
  }
  cursor += 32; // blockhash
  const ixLen = decodeCompactU16(message, cursor);
  cursor = ixLen.next;
  const programIds: string[] = [];
  for (let i = 0; i < ixLen.value; i++) {
    const programIdIndex = message[cursor++];
    programIds.push(accounts[programIdIndex] ?? "");
    const accLen = decodeCompactU16(message, cursor);
    cursor = accLen.next + accLen.value;
    const dataLen = decodeCompactU16(message, cursor);
    cursor = dataLen.next + dataLen.value;
  }
  return {
    feePayer: accounts[0] ?? "",
    signers: accounts.slice(0, numRequired),
    programIds,
    message,
    signatures,
  };
}

export function inspectSerializedTransaction(serializedTxBase64: string): InspectedSolanaTx {
  const raw = Uint8Array.from(atob(serializedTxBase64), (c) => c.charCodeAt(0));
  const decoded = decodeLegacyTransaction(raw);
  const feeLamports = BigInt(Math.max(1, decoded.signers.length) * 5000);
  return {
    feePayer: decoded.feePayer,
    signers: decoded.signers,
    programIds: decoded.programIds,
    estimatedFeeLamports: feeLamports,
  };
}

export async function signLegacyTransaction(
  compiled: { message: Uint8Array; signers: string[] },
  signers: SolanaKeypair[],
  existing: (Uint8Array | null)[] = [],
  { requireAll = true }: { requireAll?: boolean } = {},
): Promise<Uint8Array> {
  const signatures = compiled.signers.map((_, i) => existing[i] ?? null);
  for (const signer of signers) {
    const idx = compiled.signers.indexOf(signer.publicKey);
    if (idx < 0) throw new Error(`keypair ${signer.publicKey} is not a required signer`);
    signatures[idx] = await signMessage(signer.secretKey, compiled.message);
  }
  if (requireAll && signatures.some((s) => !s)) throw new Error("missing signature");
  return serializeLegacyTransaction(compiled.message, signatures);
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
