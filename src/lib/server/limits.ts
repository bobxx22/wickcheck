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

  /** Whether a request would be allowed now, without counting it. */
  allows(client: string, now: number): boolean {
    return (this.hits.get(client) ?? []).filter((t) => t > now - this.windowMs).length < this.max;
  }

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

/**
 * The network an address belongs to: an IPv4 address itself, and for IPv6 its /64 prefix, since one
 * home line or server holds a whole /64 and could otherwise take a fresh address for every request.
 */
export function networkOf(ip: string): string {
  const bare = ip.replace(/%.*$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(bare);
  if (mapped) return mapped[1]!;
  if (!bare.includes(":")) return bare;
  const [head = "", tail = ""] = bare.split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const groups = bare.includes("::") ? [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back] : front;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, "") || "0")
    .join(":")}::/64`;
}

/** A short key for the client's network: the address itself is never kept. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim() || "local";
  return createHash("sha256")
    .update(`${process.env.IP_HASH_SALT ?? "wickcheck"}:${networkOf(ip)}`)
    .digest("hex")
    .slice(0, 24);
}

/**
 * A request a browser sent from another site's page. Such a page could otherwise make its visitors'
 * browsers spend this site's readings. Tools that send no browser headers are left to the limits.
 */
export function fromAnotherSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== (request.headers.get("host") ?? new URL(request.url).host);
  } catch {
    return true;
  }
}
