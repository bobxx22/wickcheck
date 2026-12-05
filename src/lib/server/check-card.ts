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
import { chosenMatch, matchCard, type MatchResult } from "../wallet/match";
import { SOLANA_ADDRESS, WalletError } from "../wallet/phoenix";
import { walletHistory, type ReadWallet } from "./wallet";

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

/** Times in ms UTC: nothing before 2017 (no perp history to compare with), nothing years ahead. */
const time = z.number().int().min(Date.UTC(2017, 0, 1)).max(Date.UTC(2100, 0, 1)).nullable().optional();

export const CheckRequestSchema = z.object({
  fields: CardFieldsSchema,
  /** The latest moment the user can have seen the post, and the earliest when they named a day. */
  postSeenAt: time,
  postSeenFrom: time,
  entryTime: time,
  exitTime: time,
  coinId: z.string().trim().max(100).regex(/^[a-z0-9-]+$/).nullable().optional(),
  /** A Phoenix wallet the trade may be in: its positions give the trade's real times. */
  wallet: z.string().trim().regex(SOLANA_ADDRESS).nullable().optional(),
});

export type CheckRequest = z.infer<typeof CheckRequestSchema>;

/** What a wallet says about the card's trade. Never part of the verdict. */
export interface WalletCheck {
  address: string;
  /** The wallet could not be read. */
  error: string | null;
  /** Positions read, and whether older ones were left out. */
  read: number;
  truncated: boolean;
  result: MatchResult | null;
  /** The position whose opening and closing times the check used. */
  used: string | null;
}

export interface CheckResponse {
  report: CheckReport;
  coin: CoinChoice | null;
  notes: string[];
  checkedAt: number;
  wallet: WalletCheck | null;
}

let shared: { cache: Cache; coingecko: CoinGeckoClient | null; venues: VenueClient; wallet: ReadWallet } | null = null;

function clients() {
  if (!shared) {
    const cache = new MemoryCache();
    const key = process.env.COINGECKO_API_KEY;
    shared = { cache, coingecko: key ? new CoinGeckoClient({ apiKey: key, cache }) : null, venues: new VenueClient({ cache }), wallet: (a) => walletHistory(a) };
  }
  return shared;
}

/** Looks for the card's trade in the wallet. A wallet that cannot be read is reported, not thrown. */
async function checkWallet(fields: CardFields, address: string, now: number, read: ReadWallet): Promise<WalletCheck> {
  try {
    const history = await read(address);
    const result = matchCard(fields, history.positions, now);
    return { address, error: null, read: history.positions.length, truncated: history.truncated, result, used: chosenMatch(result)?.position.id ?? null };
  } catch (err) {
    const error = err instanceof WalletError ? err.message : "The wallet could not be read. Try again in a minute.";
    return { address, error, read: 0, truncated: false, result: null, used: null };
  }
}

export async function checkCard(req: CheckRequest, now: number, deps = clients()): Promise<CheckResponse> {
  const fields: CardFields = req.fields;
  // A post cannot be seen in the future: such a time is ignored rather than trusted.
  const postSeenAt = req.postSeenAt != null && req.postSeenAt <= now + 86_400_000 ? req.postSeenAt : null;
  const postSeenFrom = postSeenAt != null && req.postSeenFrom != null && req.postSeenFrom <= postSeenAt ? req.postSeenFrom : null;
  const wallet = req.wallet ? await checkWallet(fields, req.wallet, now, deps.wallet) : null;
  const used = wallet?.used ? wallet.result?.matches.find((m) => m.position.id === wallet.used)?.position : undefined;
  // Times given with the request win; otherwise the times of the one position the wallet holds.
  const entryTime = req.entryTime ?? used?.openedAt ?? null;
  const exitTime = req.exitTime ?? used?.closedAt ?? null;
  const known = entryTime != null && exitTime != null && exitTime > entryTime ? { from: entryTime, to: exitTime } : null;
  const data = await gatherMarketData(fields, { coinId: req.coinId ?? null, postSeenAt, known }, { coingecko: deps.coingecko, venues: deps.venues, now });
  const report = runChecks(fields, data, { now, postSeenAt, postSeenFrom, entryTime, exitTime });
  return { report, coin: data.coin, notes: data.notes, checkedAt: now, wallet };
}
