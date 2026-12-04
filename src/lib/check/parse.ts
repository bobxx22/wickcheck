import type { CardFields, Side } from "./types";

/** A number as printed on a card, with the precision the print implies. */
export interface Printed {
  text: string;
  value: number;
  decimals: number;
  /** Half a unit of the last printed digit: a rounded display means the true value is within value ± halfStep. */
  halfStep: number;
  /** A sign was printed (+, -, ▼, parentheses). Without one, a loss shown only in red reads as a gain. */
  signed: boolean;
  /** Something other than the number, a dollar currency or a known scale word is attached (a coin, an unknown unit). */
  foreignUnit: boolean;
}

const SPACES = /[\s   '’]/g;
/** Minus signs and dashes (after NFKC): hyphens, figure dash, en and em dashes, minus, heavy minus, small em dash. */
const DASHES = /[‐‑‒–—−➖﹘]/g;
const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";
const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";

/**
 * Some apps print tiny prices as 0.0₄5123 (or with a superscript count): the small digit is the
 * number of zeros right after the decimal point. Expand that form before NFKC, which would turn the
 * small digit into a plain one.
 */
function expandSubscriptZeros(s: string): string {
  return s.replace(/0([.,])0([₀-₉⁰¹²³⁴-⁹]+)(\d+)/g, (_m, sep: string, sub: string, digits: string) => {
    const zeros = Number([...sub].map((ch) => (SUBSCRIPT.includes(ch) ? SUBSCRIPT.indexOf(ch) : SUPERSCRIPT.indexOf(ch))).join(""));
    return `0${sep}${"0".repeat(zeros)}${digits}`;
  });
}

/** Fullwidth digits and signs to ASCII, every dash to "-". Spaces are kept. */
function normalize(raw: string): string {
  return expandSubscriptZeros(raw.trim()).normalize("NFKC").replace(DASHES, "-");
}

function clean(raw: string): string {
  return normalize(raw).replace(SPACES, "");
}

/**
 * The number inside a printed value, with an optional exponent. A leading separator (".85") counts
 * only at the start or after a sign, currency or bracket: in "Liq. 3.726" the dot ends the label.
 */
const NUMBER = /(?:(?<=^|[-+$(▲▼↑↓≈~])[.,])?\d[\d.,]*(?:[eE][+-]?\d+)?/;

/**
 * Which character is the decimal separator on this card, for numbers that cannot tell on their own
 * ("7,081"). One unambiguous number (2,522.25 or 0,2292) settles it.
 */
export function inferDecimalSeparator(texts: (string | null | undefined)[]): "." | "," {
  for (const raw of texts) {
    if (!raw) continue;
    const m = NUMBER.exec(clean(raw));
    if (!m) continue;
    const body = m[0].replace(/[eE].*$/, "").replace(/[.,]+$/, "");
    // A repeated separator groups thousands, so the other one is the decimal: 1.234.567 -> ",".
    if ((body.match(/\./g) ?? []).length > 1) return ",";
    if ((body.match(/,/g) ?? []).length > 1) return ".";
    const own = ownDecimal(body);
    if (own === "." || own === ",") return own;
  }
  return ".";
}

/**
 * The decimal separator a number shows on its own: "." or ",", "none" when every separator groups
 * thousands, "ambiguous" for one separator before exactly three digits after a nonzero integer.
 */
function ownDecimal(body: string): "." | "," | "none" | "ambiguous" {
  const dots = (body.match(/\./g) ?? []).length;
  const commas = (body.match(/,/g) ?? []).length;
  if (dots && commas) return body.lastIndexOf(".") > body.lastIndexOf(",") ? "." : ",";
  if (!dots && !commas) return "none";
  if (dots > 1 || commas > 1) return "none";
  const sep = dots ? "." : ",";
  const [intPart = "", frac = ""] = body.split(sep);
  if (frac.length !== 3 || intPart === "" || /^0+$/.test(intPart)) return sep;
  return "ambiguous";
}

const SCALE: [RegExp, number][] = [
  [/^(?:K)(?![A-Za-z])/i, 1e3],
  [/^(?:M)(?![A-Za-z])/i, 1e6],
  [/^(?:B)(?![A-Za-z])/i, 1e9],
  [/^(?:万|萬)/, 1e4],
  [/^(?:亿|億)/, 1e8],
  [/^(?:тыс\.?)(?![а-яё])/i, 1e3],
  [/^(?:млрд\.?)(?![а-яё])/i, 1e9],
  [/^(?:млн\.?)(?![а-яё])/i, 1e6],
];
const DOLLAR_UNIT = /(?:USDT|USDC|FDUSD|BUSD|TUSD|USDE|USD|US\$|\$|₮)/gi;
const SUFFIX_LETTER: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 };

/**
 * Parse a printed number such as "+346.80%", "59,631.5", "-12.5 USDT", "25X", "1.2K", "(50.00%)",
 * "0,4221". A number that shows its own decimal separator is read by it; only a number that cannot
 * tell ("7,081") follows the card's separator.
 */
export function parsePrinted(raw: string | null | undefined, cardSep: "." | "," = "."): Printed | null {
  if (raw == null) return null;
  const s = clean(raw);
  const m = NUMBER.exec(s);
  if (!m) return null;
  const before = s.slice(0, m.index);
  const after = s.slice(m.index + m[0].length);
  // Brackets are not a minus here: cards print "+5.4265(+217.06%)". A bracketed value with no sign
  // is simply unsigned, and unsigned values are compared either way.
  const negative = /[-▼↓🔻]/u.test(before);
  const signed = negative || /[+▲↑]/u.test(before);

  let body = m[0];
  let exp = 0;
  const em = /[eE]([+-]?\d+)$/.exec(body);
  if (em) {
    exp = Number(em[1]);
    body = body.slice(0, em.index);
  }
  body = body.replace(/[.,]+$/, "");
  if (/^[.,]/.test(body)) body = `0${body}`;
  const own = ownDecimal(body);
  const sep = own === "ambiguous" ? (body.includes(cardSep) ? cardSep : null) : own === "none" ? null : own;
  let num: string;
  if (sep == null) num = body.replace(/[.,]/g, "");
  else num = body.split(sep === "." ? "," : ".").join("").replace(sep, ".");
  if ((num.match(/\./g) ?? []).length > 1) return null;
  let value = Number(num);
  if (!Number.isFinite(value)) return null;
  let decimals = num.includes(".") ? num.length - num.indexOf(".") - 1 : 0;
  let halfStep = 0.5 * 10 ** -decimals;
  if (exp) {
    value *= 10 ** exp;
    halfStep *= 10 ** exp;
    decimals = Math.max(0, decimals - exp);
  }

  // A scale word after the number: "1.2K", "12.3 K", "12.5K USDT", "+1.23万", "12,3 тыс.", "5M PEPE".
  const tail = after.replace(/[%)]+/g, "").replace(DOLLAR_UNIT, "");
  let rest = tail;
  let factor = 0;
  for (const [re, f] of SCALE) {
    const sm = re.exec(tail);
    if (sm) {
      factor = f;
      rest = tail.slice(sm[0].length);
      break;
    }
  }
  if (!factor) {
    // With the spaces still in: a scale letter right after the digits and then a space ("5M PEPE").
    const spaced = /\d([KkMmBb])(?=\s)/.exec(normalize(raw));
    if (spaced) {
      factor = SUFFIX_LETTER[spaced[1]!.toUpperCase()] ?? 0;
      if (factor) rest = tail.replace(/^[KMB]/i, "");
    }
  }
  if (factor) {
    value *= factor;
    halfStep *= factor;
    decimals = Math.max(0, decimals - Math.log10(factor));
  }
  // A currency other than the dollar can also come first: "₹42,500.00", "€455", "R$2,750", "NT$900".
  const leading = /\p{Sc}/u.test(before.replace(DOLLAR_UNIT, "")) || /[A-Z]\$/i.test(before.replace(/US\$/gi, ""));
  const foreignUnit = leading || rest.replace(/[xX×]/g, "").length > 0;
  if (negative) value = -value;
  return { text: raw.trim(), value, decimals, halfStep, signed, foreignUnit };
}

