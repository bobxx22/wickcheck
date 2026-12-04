import { describe, expect, it } from "vitest";

import { EMPTY_CARD } from "../check/types";
import type { ReadResult } from "../extract/read-card";
import { DailyBudget, RateLimiter } from "./limits";
import { MAX_IMAGE_BYTES, readImage, sniffImage, type ReadDeps } from "./read-image";

const NOW = Date.UTC(2026, 11, 5, 12);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
const WEBP = new Uint8Array([..."RIFF"].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [..."WEBP"].map((c) => c.charCodeAt(0))));
const ok: ReadResult = { ok: true, isPnlCard: true, fields: { ...EMPTY_CARD, symbol: "SOLUSDT" }, usage: { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 }, costUsd: 0.0003, ms: 900, model: "m" };

function deps(result: ReadResult = ok, over: Partial<ReadDeps> = {}) {
  const calls: string[] = [];
  const d: ReadDeps = {
    read: async (image) => {
      calls.push(image.mediaType);
      return result;
    },
    cache: new Map(),
    perClient: new RateLimiter(2, 3_600_000),
    perMinute: new RateLimiter(100, 60_000),
    budget: new DailyBudget(1),
    ...over,
  };
  return { d, calls };
}

/** A different image each time, so no reading comes from memory. */
const png = (n: number) => new Uint8Array([...PNG, n & 255, n >> 8]);

describe("sniffImage", () => {
  it("trusts the bytes, not the name", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(WEBP)).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("GIF89a...."))).toBe("image/gif");
    expect(sniffImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniffImage(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeNull();
  });
});

describe("readImage", () => {
  it("reads a screenshot and serves the same image from memory next time", async () => {
    const { d, calls } = deps();
    const first = await readImage(PNG, "a", NOW, d);
    expect(first).toMatchObject({ ok: true, cached: false, fields: { symbol: "SOLUSDT" } });
    const again = await readImage(PNG, "b", NOW + 1000, d);
    expect(again).toMatchObject({ ok: true, cached: true });
    expect(calls).toEqual(["image/png"]);
  });

  it("refuses what is not an image, or too large, before any reading", async () => {
    const { d, calls } = deps();
    expect(await readImage(new TextEncoder().encode("hello"), "a", NOW, d)).toMatchObject({ ok: false, code: "not_an_image" });
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set(JPEG);
    expect(await readImage(big, "a", NOW, d)).toMatchObject({ ok: false, code: "too_large" });
    expect(calls).toEqual([]);
  });

  it("limits readings per network, but not cached ones", async () => {
    const { d } = deps();
    await readImage(PNG, "a", NOW, d);
    await readImage(JPEG, "a", NOW, d);
    expect(await readImage(WEBP, "a", NOW, d)).toMatchObject({ ok: false, code: "rate_limited" });
    expect(await readImage(PNG, "a", NOW, d)).toMatchObject({ ok: true, cached: true });
    expect(await readImage(WEBP, "b", NOW, d)).toMatchObject({ ok: true });
  });

  it("pauses when the day's budget is spent, and resumes the next day", async () => {
    const { d } = deps({ ...ok, costUsd: 2 }, { perClient: new RateLimiter(100, 3_600_000) });
    await readImage(PNG, "a", NOW, d);
    expect(await readImage(JPEG, "a", NOW, d)).toMatchObject({ ok: false, code: "paused" });
    expect(await readImage(JPEG, "a", NOW + 86_400_000, d)).toMatchObject({ ok: true });
  });

  it("caps readings per minute for everyone, without counting clients turned away", async () => {
    const { d } = deps(ok, { perClient: new RateLimiter(1, 3_600_000), perMinute: new RateLimiter(3, 60_000) });
    // One network over its own limit does not use up the shared minute.
    await readImage(png(1), "a", NOW, d);
    for (let i = 2; i < 10; i++) expect(await readImage(png(i), "a", NOW, d)).toMatchObject({ code: "rate_limited" });
    expect(await readImage(png(20), "b", NOW, d)).toMatchObject({ ok: true });
    expect(await readImage(png(21), "c", NOW, d)).toMatchObject({ ok: true });
    expect(await readImage(png(22), "d", NOW, d)).toMatchObject({ ok: false, code: "busy" });
    expect(await readImage(png(23), "d", NOW + 61_000, d)).toMatchObject({ ok: true });
  });

  it("counts a reading that failed without an answer toward the day's budget", async () => {
    const budget = new DailyBudget(0.005);
    const d: ReadDeps = {
      read: async () => {
        throw new Error("parser blew up");
      },
      cache: new Map(),
      perClient: new RateLimiter(100, 3_600_000),
      perMinute: new RateLimiter(100, 60_000),
      budget,
    };
    for (let i = 0; i < 3; i++) expect(await readImage(png(i), "a", NOW, d)).toMatchObject({ ok: false, code: "unavailable" });
    expect(await readImage(png(9), "a", NOW, d)).toMatchObject({ ok: false, code: "paused" });
  });

  it("asks for manual entry when the image cannot be read or no reader is set up", async () => {
    const refused: ReadResult = { ok: false, reason: "refused", message: "x", costUsd: 0.0001, ms: 10 };
    expect(await readImage(PNG, "a", NOW, deps(refused).d)).toMatchObject({ ok: false, code: "unreadable" });
    expect(await readImage(PNG, "a", NOW, deps(ok, { read: null }).d)).toMatchObject({ ok: false, code: "unavailable" });
  });
});
