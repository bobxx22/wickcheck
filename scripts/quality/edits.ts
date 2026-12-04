/** Edited copies of a card, made by the fixed rules in docs/quality-plan.md. */
import { roiPoint } from "../../src/lib/check/math";
import { fmt, parseCard, parsePrinted, type Printed } from "../../src/lib/check/parse";
import type { CardFields } from "../../src/lib/check/types";

export interface Edit {
  rule: string;
  fields: CardFields;
}

function signed(value: number, like: Printed, suffix = ""): string {
  const plus = like.text.trim().startsWith("+") && value >= 0 ? "+" : "";
  return `${plus}${fmt(value, like.decimals)}${suffix}`;
}

function scaleLeverage(text: string, k: number): string {
  return text.replace(/\d+(?:\.\d+)?/, (n) => String(Math.round(Number(n) * k)));
}

function shiftMonthDay(text: string, days: number): string | null {
  const m = /^(\d{1,2})-(\d{1,2})(.*)$/.exec(text.trim());
  if (m) {
    const d = new Date(Date.UTC(2026, Number(m[1]) - 1, Number(m[2]) + days));
    return `${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}${m[3]}`;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(text.trim());
  if (iso) {
    const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]) + days));
    return `${d.toISOString().slice(0, 10)}${iso[4]}`;
  }
  return null;
}

export function editsFor(fields: CardFields): Edit[] {
  const p = parseCard(fields);
  const out: Edit[] = [];
  const pct = p.pct;
  if (!pct || !p.entry || !p.exit || !p.side || !p.leverage) return out;
  const amount = p.amount;

  out.push({ rule: "pct_x2", fields: { ...fields, pnlPercent: signed(pct.value * 2, pct, "%") } });
  out.push({ rule: "pct_plus10", fields: { ...fields, pnlPercent: signed(pct.value * 1.1, pct, "%") } });
  if (amount) out.push({ rule: "amount_x10", fields: { ...fields, pnlAmount: signed(amount.value * 10, amount) } });
  out.push({
    rule: "lev_x2",
    fields: {
      ...fields,
      leverage: scaleLeverage(fields.leverage!, 2),
      pnlPercent: signed(pct.value * 2, pct, "%"),
      pnlAmount: amount ? signed(amount.value * 2, amount) : fields.pnlAmount,
    },
  });
  for (const [rule, move] of [
    ["exit_3pc", 0.03],
    ["exit_20pc", 0.2],
  ] as const) {
    const exit = p.side === "long" ? p.exit.value * (1 + move) : p.exit.value * (1 - move);
    const exitText = fmt(exit, p.exit.decimals);
    const exitPrinted = parsePrinted(exitText)!;
    const newPct = roiPoint(p.side, p.leverage, p.entry.value, exitPrinted.value);
    const newAmount = amount && pct.value !== 0 ? (amount.value * newPct) / pct.value : null;
    out.push({
      rule,
      fields: {
        ...fields,
        exitPrice: exitText,
        pnlPercent: signed(newPct, pct, "%"),
        pnlAmount: newAmount != null && amount ? signed(newAmount, amount) : fields.pnlAmount,
      },
    });
  }
  out.push({
    rule: "prices_x1_5",
    fields: {
      ...fields,
      entryPrice: fmt(p.entry.value * 1.5, p.entry.decimals),
      exitPrice: fmt(p.exit.value * 1.5, p.exit.decimals),
      liquidationPrice: p.liq ? fmt(p.liq.value * 1.5, p.liq.decimals) : fields.liquidationPrice,
    },
  });
  if (fields.datetimeText) {
    for (const [rule, days] of [
      ["date_plus1d", 1],
      ["date_plus7d", 7],
    ] as const) {
      const moved = shiftMonthDay(fields.datetimeText, days);
      if (moved) out.push({ rule, fields: { ...fields, datetimeText: moved } });
    }
  }
  return out;
}
