import { createHash } from "node:crypto";

/**
 * Limits kept in this server's memory. On a serverless host each instance counts on its own, so
 * these guard against one client hammering a warm instance; the shared counters come with the
 * database.
 */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Counts the request when it is allowed. */
  take(client: string, now: number): boolean {
    const recent = (this.hits.get(client) ?? []).filter((t) => t > now - this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(client, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(client, recent);
    // Forget idle clients now and then, so the map does not grow without end.
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (!v.some((t) => t > now - this.windowMs)) this.hits.delete(k);
    }
    return true;
  }
}

/** Dollars spent per UTC day. */
export class DailyBudget {
  private day = "";
  private spent = 0;

  constructor(private readonly limitUsd: number) {}

  private roll(now: number) {
    const day = new Date(now).toISOString().slice(0, 10);
    if (day !== this.day) {
      this.day = day;
      this.spent = 0;
    }
  }

  available(now: number): boolean {
    this.roll(now);
    return this.spent < this.limitUsd;
  }

  record(now: number, usd: number) {
    this.roll(now);
    this.spent += usd;
  }
}

/** A short key for the client's network address: the address itself is never kept. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim() || "local";
  return createHash("sha256")
    .update(`${process.env.IP_HASH_SALT ?? "wickcheck"}:${ip}`)
    .digest("hex")
    .slice(0, 24);
}
