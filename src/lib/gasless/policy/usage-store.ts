import type { ChainKind } from "../types.ts";

export interface UsageRecord {
  userId: string;
  chain: ChainKind;
  feeNative: bigint;
  at: number;
}

/**
 * Tracks sponsored usage for rate limits and daily budget caps.
 * InMemoryUsageStore is for dry-runs and tests. In production back this with
 * Cloudflare D1 / KV / Durable Objects so limits hold across isolates.
 */
export interface UsageStore {
  record(r: UsageRecord): void;
  countForUserSince(userId: string, since: number): number;
  spentToday(chain: ChainKind, now: number): bigint;
}

export const utcDayStart = (t: number): number => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

export class InMemoryUsageStore implements UsageStore {
  private readonly rows: UsageRecord[] = [];

  record(r: UsageRecord): void {
    this.rows.push({ ...r });
  }

  countForUserSince(userId: string, since: number): number {
    return this.rows.filter((r) => r.userId === userId && r.at >= since).length;
  }

  spentToday(chain: ChainKind, now: number): bigint {
    const start = utcDayStart(now);
    return this.rows
      .filter((r) => r.chain === chain && r.at >= start && r.at <= now)
      .reduce((sum, r) => sum + r.feeNative, 0n);
  }

  get size(): number {
    return this.rows.length;
  }
}
