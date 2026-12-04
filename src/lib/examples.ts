import { EMPTY_CARD, type CardFields } from "./check/types";

/**
 * Built-in examples: cards made up for this site from real market prices, labelled as samples.
 * No real trader's screenshot, name or numbers.
 */
export interface Example {
  id: string;
  label: string;
  /** One line under the label: what the example shows. */
  shows: string;
  fields: CardFields;
  /** The example answers "when did you see this post?" with "today". */
  seenToday?: boolean;
}

export const EXAMPLES: Example[] = [
  {
    id: "sol-short",
    label: "SOL short 20x",
    shows: "Math and recent prices agree.",
    fields: {
      ...EMPTY_CARD,
      symbol: "SOLUSDT",
      side: "short",
      leverage: "20x",
      marginMode: "isolated",
      entryPrice: "71.80",
      exitPrice: "66.40",
      exitPriceLabel: "mark",
      pnlPercent: "+150.42%",
      positionStatus: "open",
    },
  },
  {
    id: "btc-long-inflated",
    label: "BTC long +480%",
    shows: "The percent does not follow from the prices.",
    fields: {
      ...EMPTY_CARD,
      symbol: "BTCUSDT",
      side: "long",
      leverage: "50x",
      marginMode: "cross",
      entryPrice: "58,900.0",
      exitPrice: "60,400.0",
      exitPriceLabel: "mark",
      pnlPercent: "+480.00%",
      positionStatus: "open",
    },
  },
  {
    id: "jto-old",
    label: "JTO long, seen today",
    shows: "The market was last at these prices weeks ago.",
    seenToday: true,
    fields: {
      ...EMPTY_CARD,
      symbol: "JTOUSDT",
      side: "long",
      leverage: "20x",
      marginMode: "isolated",
      entryPrice: "0.4400",
      exitPrice: "0.4800",
      exitPriceLabel: "mark",
      pnlPercent: "+181.82%",
      positionStatus: "open",
    },
  },
];
