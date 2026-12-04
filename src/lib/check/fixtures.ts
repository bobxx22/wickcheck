/**
 * The nine genuine sample cards, transcribed by hand (numbers only: no images, names or codes).
 * Used as a regression set: none of them may ever be called a contradiction.
 */
import { card } from "./testing";
import type { CardFields } from "./types";

export interface SampleCard {
  name: string;
  fields: CardFields;
}

export const SAMPLE_CARDS: SampleCard[] = [
  {
    name: "AVAX long 25x",
    fields: card({
      symbol: "AVAXUSDT",
      side: "long",
      leverage: "25x",
      marginMode: "cross",
      entryPrice: "7.002",
      exitPrice: "7.081",
      exitPriceLabel: "mark",
      pnlPercent: "+28.21%",
      pnlAmount: "+28.4610",
      pnlCurrency: "USDT",
      positionSize: "2,522.25",
      margin: "100.89",
      liquidationPrice: "3.726",
      positionStatus: "open",
    }),
  },
  {
    name: "PUMP short 25x",
    fields: card({
      symbol: "PUMPUSDT",
      side: "short",
      leverage: "25x",
      marginMode: "cross",
      entryPrice: "0.002925",
      exitPrice: "0.002825",
      exitPriceLabel: "mark",
      pnlPercent: "+85.47%",
      pnlAmount: "+64.2990",
      pnlCurrency: "USDT",
      positionSize: "1,880.75",
      margin: "75.23",
      liquidationPrice: "0.004158",
      positionStatus: "open",
    }),
  },
  {
    name: "JTO short 25x",
    fields: card({
      symbol: "JTOUSDT",
      side: "short",
      leverage: "25X",
      marginMode: "cross",
      entryPrice: "0.2292",
      exitPrice: "0.2093",
      exitPriceLabel: "mark",
      pnlPercent: "+217.06%",
      pnlAmount: "+5.4265",
      pnlCurrency: "USDT",
      positionSize: "62.50",
      margin: "2.5",
      liquidationPrice: "0.4533",
      positionStatus: "open",
    }),
  },
  {
    name: "BTC short 60x (BingX)",
    fields: card({
      platform: "BingX",
      symbol: "BTCUSDT",
      side: "short",
      leverage: "60x",
      entryPrice: "59,631.5",
      exitPrice: "56,184.3",
      exitPriceLabel: "last",
      pnlPercent: "+346.80%",
      positionStatus: "open",
    }),
  },
  {
    name: "JTO long 25x",
    fields: card({
      symbol: "JTOUSDT",
      side: "long",
      leverage: "25X",
      marginMode: "cross",
      entryPrice: "0.41",
      exitPrice: "0.4221",
      exitPriceLabel: "mark",
      pnlPercent: "+73.78%",
      pnlAmount: "+11.1260",
      pnlCurrency: "USDT",
      positionSize: "377.0",
      margin: "15.08",
      liquidationPrice: "0.2048",
      positionStatus: "open",
    }),
  },
  {
    name: "XMR short 50x (BingX, dated)",
    fields: card({
      platform: "BingX",
      symbol: "XMRUSDT",
      side: "short",
      leverage: "50X",
      entryPrice: "644.33",
      exitPrice: "633.50",
      exitPriceLabel: "last",
      pnlPercent: "+84.04%",
      positionStatus: "open",
      datetimeText: "11-04 20:57",
    }),
  },
  {
    name: "LINK long 75x (BingX, dated)",
    fields: card({
      platform: "BingX",
      symbol: "LINKUSDT",
      side: "long",
      leverage: "75X",
      entryPrice: "10.750",
      exitPrice: "10.961",
      exitPriceLabel: "last",
      pnlPercent: "+147.20%",
      positionStatus: "open",
      datetimeText: "11-06 18:59",
    }),
  },
  {
    name: "BTW short 10x (Bybit)",
    fields: card({
      platform: "Bybit",
      symbol: "BTWUSDT",
      side: "short",
      leverage: "10X",
      entryPrice: "2.3604",
      exitPrice: "2.2383",
      exitPriceLabel: "current",
      pnlPercent: "+51.73%",
      positionStatus: "open",
    }),
  },
  {
    name: "XRP long 50x (Bybit)",
    fields: card({
      platform: "Bybit",
      symbol: "XRPUSDT",
      side: "long",
      leverage: "50X",
      entryPrice: "0.9613",
      exitPrice: "1.0009",
      exitPriceLabel: "current",
      pnlPercent: "+205.97%",
      positionStatus: "open",
    }),
  },
];