/**
 * The other way to read a number whose only separator is followed by exactly three digits:
 * "7,081" is 7081 with a comma for thousands, or 7.081 with a comma for decimals.
 */
export function alternateReading(p: Printed, decimalSep: "." | ","): Printed | null {
  const m = NUMBER.exec(clean(p.text));
  if (!m) return null;
  const body = m[0].replace(/[eE].*$/, "").replace(/[.,]+$/, "");
  if (ownDecimal(body) !== "ambiguous") return null;
  const readAsDecimal = body.includes(decimalSep);
  const value = readAsDecimal ? p.value * 1000 : p.value / 1000;
  return readAsDecimal
    ? { ...p, value, decimals: 0, halfStep: 0.5 }
    : { ...p, value, decimals: 3, halfStep: 0.0005 };
}

/**
 * Leverage as printed: "25x", "x75", "25.0X", "2,5x" (a decimal comma), "1,000x" (a thousands
 * comma), "1:25". It is read on its own, because a comma here means something else than in prices.
 */
export function parseLeverage(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = clean(raw);
  const ratio = /(?:^|[^\d])1:(\d+(?:[.,]\d+)?)/.exec(s);
  const found = ratio ? ratio[1] : /\d+(?:[.,]\d+)*/.exec(s)?.[0];
  if (!found) return null;
  const t = /^\d+,\d{1,2}$/.test(found) ? found.replace(",", ".") : found.replace(/,/g, "");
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
  /** Contract units per coin: 1000 for 1000PEPEUSDT and kPEPE, 1 for most. */
  multiplier: number;
  /** The coin part as printed, with its multiplier: "1000000MOG", "SHIB1000", "1000PEPE". */
  printedBase: string;
  /** The coin was printed with a lowercase k (kPEPE): Hyperliquid and Phoenix style. */
  kilo: boolean;
  /** The name may be a coin-margined (inverse) contract: quoted in USD, or USD without T or C after it. */
  maybeInverse: boolean;
  /** Another way to split a run-together name ending in BUSD or TUSD: BTCBUSD is BTC/BUSD, not BTCB/USD. */
  altBase: string | null;
}

