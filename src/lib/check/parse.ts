import type { CardFields, Side } from "./types";

/** A number as printed on a card, with the precision the print implies. */
export interface Printed {
  text: string;
  value: number;
  decimals: number;
  /** Half a unit of the last printed digit: a rounded display means the true value is within value ± halfStep. */
  halfStep: number;
}

const SPACES = /[\s   '’]/g;
const DASHES = /[−‐‒–—]/g;
const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";

/**
 * Some apps print tiny prices as 0.0₄5123 (four more zeros after "0.0" would be wrong:
 * the subscript is the number of zeros right after the decimal point). Expand that form.
 */
function expandSubscriptZeros(s: string): string {
  return s.replace(/0([.,])0([₀-₉]+)(\d+)/g, (_m, sep: string, sub: string, digits: string) => {
    const zeros = Number([...sub].map((ch) => SUBSCRIPT.indexOf(ch)).join(""));
    return `0${sep}${"0".repeat(zeros)}${digits}`;
  });
}

function clean(raw: string): string {
  return expandSubscriptZeros(raw.trim().replace(DASHES, "-").replace(SPACES, ""));
}

/**
 * Which character is the decimal separator on this card. Looks at every number on the card,
 * because one unambiguous number (2,522.25 or 0,2292) settles it for all of them.
 */
export function inferDecimalSeparator(texts: (string | null | undefined)[]): "." | "," {
  for (const raw of texts) {
    if (!raw) continue;
    const s = clean(raw);
    const hasDot = s.includes(".");
    const hasComma = s.includes(",");
    if (hasDot && hasComma) return s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    for (const sep of [",", "."] as const) {
      if (!s.includes(sep)) continue;
      const parts = s.split(sep);
      if (parts.length > 2) return sep === "," ? "." : ","; // 1,234,567 groups thousands
      const after = /^\d*/.exec(parts[1] ?? "")?.[0] ?? "";
      const before = (parts[0] ?? "").replace(/\D/g, "");
      if (after.length !== 3 || before === "0" || before === "") return sep; // 0.2292, 346,80, 0.250
    }
  }
  return ".";
}

const SUFFIX: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 };

/** Parse a printed number such as "+346.80%", "59,631.5", "-12.5 USDT", "25X", "1.2K". */
export function parsePrinted(raw: string | null | undefined, decimalSep: "." | "," = "."): Printed | null {
  if (raw == null) return null;
  const s = clean(raw);
  const m = /\d[\d.,]*/.exec(s);
  if (!m) return null;
  const negative = s.slice(0, m.index).includes("-");
  let num = m[0].replace(/[.,]+$/, "");
  const thousands = decimalSep === "." ? "," : ".";
  num = num.split(thousands).join("");
  if (decimalSep === ",") num = num.replace(",", ".");
  if ((num.match(/\./g) ?? []).length > 1) return null;
  let value = Number(num);
  if (!Number.isFinite(value)) return null;
  let decimals = num.includes(".") ? num.length - num.indexOf(".") - 1 : 0;
  let halfStep = 0.5 * 10 ** -decimals;
  // A K, M or B stuck to the digits scales them: "1.2K", "12.5K USDT", "5M PEPE". Spaces are
  // looked at in the raw text, so "0.5 BTC" stays half a coin.
  const sfx = /\d([KkMmBb])(?=$|[^A-Za-z])/.exec(raw.trim().replace(DASHES, "-"));
  const scale = sfx ? SUFFIX[sfx[1]!.toUpperCase()] : undefined;
  if (scale) {
    value *= scale;
    halfStep *= scale;
    decimals = Math.max(0, decimals - Math.log10(scale));
  }
  if (negative) value = -value;
  return { text: raw.trim(), value, decimals, halfStep };
}

/**
 * The other way to read a number whose only separator is followed by exactly three digits:
 * "7,081" is 7081 with a comma for thousands, or 7.081 with a comma for decimals.
 */
export function alternateReading(p: Printed, decimalSep: "." | ","): Printed | null {
  const s = clean(p.text);
  const m = /\d[\d.,]*/.exec(s);
  if (!m) return null;
  const num = m[0].replace(/[.,]+$/, "");
  const seps = num.match(/[.,]/g) ?? [];
  if (seps.length !== 1) return null;
  const [intPart, frac] = num.split(seps[0]!) as [string, string];
  if (frac.length !== 3 || /^0*$/.test(intPart)) return null;
  const readAsDecimal = seps[0] === decimalSep;
  const value = readAsDecimal ? p.value * 1000 : p.value / 1000;
  return readAsDecimal ? { text: p.text, value, decimals: 0, halfStep: 0.5 } : { text: p.text, value, decimals: 3, halfStep: 0.0005 };
}

/**
 * Leverage as printed: "25x", "x75", "25.0X", "2,5x" (a decimal comma), "1,000x" (a thousands comma).
 * It is read on its own, because a comma here means something else than in the prices.
 */
export function parseLeverage(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = /\d+(?:[.,]\d+)*/.exec(raw.replace(SPACES, ""));
  if (!m) return null;
  const t = /^\d+,\d{1,2}$/.test(m[0]) ? m[0].replace(",", ".") : m[0].replace(/,/g, "");
  const v = Number(t);
  return Number.isFinite(v) && v > 0 && v <= 1000 ? v : null;
}

/** The interval a printed value stands for. */
export function interval(p: Printed): [number, number] {
  return [p.value - p.halfStep, p.value + p.halfStep];
}

