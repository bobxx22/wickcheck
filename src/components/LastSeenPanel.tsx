"use client";

import { Calendar, Clock } from "lucide-react";
import { useId } from "react";

import type { CheckReport } from "@/lib/check/types";
import { fmtSpan, STATUS_STYLE } from "@/lib/client/format";

/** When the user saw the post, and how they said it. */
export interface Seen {
  t: number;
  how: "now" | "yesterday" | "picked";
}

interface Props {
  report: CheckReport;
  seen: Seen | null;
  onSeen: (seen: Seen | null) => void;
}

/** A local "YYYY-MM-DDTHH:MM" for a datetime-local input. */
function toLocalInput(t: number): string {
  return new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The last minute of yesterday, local time: the latest the post can have been seen. */
function endOfYesterday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime() - 60_000;
}

/**
 * The main answer: when the market was last at the card's prices. The question "when did you see
 * this post?" turns it into how much older than the post the screenshot is. It never changes the
 * verdict.
 */
export function LastSeenPanel({ report, seen, onSeen }: Props) {
  const inputId = useId();
  const fresh = report.checks.find((c) => c.id === "freshness");
  const entryCheck = report.checks.find((c) => c.id === "entry_before_exit");
  const entryLine = report.lastSeen?.entryBefore && entryCheck?.status === "pass" ? entryCheck.summary : null;
  const exit = report.lastSeen?.exit ?? null;
  const shown = fresh && fresh.status !== "skipped" ? fresh : null;
  const badge = shown && seen && (shown.status === "pass" || shown.status === "warn") ? STATUS_STYLE[shown.status] : null;

  return (
    <section className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="eyebrow">When the market was last at these prices</h3>
        {badge && shown && (
          <span className={`rounded border px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase ${badge.className}`}>
            {shown.status === "pass" ? "Fresh" : "Needs a look"}
          </span>
        )}
      </div>
      {exit && (
        <p className="mt-2 flex items-start gap-2 font-mono text-[15px] font-medium tabular-nums text-ink">
          <Clock className="mt-1 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <span>{fmtSpan(exit)}</span>
        </p>
      )}
      <p className="mt-1.5 text-[14px] leading-[1.5] text-ink-2">
        {shown?.summary ?? fresh?.summary ?? "The card's price could not be placed in the market's history."}
      </p>
      {entryLine && <p className="mt-1 text-[13px] text-muted">{entryLine}</p>}

      <div className="mt-4 border-t border-line pt-3.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Calendar className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <label htmlFor={inputId} className="text-[13.5px] font-medium text-ink">
            When did you see this post?
          </label>
          <span className="text-[12px] text-muted">Optional. It never changes the verdict.</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button type="button" className="chip h-7 text-[12px]" aria-pressed={seen?.how === "now"} onClick={() => onSeen({ t: Date.now(), how: "now" })}>
            Just now
          </button>
          <button
            type="button"
            className="chip h-7 text-[12px]"
            aria-pressed={seen?.how === "yesterday"}
            onClick={() => onSeen({ t: endOfYesterday(), how: "yesterday" })}
          >
            Yesterday
          </button>
          <input
            id={inputId}
            type="datetime-local"
            aria-label="Date and time you saw the post"
            className="field h-7 w-auto rounded-full px-2.5 font-mono text-[12px]"
            value={seen ? toLocalInput(seen.t) : ""}
            onChange={(e) => {
              const t = e.target.value ? new Date(e.target.value).getTime() : NaN;
              onSeen(Number.isFinite(t) ? { t: Math.min(t, Date.now()), how: "picked" } : null);
            }}
          />
          {seen && (
            <button type="button" className="px-1 text-[12px] text-muted underline underline-offset-2 hover:text-ink" onClick={() => onSeen(null)}>
              Clear
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
