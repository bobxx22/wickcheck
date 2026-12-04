import * as z from "zod/v4";

import type { CardFields } from "../check/types";

/**
 * What the reader returns. The API accepts at most 16 nullable or union-typed parameters, so the
 * schema has none: a missing text value is "" and a missing choice is "not_shown"; toCardFields
 * turns both into null.
 */
export const Extraction = z.object({
  is_pnl_card: z.boolean().describe("true only if the image shows a trading position or a PnL share card"),
  platform: z
    .string()
    .describe('Exchange or app brand exactly as printed (logo or text). "" if no brand is printed; never infer it from the layout.'),
  symbol: z.string().describe("Trading pair or contract exactly as printed, e.g. BTCUSDT"),
  side: z.enum(["long", "short", "not_shown"]),
  leverage: z.string().describe('Leverage exactly as printed, e.g. "25x"'),
  margin_mode: z.enum(["cross", "isolated", "not_shown"]),
  entry_price: z.string().describe("Entry / average open price: digits and separators exactly as printed"),
  exit_price: z.string().describe("The other price on the card (mark, last, current, close or exit price), exactly as printed"),
  exit_price_label: z.enum(["mark", "last", "current", "close", "index", "other", "not_shown"]).describe("What the card calls that second price"),
  pnl_percent: z.string().describe("PnL / ROI / ROE percent exactly as printed, with its sign and percent sign"),
  pnl_amount: z
    .string()
    .describe(
      "The PnL amount that goes with pnl_percent (for an open position, the unrealized PnL), exactly as printed, with its sign, without the currency. Never the realized PnL of an open position.",
    ),
  pnl_currency: z.string().describe("Currency of the PnL amount as printed, e.g. USDT"),
  position_size: z.string().describe("Position size / amount exactly as printed"),
  margin: z.string().describe("Margin exactly as printed"),
  liquidation_price: z.string().describe("Liquidation price exactly as printed"),
  position_status: z
    .enum(["open", "closed", "not_shown"])
    .describe("open if the card shows unrealized PnL, an active position, or a mark/last/current price; closed if it shows realized PnL or a close price; not_shown if unclear"),
  datetime_text: z.string().describe('Date and/or time printed on the card, exactly as printed. "" if none.'),
  timezone_text: z.string().describe('Timezone exactly as printed, e.g. UTC+8. "" if none is printed.'),
});

export type ExtractionOutput = z.infer<typeof Extraction>;

const text = (v: string): string | null => {
  const t = v.trim();
  return t === "" || t === "not_shown" ? null : t;
};
const choice = <T extends string>(v: T | "not_shown"): T | null => (v === "not_shown" ? null : v);

export function toCardFields(e: ExtractionOutput): { isPnlCard: boolean; fields: CardFields } {
  return {
    isPnlCard: e.is_pnl_card,
    fields: {
      platform: text(e.platform),
      symbol: text(e.symbol),
      side: choice(e.side),
      leverage: text(e.leverage),
      marginMode: choice(e.margin_mode),
      entryPrice: text(e.entry_price),
      exitPrice: text(e.exit_price),
      exitPriceLabel: choice(e.exit_price_label),
      pnlPercent: text(e.pnl_percent),
      pnlAmount: text(e.pnl_amount),
      pnlCurrency: text(e.pnl_currency),
      positionSize: text(e.position_size),
      margin: text(e.margin),
      liquidationPrice: text(e.liquidation_price),
      positionStatus: choice(e.position_status),
      datetimeText: text(e.datetime_text),
      timezoneText: text(e.timezone_text),
    },
  };
}
