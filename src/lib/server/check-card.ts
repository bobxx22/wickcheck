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
import { chosenMatch, matchCard, matchTimes, type MatchResult } from "../wallet/match";
import { SOLANA_ADDRESS, WalletError, within, type WalletHistory } from "../wallet/phoenix";
import { walletHistory } from "./wallet";

/**
 * The wallet is read before the market data, whose loads it can steer to the trade's times. Both
 * fit in the route's 20 s: the wallet gets a few seconds, the market data what is left of 13 s.
 */
const WALLET_STEP_MS = 5_000;
const WITH_WALLET_MS = 13_000;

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
  /** The position the check took times from. */
  used: string | null;
  /** The times taken: the opening, and the closing for a closed trade whose exit agrees. */
  times: { entry: number | null; exit: number | null };
  /** The position is in Phoenix's cross-margin account, so its liquidation depends on the whole account. */
  cross: boolean;
}

/** Reads a wallet's positions for a client network (clientKey). */
export type WalletReader = (address: string, client: string) => Promise<WalletHistory>;

export interface CheckResponse {
  report: CheckReport;
  coin: CoinChoice | null;
  notes: string[];
  checkedAt: number;
  wallet: WalletCheck | null;
}

export interface CheckDeps {
  cache: Cache;
  coingecko: CoinGeckoClient | null;
  venues: VenueClient;
  wallet: WalletReader;
  /** How long the wallet may take (tests shorten it). */
  walletStepMs?: number;
}

let shared: CheckDeps | null = null;

function clients(): CheckDeps {
  if (!shared) {
    const cache = new MemoryCache();
    const key = process.env.COINGECKO_API_KEY;
    shared = {
      cache,
      coingecko: key ? new CoinGeckoClient({ apiKey: key, cache }) : null,
      venues: new VenueClient({ cache }),
      wallet: (address, client) => walletHistory(address, { client, full: false, budgetMs: WALLET_STEP_MS - 500 }),
    };
  }
  return shared;
}

const NO_TIMES = { entry: null, exit: null };

function walletFailed(address: string, error: string): WalletCheck {
  return { address, error, read: 0, truncated: false, result: null, used: null, times: NO_TIMES, cross: false };
}

/** Looks for the card's trade in the wallet. A wallet that cannot be read is reported, not thrown. */
async function checkWallet(fields: CardFields, address: string, now: number, read: () => Promise<WalletHistory>): Promise<WalletCheck> {
  try {
    const history = await read();
    const result = matchCard(fields, history.positions, now);
    const chosen = chosenMatch(result);
    return {
      address,
      error: null,
      read: history.positions.length,
      truncated: history.truncated,
      result,
      used: chosen?.position.id ?? null,
      times: matchTimes(chosen, result.live),
      cross: chosen?.position.subaccount === 0,
    };
  } catch (err) {
    return walletFailed(address, err instanceof WalletError ? err.message : "The wallet could not be read. Try again in a minute.");
  }
}

/** client: the caller's network (clientKey), which wallet reads are limited by. */
export async function checkCard(req: CheckRequest, now: number, deps: CheckDeps = clients(), client = "anonymous"): Promise<CheckResponse> {
  const started = performance.now();
  // A post cannot be seen in the future: such a time is ignored rather than trusted.
  const postSeenAt = req.postSeenAt != null && req.postSeenAt <= now + 86_400_000 ? req.postSeenAt : null;
  const postSeenFrom = postSeenAt != null && req.postSeenFrom != null && req.postSeenFrom <= postSeenAt ? req.postSeenFrom : null;
  const address = req.wallet ?? null;
  const wallet = address
    ? ((await within(
        checkWallet(req.fields, address, now, () => deps.wallet(address, client)),
        deps.walletStepMs ?? WALLET_STEP_MS,
      )) ?? walletFailed(address, "Phoenix did not answer in time. The card was checked without the wallet."))
    : null;
  // Phoenix's cross-margin account (subaccount 0): a position there is liquidated by the whole
  // account's margin, so the card's leverage cannot place its liquidation price. The wallet's
  // record wins over a card that says otherwise (Phoenix's own cards print no margin mode).
  const fields: CardFields = wallet?.cross ? { ...req.fields, marginMode: "cross" } : req.fields;
  // Times given with the request win; otherwise those of the one position the wallet holds.
  const entryTime = req.entryTime ?? wallet?.times.entry ?? null;
  const exitTime = req.exitTime ?? wallet?.times.exit ?? null;
  const known = entryTime != null && exitTime != null && exitTime > entryTime ? { from: entryTime, to: exitTime } : null;
  const budgetMs = address ? Math.max(7_000, WITH_WALLET_MS - (performance.now() - started)) : undefined;
  const data = await gatherMarketData(fields, { coinId: req.coinId ?? null, postSeenAt, known }, { coingecko: deps.coingecko, venues: deps.venues, now, budgetMs });
  const report = runChecks(fields, data, { now, postSeenAt, postSeenFrom, entryTime, exitTime });
  return { report, coin: data.coin, notes: data.notes, checkedAt: now, wallet };
}
