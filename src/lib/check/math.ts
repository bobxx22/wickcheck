/** Checks that need only the numbers on the card. */
import { alternateReading, fmtSig, interval, type ParsedCard, type Printed } from "./parse";
import type { CheckResult, Side } from "./types";

/** Fraction of the position's value; ROI moves by this times the leverage. */
const FEES = {
  /**
   * Live positions: exchanges compute ROI on the initial margin; perp DEXes (Jupiter, Drift and the
   * like) also take the opening fee and borrow fees out of the live PnL, so the card can sit below.
   */
  open: { absPp: 0.5, rel: 0.03, belowPerLev: 0.15, abovePerLev: 0 },
  /**
   * Closed trades: the printed result can be net of trading fees (up to about 0.06% a side at the
   * big venues, plus up to 0.05% builder fees a side on Phoenix) and funding paid or received.
   */
  closed: { absPp: 0.5, rel: 0.03, belowPerLev: 0.3, abovePerLev: 0.1 },
} as const;

interface Allowance {
  absPp: number;
  rel: number;
  belowPerLev: number;
  abovePerLev: number;
}

/**
 * Costs that grow with the holding time: funding on a closed trade (weeks at 0.01-0.03% per 8 h
 * reach 3% of the position's value, and a short can receive about half that), and a perp DEX's
 * borrow fees on a live position. Inside this band the percent is neither confirmed nor accused.
 */
const GREY = {
  open: { absPp: 0.5, rel: 0.03, belowPerLev: 1.0, abovePerLev: 0 },
  // Funding received over weeks at 0.1% per 8 h comes to about 6% of the position's value.
  closed: { absPp: 0.5, rel: 0.03, belowPerLev: 3.0, abovePerLev: 6.0 },
} as const;

/** Perp DEXes that take opening and borrow fees out of a live position's PnL. */
const PERP_DEX = /jupiter|\bjup\b|gmx|gains|gtrade|flash|adrena|drift/i;

/** ROI in percent over the whole rounding interval of entry and exit: [min, max]. */
export function roiRange(side: Side, lev: number, entry: Printed, exit: Printed, inverse = false): [number, number] {
  const [eLo, eHi] = interval(entry);
  const [xLo, xHi] = interval(exit);
  let lo: number;
  let hi: number;
  if (!inverse) {
    // linear contracts: long (x - e) / e, short (e - x) / e
    if (side === "long") [lo, hi] = [(xLo - eHi) / eHi, (xHi - eLo) / eLo];
    else [lo, hi] = [(eLo - xHi) / eLo, (eHi - xLo) / eHi];
  } else {
    // inverse (coin-margined): long (x - e) / x, short (e - x) / x
    if (side === "long") [lo, hi] = [1 - eHi / xLo, 1 - eLo / xHi];
    else [lo, hi] = [eLo / xHi - 1, eHi / xLo - 1];
  }
  return [lo * lev * 100, hi * lev * 100];
}

export function roiPoint(side: Side, lev: number, entry: number, exit: number): number {
  const move = side === "long" ? (exit - entry) / entry : (entry - exit) / entry;
  return move * lev * 100;
}

