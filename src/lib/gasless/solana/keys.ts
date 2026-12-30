import { decodeBase58, encodeBase58 } from "./pubkey.ts";

const PKCS8_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

export interface SolanaKeypair {
  publicKey: string;
  /** 64-byte Solana secret key: 32-byte seed + 32-byte public key. */
  secretKey: Uint8Array;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function asBufferSource(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function importSeed(seed: Uint8Array): Promise<CryptoKey> {
  const pkcs8 = concat(PKCS8_PREFIX, seed);
  return crypto.subtle.importKey("pkcs8", asBufferSource(pkcs8), { name: "Ed25519" }, false, ["sign"]);
}

export async function generateSolanaKeypair(): Promise<SolanaKeypair> {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKeyBytes = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const seed = pkcs8.slice(pkcs8.length - 32);
  return { publicKey: encodeBase58(publicKeyBytes), secretKey: concat(seed, publicKeyBytes) };
}

export function keypairFromSecretKey(secretKey: Uint8Array): SolanaKeypair {
  if (secretKey.length !== 64) throw new Error("Solana secret key must be 64 bytes");
  return { publicKey: encodeBase58(secretKey.slice(32)), secretKey };
}

export function parseSecretKey(raw: string): Uint8Array {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    const arr = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(arr) || arr.length !== 64 || arr.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      throw new Error("secret key JSON must be an array of 64 bytes");
    }
    return Uint8Array.from(arr as number[]);
  }
  const decoded = decodeBase58(trimmed);
  if (!decoded || decoded.length !== 64) throw new Error("secret key must be base58 or a 64-byte JSON array");
  return decoded;
}

export async function signMessage(secretKey: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const key = await importSeed(secretKey.slice(0, 32));
  return new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, asBufferSource(message)));
}

export function secretKeyJson(secretKey: Uint8Array): string {
  return JSON.stringify([...secretKey]);
}
