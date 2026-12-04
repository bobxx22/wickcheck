"use client";

import { Calendar, Clock } from "lucide-react";
import { useId } from "react";

import type { CheckReport } from "@/lib/check/types";
import { fmtSpan, STATUS_STYLE } from "@/lib/client/format";

/**
 * When the user saw the post. A day ("yesterday") is a window: the check calls the screenshot older
 * only if it is older than the window's start, and fresh only if fresh at its end.
 */
export interface Seen {
  t: number;
  from: number | null;
  how: "now" | "yesterday" | "picked";
}

interface Props {
  report: CheckReport;
  seen: Seen | null;
  /** The report was computed with a post time: its "last" is the last time before the post. */
  reportBeforePost: boolean;
  onSeen: (seen: Seen | null) => void;
}

/** Nothing before 2017: there is no perpetual futures history to compare with. */
const EARLIEST = Date.UTC(2017, 0, 1);

/** A local "YYYY-MM-DDTHH:MM" for a datetime-local input. */
function toLocalInput(t: number): string {
  return new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Yesterday in local time, from its first minute to its last. */
function yesterday(): Seen {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const start = new Date(midnight);
  start.setDate(start.getDate() - 1);
  return { t: midnight.getTime() - 60_000, from: start.getTime(), how: "yesterday" };
}

/**
 * The main answer: when the market was last at the card's prices. The question "when did you see
 * this post?" turns it into how much older than the post the screenshot is. It never changes the
 * verdict.
 */
export function LastSeenPanel({ report, seen, reportBeforePost, onSeen }: Props) {
  const inputId = useId();
  const fresh = report.checks.find((c) => c.id === "freshness");
  const entryCheck = report.checks.find((c) => c.id === "entry_before_exit");
  const entryLine = report.lastSeen?.entryBefore && entryCheck?.status === "pass" ? entryCheck.summary : null;
  const exit = report.lastSeen?.exit ?? null;
  const shown = fresh && fresh.status !== "skipped" ? fresh : null;
  const badge = shown && reportBeforePost && (shown.status === "pass" || shown.status === "warn") ? STATUS_STYLE[shown.status] : null;

  return (
    <section className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="eyebrow">{reportBeforePost ? "Last at these prices before you saw the post" : "When the market was last at these prices"}</h3>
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
          <span className="text-[13.5px] font-medium text-ink">When did you see this post?</span>
          <span className="text-[12px] text-muted">Optional. It never changes the verdict.</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button type="button" className="chip h-7 text-[12px]" aria-pressed={seen?.how === "now"} onClick={() => onSeen({ t: Date.now(), from: null, how: "now" })}>
            Just now
          </button>
          <button type="button" className="chip h-7 text-[12px]" aria-pressed={seen?.how === "yesterday"} onClick={() => onSeen(yesterday())}>
            Yesterday
          </button>
          <label htmlFor={inputId} className="sr-only">
            Date and time you saw the post, in your local time
          </label>
          <input
            id={inputId}
            type="datetime-local"
            min="2017-01-01T00:00"
            className="field h-7 w-auto rounded-full px-2.5 font-mono text-[12px]"
            value={seen?.how === "picked" ? toLocalInput(seen.t) : ""}
            onChange={(e) => {
              const t = e.target.value ? new Date(e.target.value).getTime() : NaN;
              onSeen(Number.isFinite(t) && t >= EARLIEST ? { t: Math.min(t, Date.now()), from: null, how: "picked" } : null);
            }}
          />
          <span className="text-[11.5px] text-muted">your local time</span>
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
