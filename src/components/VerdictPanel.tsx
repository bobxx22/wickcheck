import { ArrowRight, CircleExclamationPoint, CircleQuestionMark, RefreshCw, SearchCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode, Ref } from "react";

import type { CheckReport } from "@/lib/check/types";
import { VERDICT_MEANING, VERDICT_STYLE } from "@/lib/client/format";

// A pass is "searched, nothing found": the tick sits inside a magnifier, not alone as a seal of approval.
const ICON = {
  mismatch: CircleExclamationPoint,
  no_contradictions: SearchCheck,
  not_enough_data: CircleQuestionMark,
};

interface Props {
  report: CheckReport;
  /** The numbers on screen changed since this report, or the check of the new ones failed. */
  stale: "checking" | "failed" | null;
  /** Why the check of the new numbers failed. */
  failure?: string | null;
  onRetry: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
  /** Under the limit: the share actions, only while the verdict is current. */
  footer?: ReactNode;
}

/** One large verdict, what it means in plain words, why, and the limit of the check right under it. */
export function VerdictPanel({ report, stale, failure, onRetry, headingRef, footer }: Props) {
  const style = VERDICT_STYLE[report.verdict];
  const Icon = ICON[report.verdict];
  // A pass lists every check that agreed: the first few say enough.
  const reasons = report.verdict === "no_contradictions" ? report.reasons.slice(0, 3) : report.reasons;
  return (
    <section className="panel overflow-hidden">
      <div className={`h-1 ${stale ? "bg-line-strong" : style.line}`} />
      {stale && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-subtle px-5 py-2.5 text-[13px] text-ink-2 sm:px-6">
          <span className="inline-flex items-center gap-1.5">
            {stale === "checking" && <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            {stale === "checking"
              ? "Out of date: checking the new numbers…"
              : `Out of date: these results are for the previous numbers. ${failure ?? "The new check failed."}`}
          </span>
          {stale === "failed" && (
            <button type="button" onClick={onRetry} className="chip h-7 text-[12px]">
              Try again
            </button>
          )}
        </div>
      )}
      <div className={`p-5 sm:p-7 ${stale ? "opacity-55" : ""}`}>
        <div
          className={`mb-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium uppercase tracking-[0.08em] ${style.color} ${style.tint}`}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          {style.tag}
        </div>
        <h2 ref={headingRef} tabIndex={-1} className={`text-[28px] font-medium leading-[1.1] tracking-[-0.035em] outline-none sm:text-[38px] ${style.color}`}>
          {report.verdictLabel}
        </h2>
        <p className="mt-2.5 max-w-[62ch] text-[15px] leading-[1.5] text-ink">
          <strong className="font-semibold">What this means:</strong> {VERDICT_MEANING[report.verdict]}
        </p>
        {reasons.length > 0 && (
          <ul className="mt-3 space-y-1.5 text-[14px] leading-[1.45] text-ink-2">
            {reasons.map((r, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-0.5 select-none text-muted" aria-hidden="true">
                  –
                </span>
                <span>{r}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="inset mt-4 space-y-1.5 px-3.5 py-3 text-[13px] leading-[1.5] text-ink-2">
          <p>
            <strong className="font-semibold text-ink">
              {report.verdict === "no_contradictions" ? "Why there is no “Confirmed”." : "The limit of the check."}
            </strong>{" "}
            {report.disclaimer}
          </p>
          <p>
            What does show a trade is the exchange&apos;s own record of it. On Phoenix, a perpetuals exchange on Solana, that record is public: anyone can read
            a wallet&apos;s trades. {/* A new tab: this result stays where it is. */}
            <Link
              href="/wallet"
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-1 font-medium text-ink underline decoration-line-strong underline-offset-2 hover:decoration-ink"
            >
              See a wallet&apos;s record
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </Link>
          </p>
        </div>
        {!stale && footer}
      </div>
    </section>
  );
}
