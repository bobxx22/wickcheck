import type { CheckResult, CheckStatus, Evidence } from "@/lib/check/types";
import { fmtPrice, fmtSpan, STATUS_STYLE } from "@/lib/client/format";

/** What decided the verdict first, then what agreed, then notes. */
const ORDER: CheckStatus[] = ["fail", "inconclusive", "warn", "pass", "info"];
const DAY = 86_400_000;

function EvidenceLine({ e }: { e: Evidence }) {
  if (e.kind === "formula") {
    return <div className="inset mt-2.5 overflow-x-auto whitespace-nowrap px-3 py-2 font-mono text-[12px] tabular-nums text-ink">{e.text}</div>;
  }
  if (e.kind === "note") return <p className="mt-2 text-[12.5px] leading-[1.45] text-muted">{e.text}</p>;
  const when = fmtSpan({ start: e.from, end: e.to, resolutionMs: e.to - e.from >= DAY && e.from % DAY === 0 ? DAY : 3_600_000 });
  return (
    <p className="mt-2 text-[12.5px] leading-[1.45] text-ink-2">
      <span className="font-mono tabular-nums text-ink">{when}</span> · {e.source}: {fmtPrice(e.low)} – {fmtPrice(e.high)}
      <span className="text-muted">
        {" "}
        (the card&apos;s price on that scale: {fmtPrice(e.price)}
        {e.note ? `; ${e.note}` : ""})
      </span>
    </p>
  );
}

function CheckCard({ index, check }: { index: number; check: CheckResult }) {
  const style = STATUS_STYLE[check.status];
  return (
    <article className="panel p-4">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <h4 className="eyebrow">
          {String(index).padStart(2, "0")} · {check.title}
        </h4>
        <span className={`rounded border px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase ${style.className}`}>{style.label}</span>
      </div>
      <p className="text-[14.5px] font-medium leading-[1.45] text-ink">{check.summary}</p>
      {check.evidence.map((e, i) => (
        <EvidenceLine key={i} e={e} />
      ))}
    </article>
  );
}

/** Every check with its numbers and sources; checks that could not run are folded away. */
export function CheckCards({ checks }: { checks: CheckResult[] }) {
  const shown = checks.filter((c) => c.id !== "freshness" && c.status !== "skipped").sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const skipped = checks.filter((c) => c.status === "skipped" && c.id !== "freshness");
  return (
    <section className="space-y-3" aria-label="The checks">
      {shown.map((c, i) => (
        <CheckCard key={c.id} index={i + 1} check={c} />
      ))}
      {skipped.length > 0 && (
        <details className="panel px-4 py-3">
          <summary className="cursor-pointer text-[13px] font-medium text-ink-2">Not checked ({skipped.length})</summary>
          <ul className="mt-2 space-y-1.5 text-[13px] text-ink-2">
            {skipped.map((c) => (
              <li key={c.id}>
                <span className="font-medium text-ink">{c.title}.</span> {c.summary}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
