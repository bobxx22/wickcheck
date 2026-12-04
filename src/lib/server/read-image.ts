import { createHash } from "node:crypto";

import Anthropic from "@anthropic-ai/sdk";

import type { CardFields } from "../check/types";
import { readCard, type ImageMediaType, type ReadResult } from "../extract/read-card";
import { DailyBudget, RateLimiter } from "./limits";

/** After the browser's resize a card is 100-400 KB; a request to a serverless function stops at 4.5 MB. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** The type the file's own first bytes show, whatever its name or the browser said. */
export function sniffImage(bytes: Uint8Array): ImageMediaType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => bytes[i] === v)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a")) return "image/gif";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export type ReadFailure = "too_large" | "not_an_image" | "rate_limited" | "busy" | "paused" | "unreadable" | "unavailable";

export type ReadResponse =
  | { ok: true; isPnlCard: boolean; fields: CardFields; cached: boolean; readMs: number }
  | { ok: false; code: ReadFailure; error: string };

export const READ_STATUS: Record<ReadFailure, number> = {
  too_large: 413,
  not_an_image: 415,
  rate_limited: 429,
  busy: 429,
  paused: 503,
  unreadable: 422,
  unavailable: 503,
};

const MESSAGES: Record<ReadFailure, string> = {
  too_large: "The image is larger than 4 MB.",
  not_an_image: "This file is not a PNG, JPEG, WebP or GIF image.",
  rate_limited: "Too many screenshots from your network in the last hour. Enter the numbers by hand, or try again later.",
  busy: "Too many screenshots are being read right now. Try again in a minute, or enter the numbers by hand.",
  paused: "Reading screenshots is paused for today. Enter the numbers by hand.",
  unreadable: "The screenshot could not be read. Enter the numbers by hand.",
  unavailable: "Reading screenshots is not available right now. Enter the numbers by hand.",
};

const fail = (code: ReadFailure): ReadResponse => ({ ok: false, code, error: MESSAGES[code] });

interface Cached {
  isPnlCard: boolean;
  fields: CardFields;
  at: number;
}

export interface ReadDeps {
  /** Reads the fields from an image; null when no reader is configured. */
  read: ((image: { base64: string; mediaType: ImageMediaType }) => Promise<ReadResult>) | null;
  /** Fields already read, by the image's hash. Only fields are kept, never the image. */
  cache: Map<string, Cached>;
  perClient: RateLimiter;
  /** Readings per minute for everyone together: no swarm of networks can drain the day at once. */
  perMinute: RateLimiter;
  budget: DailyBudget;
}

const CACHE_TTL_MS = 24 * 3_600_000;
const CACHE_SIZE = 500;
/** Charged when a reading ends without saying what it cost: more than one reading ever costs. */
const UNKNOWN_COST_USD = 0.002;

export async function readImage(bytes: Uint8Array, client: string, now: number, deps: ReadDeps): Promise<ReadResponse> {
  if (bytes.length > MAX_IMAGE_BYTES) return fail("too_large");
  const mediaType = sniffImage(bytes);
  if (!mediaType) return fail("not_an_image");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const hit = deps.cache.get(hash);
  if (hit && hit.at > now - CACHE_TTL_MS) return { ok: true, isPnlCard: hit.isPnlCard, fields: hit.fields, cached: true, readMs: 0 };
  if (!deps.read) return fail("unavailable");
  if (!deps.budget.available(now)) return fail("paused");
  // Neither limit spends the other's room: a busy minute leaves the client's hour alone, and a
  // client turned away does not use up everyone's minute.
  if (!deps.perMinute.allows("everyone", now)) return fail("busy");
  if (!deps.perClient.take(client, now)) return fail("rate_limited");
  deps.perMinute.take("everyone", now);

  let result: ReadResult;
  try {
    result = await deps.read({ base64: Buffer.from(bytes).toString("base64"), mediaType });
  } catch {
    deps.budget.record(now, UNKNOWN_COST_USD);
    return fail("unavailable");
  }
  deps.budget.record(now, result.costUsd);
  if (!result.ok) return fail(result.reason === "rate_limited" || result.reason === "unavailable" ? "unavailable" : "unreadable");
  deps.cache.delete(hash);
  deps.cache.set(hash, { isPnlCard: result.isPnlCard, fields: result.fields, at: now });
  if (deps.cache.size > CACHE_SIZE) deps.cache.delete(deps.cache.keys().next().value!);
  return { ok: true, isPnlCard: result.isPnlCard, fields: result.fields, cached: false, readMs: result.ms };
}

let shared: ReadDeps | null = null;

/** One reader, cache and set of limits per server instance. */
export function readDeps(): ReadDeps {
  if (!shared) {
    const key = process.env.CLAUDE_API_KEY;
    // At most one retry, each try cut at 8 s; readCard also ends the whole call at 9 s.
    const client = key ? new Anthropic({ apiKey: key, timeout: 8_000, maxRetries: 1 }) : null;
    const daily = Number(process.env.AI_BUDGET_DAILY_USD);
    shared = {
      read: client ? (image) => readCard(client, image) : null,
      cache: new Map(),
      perClient: new RateLimiter(20, 3_600_000),
      perMinute: new RateLimiter(60, 60_000),
      budget: new DailyBudget(Number.isFinite(daily) && daily > 0 ? daily : 3),
    };
  }
  return shared;
}
