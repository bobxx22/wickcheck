import { describe, expect, it, vi } from "vitest";

import { EMPTY_CARD } from "../check/types";
import { MemoryReadStore, RESERVE_USD, storeFromEnv, SupabaseReadStore, type ReadLimits } from "./read-store";

const NOW = Date.UTC(2026, 11, 6, 12);
const LIMITS: ReadLimits = { perHour: 20, perMinute: 60, dailyUsd: 3, totalUsd: 60 };
const URL = "https://example.supabase.co";

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A database that answers each function with what `answer` gives, and records the calls. */
function db(answer: (name: string, body: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({ url, headers: init.headers as Record<string, string>, body });
    const name = url.split("/rpc/")[1]!;
    const out = answer(name, body);
    if (out instanceof Response) return out;
    return new Response(out === undefined ? "" : JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchFn };
}

describe("SupabaseReadStore", () => {
  it("reserves a reading through the database and settles it with the real cost", async () => {
    const { calls, fetchFn } = db((name) => (name === "take_read" ? [{ allowed: true, reason: null, event_id: 42 }] : undefined));
    const store = new SupabaseReadStore(`${URL}/`, "sb_secret_abc", LIMITS, new MemoryReadStore(LIMITS), fetchFn);
    const take = await store.take("client-key", NOW);
    expect(take).toEqual({ ok: true, ticket: { where: "db", id: 42 } });
    await store.settle({ where: "db", id: 42 }, 0.0003, NOW);
    expect(calls.map((c) => c.url)).toEqual([`${URL}/rest/v1/rpc/take_read`, `${URL}/rest/v1/rpc/settle_read`]);
    expect(calls[0]!.body).toEqual({ p_client: "client-key", p_per_hour: 20, p_per_minute: 60, p_daily_usd: 3, p_total_usd: 60, p_reserve_usd: RESERVE_USD });
    expect(calls[1]!.body).toEqual({ p_id: 42, p_cost_usd: 0.0003 });
    // A new secret key goes in apikey only; it is not a JWT.
    expect(calls[0]!.headers.apikey).toBe("sb_secret_abc");
    expect(calls[0]!.headers.authorization).toBeUndefined();
  });

  it("sends a legacy service key as a bearer token too", async () => {
    const { calls, fetchFn } = db(() => [{ allowed: false, reason: "busy", event_id: null }]);
    const store = new SupabaseReadStore(URL, "eyJhbGciOi.test.key", LIMITS, new MemoryReadStore(LIMITS), fetchFn);
    expect(await store.take("c", NOW)).toEqual({ ok: false, reason: "busy" });
    expect(calls[0]!.headers.authorization).toBe("Bearer eyJhbGciOi.test.key");
  });

  it("reads and saves the cache by the image's hash, fields only", async () => {
    const fields = { ...EMPTY_CARD, symbol: "SOLUSDT" };
    const { calls, fetchFn } = db((name) => (name === "cached_read" ? [{ is_pnl_card: true, fields }] : undefined));
    const store = new SupabaseReadStore(URL, "sb_secret_abc", LIMITS, new MemoryReadStore(LIMITS), fetchFn);
    expect(await store.cached("h1", NOW)).toEqual({ isPnlCard: true, fields });
    await store.save("h2", { isPnlCard: false, fields: EMPTY_CARD }, NOW);
    expect(calls[0]!.body).toEqual({ p_hash: "h1", p_max_age_hours: 24 });
    expect(calls[1]!.body).toEqual({ p_hash: "h2", p_is_pnl_card: false, p_fields: EMPTY_CARD });
  });

  it("keeps the site going on memory's limits when the database does not answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fetchFn } = db(() => new Response("down", { status: 503 }));
    const memory = new MemoryReadStore({ ...LIMITS, perHour: 1 });
    const store = new SupabaseReadStore(URL, "sb_secret_abc", LIMITS, memory, fetchFn);
    const first = await store.take("c", NOW);
    expect(first).toMatchObject({ ok: true, ticket: { where: "memory" } });
    expect(await store.take("c", NOW)).toEqual({ ok: false, reason: "rate_limited" });
    expect(await store.cached("h", NOW)).toBeNull();
    // A ticket from memory is settled in memory, without a database call.
    if (first.ok) await store.settle(first.ticket, 0.0003, NOW);
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0]![0])).not.toMatch(/sb_secret|client/);
    warn.mockRestore();
  });
});

describe("storeFromEnv", () => {
  it("uses the database only when the server has its address and key", () => {
    expect(storeFromEnv({})).toBeInstanceOf(MemoryReadStore);
    expect(storeFromEnv({ SUPABASE_URL: URL })).toBeInstanceOf(MemoryReadStore);
    expect(storeFromEnv({ SUPABASE_URL: URL, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_abc" })).toBeInstanceOf(SupabaseReadStore);
  });
});
