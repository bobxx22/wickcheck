import { createHash } from "node:crypto";

import Anthropic from "@anthropic-ai/sdk";

import type { CardFields } from "../check/types";
import { readCard, type ImageMediaType, type ReadResult } from "../extract/read-card";
import { RESERVE_USD, storeFromEnv, type ReadStore } from "./read-store";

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

export interface ReadDeps {
  /** Reads the fields from an image; null when no reader is configured. */
  read: ((image: { base64: string; mediaType: ImageMediaType }) => Promise<ReadResult>) | null;
  /** The reading cache and the limits, shared by every server instance in production. */
  store: ReadStore;
}

export async function readImage(bytes: Uint8Array, client: string, now: number, deps: ReadDeps): Promise<ReadResponse> {
  if (bytes.length > MAX_IMAGE_BYTES) return fail("too_large");
  const mediaType = sniffImage(bytes);
  if (!mediaType) return fail("not_an_image");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const hit = await deps.store.cached(hash, now);
  if (hit) return { ok: true, isPnlCard: hit.isPnlCard, fields: hit.fields, cached: true, readMs: 0 };
  if (!deps.read) return fail("unavailable");
  const gate = await deps.store.take(client, now);
  if (!gate.ok) return fail(gate.reason);

  let result: ReadResult;
  try {
    result = await deps.read({ base64: Buffer.from(bytes).toString("base64"), mediaType });
  } catch {
    // The reservation stays: a reading that ended without a bill is counted at more than any costs.
    await deps.store.settle(gate.ticket, RESERVE_USD, now);
    return fail("unavailable");
  }
  await deps.store.settle(gate.ticket, result.costUsd, now);
  if (!result.ok) return fail(result.reason === "rate_limited" || result.reason === "unavailable" ? "unavailable" : "unreadable");
  await deps.store.save(hash, { isPnlCard: result.isPnlCard, fields: result.fields }, now);
  return { ok: true, isPnlCard: result.isPnlCard, fields: result.fields, cached: false, readMs: result.ms };
}

let shared: ReadDeps | null = null;

/** One reader and store per server instance; the store's counters live in the database. */
export function readDeps(): ReadDeps {
  if (!shared) {
    const key = process.env.CLAUDE_API_KEY;
    // At most one retry, each try cut at 8 s; readCard also ends the whole call at 9 s.
    const client = key ? new Anthropic({ apiKey: key, timeout: 8_000, maxRetries: 1 }) : null;
    shared = { read: client ? (image) => readCard(client, image) : null, store: storeFromEnv() };
  }
  return shared;
}
