"use client";

import { ArrowUpRight, CircleCheck, Search, WalletMinimal } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { parseCard } from "@/lib/check/parse";
import type { CardFields, CheckResult } from "@/lib/check/types";
import { fmtAgo, fmtDay, fmtPrice, fmtUsd } from "@/lib/client/format";
import type { WalletCheck } from "@/lib/server/check-card";
import { SOLANA_ADDRESS, shortAddress } from "@/lib/wallet/address";
import type { Agreement, PositionMatch } from "@/lib/wallet/match";

interface Props {
  /** The wallet the current check asked about. */
  asked: string | null;
  /** What that check found in it (null before an answer). */
  found: WalletCheck | null;
  /** The numbers the answer was computed for. */
  card: CardFields;
  /** The liquidation path check of the same answer: whether the times were put to use. */
  liqPath: CheckResult | null;
  onWallet: (address: string | null) => void;
}

/** "Dec 4, 16:06:38 UTC": Phoenix keeps times to the second. */
const when = (t: number) => `${fmtDay(t)}, ${new Date(t).toISOString().slice(11, 19)} UTC`;

/** The wallet's average with two more decimals than the card prints, so the rounding shows. */
function like(value: number, printedDecimals: number | undefined): string {
  if (printedDecimals == null) return fmtPrice(value);
  const d = Math.min(8, printedDecimals + 2);
  return value.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

const MARK: Record<Agreement, { text: string; className: string }> = {
  agrees: { text: "same", className: "text-good" },
  differs: { text: "differs", className: "text-warn" },
  not_on_card: { text: "not on the card", className: "text-muted" },
  open: { text: "live price", className: "text-muted" },
};

function Row({ label, card, wallet, agreement }: { label: string; card: string | null; wallet: string; agreement: Agreement }) {
  return (
    <tr className="border-t border-line">
      <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted">
        {label}
      </th>
      <td className="py-1.5 pr-3 font-mono tabular-nums text-ink">{card ?? "–"}</td>
      <td className="py-1.5 pr-3 font-mono tabular-nums text-ink">{wallet}</td>
      <td className={`py-1.5 text-[12px] ${MARK[agreement].className}`}>{MARK[agreement].text}</td>
    </tr>
  );
}

function Position({ m, card }: { m: PositionMatch; card: CardFields }) {
  const p = m.position;
  const printed = parseCard(card);
  const held = p.closedAt != null ? fmtAgo(p.closedAt - p.openedAt) : null;
  return (
    <div className="inset px-3.5 py-3">
      <p className="text-[13.5px] leading-[1.5] text-ink">
        <span className="font-medium">
          {p.market} {p.side}
        </span>
        {p.subaccount > 0 ? " (isolated)" : ""}, opened {when(p.openedAt)}
        {p.closedAt != null ? `, closed ${when(p.closedAt)} (held ${held})` : ", still open"}
        {p.closeReason && p.closeReason !== "closed" ? `, ended by ${p.closeReason === "adl" ? "auto-deleverage" : p.closeReason}` : ""}.
      </p>
      <table className="mt-2 w-full text-[12.5px]">
        <thead>
          <tr className="text-left text-[11px] text-muted">
            <th className="pb-1 font-normal" />
            <th className="pb-1 pr-3 font-normal">Card</th>
            <th className="pb-1 pr-3 font-normal">Wallet</th>
            <th className="pb-1 font-normal" />
          </tr>
        </thead>
        <tbody>
          <Row label="Entry" card={card.entryPrice} wallet={like(p.entryPrice, printed.entry?.decimals)} agreement={m.entry} />
          <Row
            label={p.status === "open" ? "Exit so far" : "Exit (average)"}
            card={card.exitPrice}
            wallet={p.exitPrice != null ? like(p.exitPrice, printed.exit?.decimals) : "–"}
            agreement={m.exit}
          />
          {m.date !== "not_on_card" && <Row label="Date" card={card.datetimeText} wallet={when(p.closedAt ?? p.openedAt)} agreement={m.date} />}
        </tbody>
      </table>
      {p.status === "closed" && (
        <p className="mt-2 text-[12.5px] leading-[1.45] text-ink-2">
          Result <span className={`font-mono font-medium ${p.netPnl >= 0 ? "text-good" : "text-bad"}`}>{fmtUsd(p.netPnl)}</span> after fees and funding (before them{" "}
          {fmtUsd(p.realizedPnl)}; fees {fmtUsd(p.fees, false)}; funding {fmtUsd(p.funding)}).
        </p>
      )}
    </div>
  );
}

/** Which of the trade's times the check took, and what the liquidation check did with them. */
function timesNote(c: WalletCheck, m: PositionMatch, liq: CheckResult | null, card: CardFields): string {
  const p = m.position;
  const out: string[] = [];
  if (c.times.exit != null) out.push("The check took the trade's opening and closing times from the wallet.");
  else if (c.result?.live)
    out.push(
      p.status === "closed"
        ? "The card shows a live position, so only the opening time was taken: the position closed after the screenshot."
        : "The card shows a live position, still open in the wallet, so only its opening time was taken.",
    );
  else if (m.exit === "not_on_card") out.push("The card prints no exit price, so only the opening time was taken.");
  else if (p.status === "open") out.push("The position is still partly open in the wallet, so only its opening time was taken.");
  else out.push("The card's exit is not the position's average exit (it may show one fill of several), so only the opening time was taken.");
  const conflict = c.cross && card.marginMode === "isolated";
  if (liq && liq.status !== "skipped") {
    out.push(c.times.exit != null ? "The liquidation check above followed the price from the opening to the closing." : "The liquidation check above started from the opening.");
  } else if (c.cross && liq?.summary.startsWith("Cross margin")) {
    out.push(
      `${conflict ? "The card says isolated margin, but the wallet holds the position in its cross-margin account" : "The position is in Phoenix's cross-margin account"}: its liquidation depends on the whole account, not on the card's leverage, so the liquidation check does not apply.`,
    );
  } else if (liq) {
    out.push(`The liquidation check did not run: ${liq.summary}`);
  }
  return out.join(" ");
}

/**
 * Looks for the card's trade in a Phoenix wallet. A match gives the trade's real opening time, and
 * its closing for a closed trade, which the checks above then use. It never changes the verdict,
 * and it does not show who owns the wallet.
 */
export function WalletMatchPanel({ asked, found, card, liqPath, onWallet }: Props) {
  const inputId = useId();
  const problemId = useId();
  const [text, setText] = useState(asked ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const current = found && found.address === asked ? found : null;

  function submit() {
    const address = text.trim();
    if (!SOLANA_ADDRESS.test(address)) {
      setProblem("That is not a Solana wallet address (32 to 44 letters and digits).");
      return;
    }
    setProblem(null);
    onWallet(address);
  }

  const result = current?.result ?? null;
  const used = current?.used ? (result?.matches.find((m) => m.position.id === current.used) ?? null) : null;
  return (
    <section className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="eyebrow inline-flex items-center gap-1.5">
          <WalletMinimal className="h-3.5 w-3.5" aria-hidden="true" />
          Is this trade in a Phoenix wallet?
        </h3>
        {used && (
          <span className="inline-flex items-center gap-1 rounded border border-good/25 bg-good/8 px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase text-good">
            <CircleCheck className="h-3 w-3" aria-hidden="true" />
            Found
          </span>
        )}
      </div>
      <p className="mt-1 text-[12.5px] text-muted">Optional. Paste the wallet the trade is said to be from. Read only: nothing to connect or sign.</p>
      <form
        className="mt-2.5 flex flex-wrap items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          Solana wallet address
        </label>
        <input
          id={inputId}
          className="field h-8 min-w-0 flex-1 basis-[240px] font-mono text-[12px]"
          placeholder="Solana wallet address"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={problem != null}
          aria-describedby={problem ? problemId : undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="chip h-8 text-[12.5px]">
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          Find the trade
        </button>
        {asked && (
          <button
            type="button"
            className="px-1 text-[12px] text-muted underline underline-offset-2 hover:text-ink"
            onClick={() => {
              setText("");
              onWallet(null);
            }}
          >
            Clear
          </button>
        )}
      </form>
      {problem && (
        <p id={problemId} role="alert" className="mt-2 text-[12.5px] text-bad">
          {problem}
        </p>
      )}

      {current && (
        <div className="mt-3 space-y-2.5">
          {current.error && (
            <p role="alert" className="text-[13px] text-bad">
              {current.error}
            </p>
          )}
          {result?.unusable && <p className="text-[13px] text-ink-2">{result.unusable}</p>}
          {used && (
            <>
              <Position m={used} card={card} />
              <p className="text-[12.5px] leading-[1.45] text-ink-2">{timesNote(current, used, liqPath, card)}</p>
            </>
          )}
          {!used && result && !result.unusable && result.matches.length > 0 && (
            <>
              <p className="text-[13px] leading-[1.5] text-ink-2">
                {result.fits === 1
                  ? "One position fits the card's prices but not its date, so the check did not take its times:"
                  : `${result.fits} positions fit the card, so the check did not take times from any of them${result.fits > result.matches.length ? `. The ${result.matches.length} closest:` : ":"}`}
              </p>
              {result.matches.map((m) => (
                <Position key={m.position.id} m={m} card={card} />
              ))}
            </>
          )}
          {result && !result.unusable && result.matches.length === 0 && !current.error && (
            <p className="text-[13px] leading-[1.5] text-ink-2">
              Not among the {current.read} latest positions of {shortAddress(current.address)}
              {current.truncated ? " (older ones were not read)" : ""}: {result.inMarket} in {result.market}, none with this side and price.
              {result.noEntry
                ? " The card prints no entry, so its exit was compared with each position's average exit; a position closed in several fills has an average that no single fill shows."
                : ""}{" "}
              On its own that says nothing about the card: the trade can be in another wallet, older, or on another exchange.
            </p>
          )}
          {!current.error && (
            <p className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
              <span>Shows that a trade is in this wallet, not who owns the wallet.</span>
              <Link href={`/wallet?address=${encodeURIComponent(current.address)}`} className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-ink">
                This wallet&apos;s whole history
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