function signed(v: number, decimals = 2): string {
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(decimals)}`;
}

export function checkMath(p: ParsedCard, platform: string | null): CheckResult {
  const title = "PnL % against entry, exit and leverage";
  const missing = [
    !p.side && "direction",
    !p.leverage && "leverage",
    !p.entry && "entry price",
    !p.exit && "exit price",
    !p.pct && "PnL %",
  ].filter(Boolean);
  if (missing.length) {
    return { id: "math", status: "skipped", title, summary: `Not checked: the card has no ${missing.join(", ")}.`, evidence: [] };
  }
  const side = p.side!;
  const lev = p.leverage!;
  const entry = p.entry!;
  const exit = p.exit!;
  const pct = p.pct!;
  const point = roiPoint(side, lev, entry.value, exit.value);
  const formula =
    side === "long"
      ? `(${exit.text} − ${entry.text}) ÷ ${entry.text} × ${fmtSig(lev)} × 100 = ${signed(point)}%`
      : `(${entry.text} − ${exit.text}) ÷ ${entry.text} × ${fmtSig(lev)} × 100 = ${signed(point)}%`;

  if (platform && /phoenix/i.test(platform)) {
    // Phoenix prints the account's leverage and divides PnL by the subaccount's margin, so the
    // percent is generally not price move times the leverage on the card.
    const implied = point / lev !== 0 ? pct.value / (point / lev) : null;
    return {
      id: "math",
      status: "skipped",
      title,
      summary:
        "Not checked: Phoenix cards divide PnL by the account's margin, not by the leverage shown." +
        (implied ? ` The printed ${pct.text} equals a price move at ${implied.toFixed(1)}x.` : ""),
      evidence: [{ kind: "formula", text: formula }],
    };
  }

  const inversePossible = p.symbol?.maybeInverse === true || (p.pnlCurrency != null && !/^(?:USDT|USDC|USD|US\$|\$)$/i.test(p.pnlCurrency.trim()));
  const windowsFor = (e: Printed, x: Printed) => {
    const out = [roiRange(side, lev, e, x)];
    // Coin-margined contracts ("BTCUSD", "BNBUSD 永续", "BTC Quarterly", a PnL printed in coins)
    // compute ROI on the exit price.
    if (inversePossible) out.push(roiRange(side, lev, e, x, true));
    return out;
  };
  const candidates = windowsFor(entry, exit);
  // Without a printed sign, a loss shown only in red reads as a gain: either sign is compared.
  const readingsOf = (q: Printed): [number, number][] => {
    const [lo, hi] = interval(q);
    return q.signed ? [[lo, hi]] : [[lo, hi], [-hi, -lo]];
  };
  const printed = readingsOf(pct);
  const fit = (a: Allowance, windows = candidates, readings = printed) => {
    let best = { gap: Infinity, window: [0, 0] as [number, number], index: 0, below: false };
    windows.forEach(([lo, hi], index) => {
      const mid = (lo + hi) / 2;
      const wLo = lo - (a.absPp + a.rel * Math.abs(mid) + a.belowPerLev * lev);
      const wHi = hi + (a.absPp + a.rel * Math.abs(mid) + a.abovePerLev * lev);
      for (const [qLo, qHi] of readings) {
        const gap = qHi < wLo ? wLo - qHi : qLo > wHi ? qLo - wHi : 0;
        if (gap < best.gap) best = { gap, window: [wLo, wHi], index, below: qHi < wLo };
      }
    });
    return best;
  };
  const strict = fit(p.isOpen ? FEES.open : FEES.closed);
  // When only the coin-margined window fits, quote that formula.
  const inversePoint = side === "long" ? (1 - entry.value / exit.value) * lev * 100 : (entry.value / exit.value - 1) * lev * 100;
  const shown = strict.gap === 0 && strict.index === 1 ? inversePoint : point;
  const evidence = [
    {
      kind: "formula" as const,
      text:
        shown === point
          ? formula
          : side === "long"
            ? `(1 − ${entry.text} ÷ ${exit.text}) × ${fmtSig(lev)} × 100 = ${signed(inversePoint)}% (coin-margined)`
            : `(${entry.text} ÷ ${exit.text} − 1) × ${fmtSig(lev)} × 100 = ${signed(inversePoint)}% (coin-margined)`,
    },
    {
      kind: "note" as const,
      text:
        `Accepted ${signed(strict.window[0])}% to ${signed(strict.window[1])}%: rounding of the printed prices, 0.5 pp and 3% for how exchanges round ROI` +
        (p.isOpen ? ", and fees already taken from a live position." : ", and the fees and funding of a closed trade."),
    },
  ];
  const made = `a ${fmtSig(lev)}x ${side} from ${entry.text} to ${exit.text} makes ${signed(point)}%`;
  const inconclusive = (summary: string): CheckResult => ({ id: "math", status: "inconclusive", title, summary: `The card shows ${pct.text}; ${made}. ${summary}`, evidence });
  if (strict.gap === 0) {
    return { id: "math", status: "pass", title, summary: `${pct.text} matches a ${fmtSig(lev)}x ${side} from ${entry.text} to ${exit.text} (${signed(shown)}%).`, evidence };
  }
  if (fit(p.isOpen ? GREY.open : GREY.closed).gap === 0) {
    return inconclusive(
      p.isOpen
        ? "The difference fits the opening and borrow fees a perp DEX takes from a live position, so it is not counted."
        : "The difference fits the funding of a long hold, so it is not counted.",
    );
  }
  // Costs that grow with time only pull a result down: funding paid on a closed trade has no cap,
  // and a perp DEX keeps taking borrow fees from a live position. Below the formula (down to a
  // total loss), such a card is not accused; above it, or with the wrong sign beyond that, it is.
  const costsGrow = !p.isOpen || (platform != null && PERP_DEX.test(platform));
  if (costsGrow && strict.below && printed.some(([qLo]) => qLo >= -100)) {
    return inconclusive(
      p.isOpen
        ? "This exchange takes borrow fees from a live position as long as it is held, which can explain a lower percent, so it is not counted."
        : "Funding paid over a long hold has no fixed limit and can explain a lower percent, so it is not counted.",
    );
  }
  // A number typed in another format ("7,002" for 7.002 on a card that uses dots) is read a
  // thousand times off; if the other reading adds up, the field is in doubt, not the card.
  const altEntry = alternateReading(entry, p.decimalSep);
  const altExit = alternateReading(exit, p.decimalSep);
  const altPct = alternateReading(pct, p.decimalSep);
  for (const [e, x, q] of [
    [altEntry, exit, pct],
    [entry, altExit, pct],
    [altEntry, altExit, pct],
    [entry, exit, altPct],
  ] as const) {
    if (e && x && q && fit(p.isOpen ? GREY.open : GREY.closed, windowsFor(e, x), readingsOf(q)).gap === 0) {
      const changed = e !== entry ? e : x !== exit ? x : q;
      return inconclusive(`Read with the other decimal separator (${changed.text} as ${fmtSig(changed.value)}), the numbers add up: check that field.`);
    }
  }
  // An app that divides PnL by the whole account's margin prints a smaller percent with the same
  // sign; a loss shown only in red may carry no sign at all.
  const sameSign = !pct.signed || Math.sign(pct.value) === Math.sign(point);
  if (!platform && sameSign && Math.abs(pct.value) < Math.abs(point)) {
    return inconclusive("Apps that divide PnL by the whole account's margin print a smaller percent like this, and the card shows no exchange, so it is not counted.");
  }
  return { id: "math", status: "fail", title, summary: `The card shows ${pct.text}, but ${made}.`, evidence };
}

/** Ratio test with rounding: how far apart two intervals are, as a factor (1 = touching). */
function factorApart(aLo: number, aHi: number, bLo: number, bHi: number): number {
  if (aHi >= bLo && bHi >= aLo) return 1;
  if (aHi < bLo) return aHi > 0 ? bLo / aHi : Infinity;
  return bHi > 0 ? aLo / bHi : Infinity;
}

export function checkPnlAmount(p: ParsedCard, platform: string | null = null): CheckResult {
  const title = "PnL amount against margin or position size";
  const amount = p.amount;
  if (!amount) return { id: "pnl_amount", status: "skipped", title, summary: "Not checked: no PnL amount on the card.", evidence: [] };

  // margin × ROI is how exchanges define ROI, so it is the first choice.
  if (p.margin && p.pct) {
    const [mLo, mHi] = interval(p.margin);
    const [rLo, rHi] = interval(p.pct);
    // Signs are compared only when both are printed: fees and funding can flip a small result, so
    // the price move cannot stand in for a missing sign. Sizes are compared either way.
    const signKnown = p.pct.signed && amount.signed;
    const products = [mLo * rLo, mLo * rHi, mHi * rLo, mHi * rHi].map((v) => v / 100);
    const eLo = Math.min(...products);
    const eHi = Math.max(...products);
    const expected = (p.margin.value * ((rLo + rHi) / 2)) / 100;
    const formula = `${p.margin.text} × ${p.pct.text} = ${fmtSig(expected)}`;
    // Round-trip fees on the position's value: below this, opposite signs are just fees on a tiny move.
    const feeScale = p.leverage ? p.margin.value * p.leverage * 0.003 : 0;
    // Only a plain dollar amount on a dollar-margined contract can contradict margin × ROI. Coin
    // amounts, USD values of coin margins, unknown units, and a Margin column that includes margin
    // added later (size ÷ margin then disagrees with the leverage) only warn.
    const dollarContract = p.symbol?.quote === "USDT" || p.symbol?.quote === "USDC";
    const dollarAmount = !p.pnlCurrency || /^(?:USDT|USDC|USD|US\$|\$)$/i.test(p.pnlCurrency.trim());
    const plain = !amount.foreignUnit && !p.margin.foreignUnit && !p.pct.foreignUnit;
    // Only a card that shows size, margin and leverage agreeing proves the Margin column is the
    // initial margin (a topped-up isolated position shows more there than ROI is computed on).
    const marginIsInitial = sizeRatio(p)?.matches === true;
    const canFail = dollarContract && dollarAmount && plain && marginIsInitial;
    const scaleSuspects = [1e3, 1e4, 1e6, 1e8, ...(p.exit ? [p.exit.value] : [])];
    // What the price move alone gives on this margin, before any costs. An amount that matches it
    // leaves the percent as the odd figure, and the arithmetic check rules on the percent.
    let gross: [number, number] | null = null;
    if (p.leverage && p.side && p.entry && p.exit) {
      const [gLo, gHi] = roiRange(p.side, p.leverage, p.entry, p.exit).map((v) => v / 100) as [number, number];
      const g = [mLo * gLo, mLo * gHi, mHi * gLo, mHi * gHi];
      gross = [Math.min(...g), Math.max(...g)];
    }
    const position = p.leverage ? p.margin.value * p.leverage : 0;
    return judgeAmount(title, amount, eLo, eHi, formula, "margin × PnL %", {
      canFail,
      feeScale,
      scaleSuspects,
      signKnown,
      gross,
      // Costs that grow with the holding time (funding on a closed trade, borrow fees on a live perp
      // DEX position) can be in one figure and not the other, by any amount; a closed trade can also
      // have received funding, up to about 6% of the position's value (as in the arithmetic check).
      costsGrow: !p.isOpen ? "closed" : platform != null && PERP_DEX.test(platform) ? "dex" : null,
      received: p.isOpen ? 0 : 0.06 * position,
      // A live position can also show its realized PnL so far (fees and a month of funding, about 1%
      // of its value): a smaller amount may be that column rather than the PnL of the percent.
      realizedScale: p.isOpen ? 0.01 * position : 0,
    });
  }

  if (p.size && p.entry && p.exit && p.side) {
    // The size can be printed in the quote currency or in coins; try both readings.
    const [mLo, mHi] = roiRange(p.side, 1, p.entry, p.exit).map((v) => v / 100) as [number, number];
    const [eLo, eHi] = interval(p.entry);
    const [xLo, xHi] = interval(p.exit);
    const [dLo, dHi] = p.side === "long" ? [xLo - eHi, xHi - eLo] : [eLo - xHi, eHi - xLo];
    const [sLo, sHi] = interval(p.size);
    const span = (a: number, b: number, c: number, d: number): [number, number] => {
      const v = [a * c, a * d, b * c, b * d];
      return [Math.min(...v), Math.max(...v)];
    };
    const readings = [
      { label: `${p.size.text} × price move`, range: span(sLo, sHi, mLo, mHi) },
      { label: `${p.size.text} coins × (exit − entry)`, range: span(sLo, sHi, dLo, dHi) },
    ];
    const [aLo, aHi] = interval(amount);
    const best = readings.reduce((a, b) =>
      factorApart(Math.abs(aLo), Math.abs(aHi), Math.abs(b.range[0]), Math.abs(b.range[1])) <
      factorApart(Math.abs(aLo), Math.abs(aHi), Math.abs(a.range[0]), Math.abs(a.range[1]))
        ? b
        : a,
    );
    const mid = (best.range[0] + best.range[1]) / 2;
    // Sizes can be printed in contracts (0.01 BTC each on some exchanges) and closed results are net
    // of fees, so this reading only ever warns.
    return judgeAmount(title, amount, best.range[0], best.range[1], `${best.label} = ${fmtSig(mid)}`, "position size × price move", {
      canFail: false,
      feeScale: 0,
      scaleSuspects: [],
      signKnown: amount.signed,
    });
  }
  return { id: "pnl_amount", status: "skipped", title, summary: "Not checked: the card has no margin or position size to compare with.", evidence: [] };
}

interface AmountRules {
  /** Only a plain dollar amount on a dollar contract whose size, margin and leverage agree can fail. */
  canFail: boolean;
  /** Round-trip trading fees on the position's value: one figure can include them and the other not. */
  feeScale: number;
  /** Factors that look like a unit (a thousand, the coin's price) rather than an edit. */
  scaleSuspects: number[];
  /** Both the percent and the amount print a sign. */
  signKnown: boolean;
  /** What the price move alone gives on the margin, before costs. */
  gross?: [number, number] | null;
  /** Costs that grow with time and can be in one figure and not the other. */
  costsGrow?: "closed" | "dex" | null;
  /** Funding a closed trade can have received, in the amount's currency. */
  received?: number;
  /** On a live position, an amount up to this may be the realized PnL so far. */
  realizedScale?: number;
}

function judgeAmount(title: string, amount: Printed, eLo: number, eHi: number, formula: string, what: string, opts: AmountRules): CheckResult {
  const [aLo, aHi] = interval(amount);
  const evidence = [{ kind: "formula" as const, text: formula }];
  const expectedMid = (eLo + eHi) / 2;
  const slack = 0.03; // fees and the exchange's own rounding
  const out = (status: CheckResult["status"], summary: string): CheckResult => ({ id: "pnl_amount", status, title, summary, evidence });
  if (eLo <= 0 && eHi >= 0) {
    // The expected amount is about zero (a tiny price move): only a loose comparison makes sense.
    const pad = slack * Math.max(Math.abs(eLo), Math.abs(eHi));
    const ok = aHi >= eLo - pad && aLo <= eHi + pad;
    return ok ? out("pass", `${amount.text} matches ${what} (about ${fmtSig(expectedMid)}).`) : out("warn", `${amount.text} differs from ${what} (about ${fmtSig(expectedMid)}).`);
  }

  /**
   * Why a clear disagreement may still come from a genuine card, or null. "warn" when the amount
   * itself is consistent; "inconclusive" when the difference can only be explained, not checked.
   */
  const excuse = (): { status: "warn" | "inconclusive"; why: string } | null => {
    const readings: [number, number][] = amount.signed ? [[aLo, aHi]] : [[aLo, aHi], [-aHi, -aLo]];
    if (opts.gross) {
      const [gLo, gHi] = opts.gross;
      const pad = opts.feeScale + slack * Math.max(Math.abs(gLo), Math.abs(gHi));
      if (readings.some(([lo, hi]) => hi >= gLo - pad && lo <= gHi + pad)) {
        return {
          status: "warn",
          why: `It matches what the price move gives on this margin (${fmtSig((gLo + gHi) / 2)}), so the percent is the odd figure, and the arithmetic check rules on the percent.`,
        };
      }
    }
    if (opts.costsGrow) {
      // An amount below what the percent or the price move give is never counted (costs have no
      // limit); above both, only beyond the fees and the funding a closed trade can have received.
      const top = Math.max(eHi, opts.gross?.[1] ?? -Infinity) + opts.feeScale + (opts.received ?? 0);
      if (readings.some(([lo]) => lo <= top)) {
        return {
          status: "inconclusive",
          why:
            opts.costsGrow === "closed"
              ? "Funding and fees on a closed trade can be counted in one figure and not the other, so it is not counted."
              : "A perp DEX takes borrow fees from a live position, which can be counted in one figure and not the other, so it is not counted.",
        };
      }
    }
    // Realized PnL so far is small next to the PnL of a position worth sharing; an edit inflates.
    const smaller = Math.max(Math.abs(aLo), Math.abs(aHi)) < Math.min(Math.abs(eLo), Math.abs(eHi));
    if (opts.realizedScale && smaller && Math.abs(amount.value) <= opts.realizedScale) {
      return { status: "warn", why: "An amount this small may be the realized PnL so far (fees and funding), not the PnL the percent belongs to." };
    }
    return null;
  };

  // A loss shown only in red has no sign: then only the size of the amount is compared.
  if (opts.signKnown && Math.sign(amount.value) !== Math.sign(expectedMid) && Math.abs(amount.value) > amount.halfStep) {
    const clear = opts.canFail && Math.abs(amount.value) > opts.feeScale && Math.abs(expectedMid) > opts.feeScale;
    const shown = `The card shows ${amount.text}, but ${what} gives ${fmtSig(expectedMid)}`;
    if (!clear) return out("warn", `${shown}. Fees can flip the sign of a small result.`);
    const ex = excuse();
    return ex ? out(ex.status, `${shown}. ${ex.why}`) : out("fail", `${shown}: the signs differ.`);
  }
  const absA = [Math.abs(aLo), Math.abs(aHi)].sort((x, y) => x - y) as [number, number];
  const absE = [Math.abs(eLo), Math.abs(eHi)].sort((x, y) => x - y) as [number, number];
  const f = factorApart(absA[0], absA[1], absE[0] * (1 - slack), absE[1] * (1 + slack));
  if (f <= 1) return out("pass", `${amount.text} matches ${what} (${fmtSig(expectedMid)}).`);
  const away = `${amount.text} is ${f.toFixed(1)}x away from ${what} (${fmtSig(expectedMid)}).`;
  // A gap of about a thousand, ten thousand, or the coin's price looks like a unit, not an edit.
  const unitLike = opts.scaleSuspects.some((k) => k > 1 && Math.abs(Math.log(f / k)) < Math.log(1.15));
  if (f <= 5 || !opts.canFail || unitLike) {
    return out("warn", `${away} ${opts.canFail ? "Some exchanges count margin differently." : "Some exchanges print the size in contracts, and closed results are net of fees."}`);
  }
  // A small result is many times off its own fees: one figure can include them and the other not.
  const gap = Math.max(0, absA[0] - absE[1], absE[0] - absA[1]);
  if (gap <= opts.feeScale) return out("warn", `${away} The difference is within the trading fees, which one figure can include and the other not.`);
  const ex = excuse();
  if (ex) return out(ex.status, `${away} ${ex.why}`);
  return out("fail", `The card shows ${amount.text}, but ${what} gives ${fmtSig(expectedMid)} (${f.toFixed(0)}x apart).`);
}

/** Size ÷ margin in every reading of the size (quote currency, or coins at entry or exit price). */
function sizeRatio(p: ParsedCard): { label: string; value: number; matches: boolean } | null {
  if (!p.size || !p.margin || !p.leverage) return null;
  const ratios = [{ label: `${p.size.text} ÷ ${p.margin.text}`, value: p.size.value / p.margin.value }];
  for (const price of [p.entry, p.exit]) {
    if (price) ratios.push({ label: `${p.size.text} × ${price.text} ÷ ${p.margin.text}`, value: (p.size.value * price.value) / p.margin.value });
  }
  const lev = p.leverage;
  const best = ratios.reduce((a, b) => (Math.abs(Math.log(b.value / lev)) < Math.abs(Math.log(a.value / lev)) ? b : a));
  const rounding = p.size.halfStep / p.size.value + p.margin.halfStep / p.margin.value;
  return { ...best, matches: Math.abs(best.value / lev - 1) <= 0.03 + rounding };
}

export function checkSizeMargin(p: ParsedCard): CheckResult {
  const title = "Position size against margin and leverage";
  const best = sizeRatio(p);
  if (!best || !p.leverage) {
    return { id: "size_margin", status: "skipped", title, summary: "Not checked: needs size, margin and leverage on the card.", evidence: [] };
  }
  const lev = p.leverage;
  const evidence = [{ kind: "formula" as const, text: `${best.label} = ${best.value.toFixed(2)} (card: ${fmtSig(lev)}x)` }];
  if (best.matches) {
    return { id: "size_margin", status: "pass", title, summary: `Size ÷ margin = ${best.value.toFixed(2)}, as ${fmtSig(lev)}x leverage implies.`, evidence };
  }
  return {
    id: "size_margin",
    status: "warn",
    title,
    summary: `Size ÷ margin = ${best.value.toFixed(2)}, the card says ${fmtSig(lev)}x. Possible if margin was added or the exchange counts margin differently; otherwise the leverage was edited.`,
    evidence,
  };
}
