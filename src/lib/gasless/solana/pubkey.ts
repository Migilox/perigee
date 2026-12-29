/** Bitcoin/Solana base58 alphabet. */
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decode a base58 string. Returns null when the input contains invalid characters. */
export function decodeBase58(value: string): Uint8Array | null {
  if (!value) return null;
  let n = 0n;
  for (const ch of value) {
    const i = BASE58.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let pad = 0;
  for (const ch of value) {
    if (ch === "1") pad += 1;
    else break;
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.push(Number(n & 0xffn));
    n >>= 8n;
  }
  bytes.reverse();
  const out = new Uint8Array(pad + bytes.length);
  out.set(bytes, pad);
  return out;
}

/** Encode bytes as base58. */
export function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let n = 0n;
  for (const b of bytes) n = (n << 8n) + BigInt(b);
  let out = "";
  while (n > 0n) {
    const rem = Number(n % 58n);
    n /= 58n;
    out = BASE58[rem] + out;
  }
  for (const b of bytes) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}

/** True when `value` is a base58-encoded 32-byte Solana public key. */
export function isSolanaPublicKey(value: string): boolean {
  const decoded = decodeBase58(value.trim());
  return decoded !== null && decoded.length === 32;
}
