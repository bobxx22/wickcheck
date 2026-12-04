/**
 * Runs the checks for a card on the server: fetches the market data it needs and returns the
 * report. Keys come from the environment and never leave the server.
 */
import * as z from "zod/v4";

import { runChecks } from "../check/run";
import type { CardFields, CheckReport, CoinChoice } from "../check/types";
import { CoinGeckoClient } from "../market-data/coingecko";
import { gatherMarketData } from "../market-data/gather";
import { MemoryCache, type Cache } from "../market-data/http";
import { VenueClient } from "../market-data/venues";

const text = z.string().trim().max(64).nullable();

export const CardFieldsSchema = z.object({
  platform: text,
  symbol: text,
  side: z.enum(["long", "short"]).nullable(),
  leverage: text,
  marginMode: z.enum(["cross", "isolated"]).nullable(),
  entryPrice: text,
  exitPrice: text,
  exitPriceLabel: z.enum(["mark", "last", "current", "close", "index", "other"]).nullable(),
  pnlPercent: text,
  pnlAmount: text,
  pnlCurrency: text,
  positionSize: text,
  margin: text,
  liquidationPrice: text,
  positionStatus: z.enum(["open", "closed"]).nullable(),
  datetimeText: text,
  timezoneText: text,
});

const time = z.number().int().positive().nullable().optional();

export const CheckRequestSchema = z.object({
  fields: CardFieldsSchema,
  postSeenAt: time,
  entryTime: time,
  exitTime: time,
  coinId: z.string().trim().max(100).regex(/^[a-z0-9-]+$/).nullable().optional(),
});

export type CheckRequest = z.infer<typeof CheckRequestSchema>;

export interface CheckResponse {
  report: CheckReport;
  coin: CoinChoice | null;
  notes: string[];
  checkedAt: number;
}

let shared: { cache: Cache; coingecko: CoinGeckoClient | null; venues: VenueClient } | null = null;

function clients() {
  if (!shared) {
    const cache = new MemoryCache();
    const key = process.env.COINGECKO_API_KEY;
    shared = { cache, coingecko: key ? new CoinGeckoClient({ apiKey: key, cache }) : null, venues: new VenueClient({ cache }) };
  }
  return shared;
}

export async function checkCard(req: CheckRequest, now: number, deps = clients()): Promise<CheckResponse> {
  const fields: CardFields = req.fields;
  const data = await gatherMarketData(fields, { coinId: req.coinId ?? null, postSeenAt: req.postSeenAt ?? null }, { coingecko: deps.coingecko, venues: deps.venues, now });
  const report = runChecks(fields, data, { now, postSeenAt: req.postSeenAt ?? null, entryTime: req.entryTime ?? null, exitTime: req.exitTime ?? null });
  return { report, coin: data.coin, notes: data.notes, checkedAt: now };
}