/**
 * The contract part of a printed name: the first word, plus following words that are only a quote
 * or a separator ("BTC / USDT"), cut at the first character a contract name cannot hold
 * ("BNBUSD 永续" -> "BNBUSD", "BTCUSD·Perp" -> "BTCUSD", "BTCUSD (Coin-M)" -> "BTCUSD").
 */
function contractPart(normalized: string): string {
  // Invisible characters, then leading labels and icons ("永续 BTCUSDT", "• ETHUSDT", "🟢 BTCUSDT"),
  // then a leading "$" or "#" go: the contract is the first word with Latin letters or digits.
  let words = normalized.replace(/[​-‍⁠﻿]/g, "").trim().split(/\s+/);
  while (words.length > 1 && !/[A-Za-z0-9]/.test(words[0]!)) words = words.slice(1);
  words[0] = (words[0] ?? "").replace(/^[^A-Za-z0-9]+/, "");
  let s = words[0] ?? "";
  for (const w of words.slice(1)) {
    if (/^[/\-_:]?(?:USDT|USDC|USD|FDUSD|BUSD|TUSD|USDE)?$/i.test(w) || /^[/\-_:]$/.test(w)) s += w;
    else if (/^[/\-_:]?(?:PERPETUAL|PERP|SWAP)$/i.test(w)) s += w.startsWith("-") || w.startsWith("_") ? w : `-${w}`;
    else if (/^(?:BI-?)?QUARTERLY$|^\d{4,6}$|^\d{1,2}[A-Z]{3}\d{2}$/i.test(w)) s += `_${w}`;
    else break;
  }
  const cut = /[^A-Za-z0-9/_\-.:]/.exec(s);
  return (cut ? s.slice(0, cut.index) : s).replace(/[.:_\-/]+$/, "");
}

/** Quotes found at the end of a run-together name. USD comes before the rarer stablecoins: DOTUSD is DOT. */
const RUN_TOGETHER_QUOTES = ["USDT", "USDC", "FDUSD", "USD", "USDE"] as const;
const DOLLAR_QUOTES = new Set(["USDT", "USDC", "USD", "FDUSD", "BUSD", "TUSD", "USDE", "DAI"]);
const ALIASES: Record<string, string> = { XBT: "BTC" };

function normalizeQuote(q: string): ParsedSymbol["quote"] {
  if (q === "USDT") return "USDT";
  if (q === "USDC") return "USDC";
  if (q === "USD") return "USD";
  // Other dollar stablecoins trade at about a dollar: compared as USD-like.
  if (DOLLAR_QUOTES.has(q)) return "USDC";
  return "OTHER";
}

/**
 * Split a printed contract name into the coin and the quote currency: BTCUSDT, BTC/USDT, BTC-USDT,
 * BTCUSDT Perp, SOL-PERP, 1000PEPEUSDT, SHIB1000USDT, kPEPE, BTCUSD, DOTUSD, XBTUSD, BTC-PERPETUAL,
 * BTCUSD_250627, BTCUSD-27JUN25, BTCUSDZ25.
 */
