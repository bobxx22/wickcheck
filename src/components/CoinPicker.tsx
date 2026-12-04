"use client";

import { useState } from "react";

import type { CoinChoice } from "@/lib/check/types";
import { fmtPrice } from "@/lib/client/format";

function fmtCap(n: number | null): string {
  if (!n) return "no market cap";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B cap`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M cap`;
  return `$${Math.round(n / 1e3)}K cap`;
}

/** A ticker several coins share: the user picks, the check does not guess. */
export function CoinPicker({ coin, selected, onPick }: { coin: CoinChoice; selected: string | null; onPick: (id: string) => void }) {
  const [opened, setOpened] = useState(false);
  const ambiguous = coin.confidence === "ambiguous";
  if (coin.alternatives.length < 2) {
    // With no other coin to offer, still say which coin a pick put in use.
    return selected ? <p className="px-1 text-[12.5px] text-ink-2">Checked as {coin.name}, your pick.</p> : null;
  }
  const mustPick = ambiguous && !selected;
  const misfit = ambiguous && selected != null;
  const open = opened || mustPick || misfit;
  // Nothing is shown as picked before the user picks, when the check could not decide.
  const active = selected ?? (ambiguous ? null : coin.id);
  return (
    <section className={`rounded-[14px] border p-3.5 ${ambiguous ? "border-warn/30 bg-warn/7" : "border-line bg-card"}`}>
      {mustPick || misfit ? (
        <>
          <h3 className="eyebrow mb-1">Pick the coin</h3>
          <p className="mb-2.5 text-[12.5px] text-ink-2">
            {misfit
              ? `The card's prices do not fit ${coin.name}, so the market is not counted. Pick another coin?`
              : `Several coins use the ticker ${coin.symbol}. Pick the one the card means: until then the market is not counted.`}
          </p>
        </>
      ) : (
        <button type="button" className="text-left text-[12.5px] text-ink-2 underline underline-offset-2 hover:text-ink" onClick={() => setOpened((v) => !v)} aria-expanded={open}>
          {selected ? `Checked as ${coin.name}, your pick. Change it?` : `Checked as ${coin.name}. Several coins use ${coin.symbol}: pick another?`}
        </button>
      )}
      {open && (
        <div className={`flex max-h-[220px] flex-col gap-1.5 overflow-y-auto ${mustPick || misfit ? "" : "mt-2.5"}`}>
          {coin.alternatives.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => onPick(a.id)}
              aria-pressed={active === a.id}
              className={`flex w-full items-center justify-between gap-2 rounded-[8px] border px-2.5 py-2 text-left text-[12.5px] transition-colors ${
                active === a.id ? "border-ink bg-subtle font-medium text-ink" : "border-line bg-card text-ink-2 hover:border-line-strong"
              }`}
            >
              <span className="truncate">
                {a.name} <span className="font-mono text-[11px] text-muted">{fmtCap(a.marketCap)}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                {a.price != null && `$${fmtPrice(a.price)}`}
                {a.plausible && <span className="rounded bg-good/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-good">fits</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
