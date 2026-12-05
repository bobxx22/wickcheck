import type { CardFields } from "../check/types";
import { DailyBudget, RateLimiter } from "./limits";

/** How much reading the site allows. */
export interface ReadLimits {
  /** Readings per client network per hour. */
  perHour: number;
  /** Readings per minute for everyone together. */
  perMinute: number;
  /** Dollars per UTC day. */
  dailyUsd: number;
  /** Dollars in all. */
  totalUsd: number;
}

export type Refusal = "rate_limited" | "busy" | "paused";

/** What a reading found. Only the card's fields are kept, never the image. */
export interface StoredRead {
  isPnlCard: boolean;
  fields: CardFields;
}

/** A reading reserved before it runs, settled with what it cost. */
export interface Ticket {
  where: "db" | "memory";
  id: number;
}

export type Take = { ok: true; ticket: Ticket } | { ok: false; reason: Refusal };

/**
 * The reading cache and the counters behind the limits. On a serverless host they must be shared
 * by every instance, so in production they live in the database; memory serves local runs and
 * stands in when the database does not answer.
 */
export interface ReadStore {
  cached(hash: string, now: number): Promise<StoredRead | null>;
  save(hash: string, read: StoredRead, now: number): Promise<void>;
  /** Reserve one reading for a client, or say why not. A refused request counts nowhere. */
  take(client: string, now: number): Promise<Take>;
  settle(ticket: Ticket, costUsd: number, now: number): Promise<void>;
}

/**
 * Counted when a reading is reserved, and kept when it ends without saying what it cost: more
 * than any one reading has cost (about $0.0003).
 */
export const RESERVE_USD = 0.002;
const CACHE_TTL_MS = 24 * 3_600_000;
const CACHE_SIZE = 500;

export class MemoryReadStore implements ReadStore {
  private readonly cache = new Map<string, StoredRead & { at: number }>();
  private readonly perClient: RateLimiter;
  private readonly perMinute: RateLimiter;
  private readonly daily: DailyBudget;
  private total = 0;
  private next = 1;

  constructor(private readonly limits: ReadLimits) {
    this.perClient = new RateLimiter(limits.perHour, 3_600_000);
    this.perMinute = new RateLimiter(limits.perMinute, 60_000);
    this.daily = new DailyBudget(limits.dailyUsd);
  }

  async cached(hash: string, now: number): Promise<StoredRead | null> {
    const hit = this.cache.get(hash);
    return hit && hit.at > now - CACHE_TTL_MS ? { isPnlCard: hit.isPnlCard, fields: hit.fields } : null;
  }

  async save(hash: string, read: StoredRead, now: number): Promise<void> {
    this.cache.delete(hash);
    this.cache.set(hash, { ...read, at: now });
    if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
  }

  async take(client: string, now: number): Promise<Take> {
    if (this.total >= this.limits.totalUsd || !this.daily.available(now)) return { ok: false, reason: "paused" };
    // Neither limit spends the other's room: a busy minute leaves the client's hour alone, and a
    // client turned away does not use up everyone's minute.
    if (!this.perMinute.allows("everyone", now)) return { ok: false, reason: "busy" };
    if (!this.perClient.take(client, now)) return { ok: false, reason: "rate_limited" };
    this.perMinute.take("everyone", now);
    this.daily.record(now, RESERVE_USD);
    this.total += RESERVE_USD;
    return { ok: true, ticket: { where: "memory", id: this.next++ } };
  }

  async settle(_ticket: Ticket, costUsd: number, now: number): Promise<void> {
    this.daily.record(now, costUsd - RESERVE_USD);
    this.total += costUsd - RESERVE_USD;
  }
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/**
 * The store in Supabase. Every call goes through a database function that only the server's
 * secret key may run (supabase/schema.sql); the gate is one function under a lock, so two
 * instances can never both take the last reading. When the database does not answer, memory
 * keeps the site going with its own limits.
 */
export class SupabaseReadStore implements ReadStore {
  constructor(
    private readonly url: string,
    private readonly key: string,
    private readonly limits: ReadLimits,
    private readonly fallback: ReadStore,
    private readonly fetchFn: FetchLike = fetch,
  ) {}

  private async rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const headers: Record<string, string> = { apikey: this.key, "content-type": "application/json" };
    // A legacy service key is a JWT and also goes in Authorization; a new secret key goes in apikey only.
    if (this.key.startsWith("eyJ")) headers.authorization = `Bearer ${this.key}`;
    const res = await this.fetchFn(`${this.url.replace(/\/+$/, "")}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) throw new Error(`Supabase ${name}: ${res.status}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  private warn(what: string, err: unknown) {
    // No client key, image or field goes into the log: only what failed.
    console.warn(`Read store: ${what} fell back to memory (${err instanceof Error ? err.message : "error"})`);
  }

  async cached(hash: string, now: number): Promise<StoredRead | null> {
    try {
      const rows = await this.rpc<{ is_pnl_card: boolean; fields: CardFields }[]>("cached_read", { p_hash: hash, p_max_age_hours: 24 });
      const row = rows?.[0];
      return row ? { isPnlCard: row.is_pnl_card, fields: row.fields } : null;
    } catch (err) {
      this.warn("cached_read", err);
      return this.fallback.cached(hash, now);
    }
  }

  async save(hash: string, read: StoredRead, now: number): Promise<void> {
    try {
      await this.rpc("save_read", { p_hash: hash, p_is_pnl_card: read.isPnlCard, p_fields: read.fields });
    } catch (err) {
      this.warn("save_read", err);
      await this.fallback.save(hash, read, now);
    }
  }

  async take(client: string, now: number): Promise<Take> {
    try {
      const rows = await this.rpc<{ allowed: boolean; reason: Refusal | null; event_id: number | null }[]>("take_read", {
        p_client: client,
        p_per_hour: this.limits.perHour,
        p_per_minute: this.limits.perMinute,
        p_daily_usd: this.limits.dailyUsd,
        p_total_usd: this.limits.totalUsd,
        p_reserve_usd: RESERVE_USD,
      });
      const row = rows?.[0];
      if (!row) throw new Error("Supabase take_read: no row");
      if (row.allowed && row.event_id != null) return { ok: true, ticket: { where: "db", id: row.event_id } };
      return { ok: false, reason: row.reason ?? "paused" };
    } catch (err) {
      this.warn("take_read", err);
      return this.fallback.take(client, now);
    }
  }

  async settle(ticket: Ticket, costUsd: number, now: number): Promise<void> {
    if (ticket.where === "memory") return this.fallback.settle(ticket, costUsd, now);
    try {
      await this.rpc("settle_read", { p_id: ticket.id, p_cost_usd: costUsd });
    } catch (err) {
      // The reservation stays counted: more than the reading cost, never less.
      this.warn("settle_read", err);
    }
  }
}

/** The limits from the environment, with the defaults the owner agreed to start with. */
export function limitsFromEnv(env: Record<string, string | undefined> = process.env): ReadLimits {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  return { perHour: 20, perMinute: 60, dailyUsd: num(env.AI_BUDGET_DAILY_USD, 3), totalUsd: num(env.AI_BUDGET_TOTAL_USD, 60) };
}

/** The database store when the server has its address and key, memory otherwise. */
export function storeFromEnv(env: Record<string, string | undefined> = process.env): ReadStore {
  const limits = limitsFromEnv(env);
  const memory = new MemoryReadStore(limits);
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? new SupabaseReadStore(url, key, limits, memory) : memory;
}