export interface ParsedSymbol {
  raw: string;
  base: string;
  quote: "USDT" | "USDC" | "USD" | "OTHER" | null;
  /** Contract units per coin: 1000 for 1000PEPEUSDT, 1 for most. */
  multiplier: number;
}

const QUOTES = ["FDUSD", "USDT", "USDC", "BUSD", "USDE", "TUSD", "USD"] as const;

/**
 * Split a printed contract name into the coin and the quote currency:
 * BTCUSDT, BTC/USDT, BTC-USDT, BTCUSDT Perp, SOL-PERP, 1000PEPEUSDT, SHIB1000USDT, BTCUSD.
 */
export function parseSymbol(raw: string | null | undefined): ParsedSymbol | null {
  if (!raw) return null;
  let s = raw.toUpperCase().replace(SPACES, "").replace(DASHES, "-");
  s = s.replace(/:USDT$|:USDC$|:USD$/, "");
  s = s.replace(/[-_.]P$/, ""); // BTCUSDT.P
  s = s.replace(/[-_]?(?:PERPETUAL|PERP|SWAP|UMCBL)$/, "");
  let base = s;
  let quote: ParsedSymbol["quote"] = null;
  const parts = s.split(/[-/_]/).filter(Boolean);
  if (parts.length >= 2) {
    base = parts[0]!;
    const q = parts[1]!;
    quote = (QUOTES as readonly string[]).includes(q) ? normalizeQuote(q) : "OTHER";
  } else {
    for (const q of QUOTES) {
      if (s.length > q.length && s.endsWith(q)) {
        base = s.slice(0, -q.length);
        quote = normalizeQuote(q);
        break;
      }
    }
  }
  base = base.replace(/[^A-Z0-9]/g, "");
  if (!base) return null;
  let multiplier = 1;
  const prefix = /^(1000000|100000|10000|1000|1M)(?=[A-Z])/.exec(base);
  if (prefix) {
    multiplier = prefix[1] === "1M" ? 1e6 : Number(prefix[1]);
    base = base.slice(prefix[1]!.length);
  } else {
    const suffix = /(?<=[A-Z])(1000)$/.exec(base);
    if (suffix) {
      multiplier = 1000;
      base = base.slice(0, -4);
    }
  }
  return { raw, base, quote, multiplier };
}

function normalizeQuote(q: string): ParsedSymbol["quote"] {
  if (q === "USDT") return "USDT";
  if (q === "USDC") return "USDC";
  if (q === "USD") return "USD";
  return "OTHER";
}

export interface ParsedCard {
  side: Side | null;
  leverage: number | null;
  entry: Printed | null;
  exit: Printed | null;
  pct: Printed | null;
  amount: Printed | null;
  size: Printed | null;
  margin: Printed | null;
  liq: Printed | null;
  symbol: ParsedSymbol | null;
  /** The card shows a live position (mark / last / current price) rather than a closed trade. */
  isOpen: boolean;
  /** The card says the trade is closed. */
  isClosed: boolean;
  decimalSep: "." | ",";
}

export function parseCard(card: CardFields): ParsedCard {
  const numeric = [
    card.entryPrice,
    card.exitPrice,
    card.pnlPercent,
    card.pnlAmount,
    card.positionSize,
    card.margin,
    card.liquidationPrice,
  ];
  const sep = inferDecimalSeparator(numeric);
  const leverage = parseLeverage(card.leverage);
  const label = card.exitPriceLabel;
  const isOpen =
    card.positionStatus === "open" ||
    (card.positionStatus == null && (label === "mark" || label === "last" || label === "current" || label === "index"));
  const isClosed = card.positionStatus === "closed" || (card.positionStatus == null && label === "close");
  const positive = (p: Printed | null) => (p && p.value > 0 ? p : null);
  return {
    side: card.side,
    leverage,
    entry: positive(parsePrinted(card.entryPrice, sep)),
    exit: positive(parsePrinted(card.exitPrice, sep)),
    pct: parsePrinted(card.pnlPercent, sep),
    amount: parsePrinted(card.pnlAmount, sep),
    size: positive(absPrinted(parsePrinted(card.positionSize, sep))),
    margin: positive(absPrinted(parsePrinted(card.margin, sep))),
    liq: positive(parsePrinted(card.liquidationPrice, sep)),
    symbol: parseSymbol(card.symbol),
    isOpen,
    isClosed,
    decimalSep: sep,
  };
}

function absPrinted(p: Printed | null): Printed | null {
  return p ? { ...p, value: Math.abs(p.value) } : null;
}

/** Format a number the way the card printed it (same decimals), with thousands separators. */
export function fmt(value: number, decimals: number): string {
  const d = Math.max(0, Math.min(12, decimals));
  return value.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** A short, readable number for explanations: up to 4 significant decimals past the leading zeros. */
export function fmtSig(value: number, digits = 4): string {
  if (value === 0 || !Number.isFinite(value)) return String(value);
  const abs = Math.abs(value);
  const decimals = abs >= 1 ? Math.max(0, digits - Math.floor(Math.log10(abs)) - 1) : digits - Math.floor(Math.log10(abs)) - 1;
  return fmt(value, Math.min(12, Math.max(0, decimals)));
}

export function fmtPct(fraction: number, decimals = 2): string {
  return `${(fraction * 100).toFixed(decimals)}%`;
}