export function parseSymbol(raw: string | null | undefined): ParsedSymbol | null {
  if (!raw) return null;
  const compact = contractPart(normalize(raw));
  const kilo = /^k[A-Z0-9]{2,}/.test(compact);
  let s = compact.toUpperCase();
  if (kilo) s = s.slice(1);
  s = s.replace(/:USDT$|:USDC$|:USD$/, "");
  s = s.replace(/[-_.]P$/, ""); // BTCUSDT.P
  s = s.replace(/_(?:DMCBL|CMCBL|UMCBL)$/, ""); // Bitget's old names: BTCUSD_DMCBL, BTCUSDT_UMCBL
  // Delivery futures: a quarter word or a delivery date after the quote.
  s = s.replace(/[-_]?(?:BI-?)?QUARTERLY.*$|[-_]?(?:CURRENT|NEXT)_?QUARTER$/, "");
  s = s.replace(/(USD[TC]?)(?:[-_]?\d{4,6}|[-_]\d{1,2}[A-Z]{3}\d{2}|[FGHJKMNQUVXZ]\d{2})$/, "$1");
  // Deribit: BTC-PERPETUAL and dated BTC-27JUN25 are coin-margined, quoted in USD.
  const deribit = /^[A-Z0-9]+-(?:PERPETUAL|\d{1,2}[A-Z]{3}\d{2})$/.test(s);
  if (deribit) s = s.replace(/-.*$/, "");
  // KuCoin: XBTUSDTM is USDT-margined, XBTUSDM coin-margined.
  s = s.replace(/USDTM$/, "USDT").replace(/USDCM$/, "USDC").replace(/(?<=[A-Z0-9])USDM$/, "USD");
  s = s.replace(/[-_]?(?:PERPETUAL|PERP|SWAP|UMCBL)$/, "");
  let base = s;
  let quote: ParsedSymbol["quote"] = null;
  let altBase: string | null = null;
  const parts = s.split(/[-/_]/).filter(Boolean);
  if (parts.length >= 2) {
    base = parts[0]!;
    quote = normalizeQuote(parts[1]!);
  } else {
    for (const q of RUN_TOGETHER_QUOTES) {
      if (s.length > q.length && s.endsWith(q)) {
        base = s.slice(0, -q.length);
        quote = normalizeQuote(q);
        break;
      }
    }
    if (/^[A-Z0-9]{2,}[BT]USD$/.test(s)) altBase = s.slice(0, -4);
  }
  if (deribit && quote == null) quote = "USD";
  base = base.replace(/[^A-Z0-9]/g, "");
  if (!base) return null;
  const printedBase = base;
  let multiplier = kilo ? 1000 : 1;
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
  base = ALIASES[base] ?? base;
  // Coin-margined: quoted in USD, a USD without T or C after it, or a delivery or coin-margin
  // marker (BTC Quarterly, BTC_CQ, XBTZ25, BTC0627, 币本位, COIN-M).
  const marker = /WEEKLY|QUARTERLY|当周|次周|当季|次季|COIN-?M|币本位|(?:^|[_\-\s])(?:CW|NW|CQ|NQ)$|^XBT|[A-Z]{3,}[FGHJKMNQUVXZ]\d{2}$|[A-Z]{3,}(?!1000$)\d{4,6}$/i;
  const rawText = normalize(raw);
  const maybeInverse = quote === "USD" || (quote !== "USDT" && quote !== "USDC" && (/USD(?![TCE])/i.test(rawText) || marker.test(rawText)));
  return { raw, base, quote, multiplier, printedBase, kilo, maybeInverse, altBase: altBase ? (ALIASES[altBase] ?? altBase) : null };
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
  /** The currency printed next to the PnL amount, if any. */
  pnlCurrency: string | null;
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
    entry: positive(absPrinted(parsePrinted(card.entryPrice, sep))),
    exit: positive(absPrinted(parsePrinted(card.exitPrice, sep))),
    pct: parsePrinted(card.pnlPercent, sep),
    amount: parsePrinted(card.pnlAmount, sep),
    size: positive(absPrinted(parsePrinted(card.positionSize, sep))),
    margin: positive(absPrinted(parsePrinted(card.margin, sep))),
    liq: positive(absPrinted(parsePrinted(card.liquidationPrice, sep))),
    symbol: parseSymbol(card.symbol),
    pnlCurrency: card.pnlCurrency,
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
