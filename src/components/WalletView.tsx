"use client";

import { CircleExclamationPoint, Search } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { fmtAgo, fmtDay, fmtPrice, fmtUsd, fmtUtc } from "@/lib/client/format";
import { SOLANA_ADDRESS, shortAddress } from "@/lib/wallet/address";
import type { WalletHistory, WalletPosition } from "@/lib/wallet/phoenix";
import type { WalletSummary } from "@/lib/wallet/summary";

interface Answer {
  history: WalletHistory;
  summary: WalletSummary;
}

const SHOWN = 20;
const NOT_ADDRESS = "That is not a Solana wallet address (32 to 44 letters and digits).";
const READ_FAILED = "The wallet could not be read. Check the connection and try again.";

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" }) {
  return (
    <div className="inset px-3.5 py-3">
      <div className="eyebrow">{label}</div>
      <div
        className={`mt-1 font-mono text-[20px] font-semibold tabular-nums tracking-[-0.02em] ${tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink"}`}
      >
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[12px] leading-[1.4] text-muted">{sub}</div>}
    </div>
  );
}

const tone = (n: number) => (n > 0 ? "good" : n < 0 ? "bad" : undefined);
const ending = (p: WalletPosition) =>
  p.status === "open"
    ? "open"
    : p.closeReason === "liquidated"
      ? "liquidated"
      : p.closeReason === "adl"
        ? "auto-deleveraged"
        : p.closeReason === "reversed"
          ? "reversed"
          : "";

/**
 * A wallet's Phoenix perpetuals positions, newest first, read only: what its closed trades add up to after
 * fees and funding, the worst one, the share of winners, and the trades themselves.
 */
export function WalletView() {
  const inputId = useId();
  const router = useRouter();
  const fromLink = useSearchParams().get("address")?.trim() ?? "";
  const [text, setText] = useState(fromLink);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const inflight = useRef<AbortController | null>(null);
  const loaded = useRef<string | null>(null);

  const load = useCallback(async (address: string) => {
    loaded.current = address;
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setLoading(true);
    setError(null);
    setAll(false);
    // One controller for both a newer request and the time limit (AbortSignal.any is too new for
    // some of the browsers this site supports).
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, 25_000);
    try {
      const res = await fetch(`/api/wallet?address=${encodeURIComponent(address)}`, { signal: ctrl.signal });
      const body = (await res.json().catch(() => null)) as (Answer & { error?: string }) | null;
      // Stopped while the body was read: a newer request, or the time limit.
      if (ctrl.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (res.ok && body?.history) {
        setAnswer(body);
      } else {
        setAnswer(null);
        // Only the server's own words are shown; anything else gets the plain message.
        setError(typeof body?.error === "string" ? body.error : READ_FAILED);
      }
    } catch {
      if (ctrl.signal.aborted && !timedOut) return;
      setAnswer(null);
      setError(timedOut ? "Reading the wallet took too long. Try again." : READ_FAILED);
    } finally {
      clearTimeout(timer);
      if (inflight.current === ctrl) {
        inflight.current = null;
        setLoading(false);
      }
    }
  }, []);

  // An address in the link is read on arrival (after the first render).
  useEffect(() => {
    if (!fromLink || loaded.current === fromLink || !SOLANA_ADDRESS.test(fromLink)) return;
    const timer = setTimeout(() => {
      setText(fromLink);
      void load(fromLink);
    }, 0);
    return () => clearTimeout(timer);
  }, [fromLink, load]);

  function submit() {
    const address = text.trim();
    if (!SOLANA_ADDRESS.test(address)) {
      setError(NOT_ADDRESS);
      return;
    }
    router.replace(`/wallet?address=${encodeURIComponent(address)}`, {
      scroll: false,
    });
    void load(address);
  }

  const h = answer?.history;
  const s = answer?.summary;
  const rows = h ? (all ? h.positions : h.positions.slice(0, SHOWN)) : [];
  return (
    <section className="mx-auto max-w-[1160px] px-3.5 pt-7 pb-16 sm:px-6 sm:pt-16 sm:pb-24">
      <div className="mx-auto mb-8 max-w-[860px] text-center sm:mb-12">
        <h1 className="text-[38px] leading-[1.02] font-medium tracking-[-0.04em] text-ink sm:text-[60px] lg:text-[72px]">The record, not one card</h1>
        <p className="mx-auto mt-4 max-w-[52ch] text-[16px] leading-[1.6] text-ink/75 sm:mt-6 sm:text-[19px]">
          Paste a Solana wallet to see its Phoenix perpetuals trades, newest first: the result after fees, the worst trade, the share of winners. Read only:
          nothing to connect or sign.
        </p>
      </div>

      <div className="glow mx-auto max-w-[920px]">
        <div className="panel p-3.5 sm:p-5">
          <form
            className="flex flex-wrap items-center gap-2"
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
              className="field h-11 min-w-0 flex-1 basis-[280px] font-mono text-[13px]"
              placeholder="Solana wallet address"
              autoComplete="off"
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" disabled={loading} className="btn-primary h-11 w-full shrink-0 sm:w-auto">
              <Search className="h-4 w-4" aria-hidden="true" />
              {loading ? "Reading Phoenix…" : "Show history"}
            </button>
          </form>
          {error && (
            <p role="alert" className="mt-3 flex items-start gap-2 rounded-[12px] border border-bad/25 bg-bad/6 px-3.5 py-2.5 text-[13px] text-bad">
              <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {error}
            </p>
          )}
        </div>
      </div>

      <div aria-live="polite" aria-busy={loading} className="mt-6">
        {h && s && (
          <div className="space-y-4">
            <div className="panel p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
                  <span className="font-mono">{shortAddress(h.address)}</span> on Phoenix
                </h2>
                <span className="text-[12px] text-muted">
                  {h.positions.length === 0
                    ? "No Phoenix positions"
                    : `${h.truncated ? `The latest ${h.positions.length} positions` : `All ${h.positions.length} positions`}${s.first != null ? `, since ${fmtDay(s.first)}` : ""}`}
                </span>
              </div>
              {h.positions.length === 0 ? (
                <p className="mt-2 text-[14px] text-ink-2">
                  This wallet has no Phoenix perpetuals positions. A trade from it would have to be on another exchange or in another wallet.
                </p>
              ) : (
                <>
                  <div className="mt-3.5 grid grid-cols-2 gap-2.5 md:grid-cols-3">
                    <Tile label="Closed trades" value={String(s.closed)} sub={s.open ? `${s.open} still open` : undefined} />
                    <Tile
                      label="Result"
                      value={fmtUsd(s.net)}
                      tone={tone(s.net)}
                      sub={`after ${fmtUsd(s.fees, false)} of fees and ${fmtUsd(s.funding)} funding`}
                    />
                    <Tile
                      label="Winning trades"
                      value={s.winShare != null ? `${Math.round(s.winShare * 100)}%` : "–"}
                      sub={`${s.wins} won, ${s.losses} lost after fees`}
                    />
                    <Tile
                      label="Worst trade"
                      value={s.worst ? fmtUsd(s.worst.netPnl) : "–"}
                      tone={s.worst ? "bad" : undefined}
                      sub={s.worst ? `${s.worst.market} ${s.worst.side}, ${fmtDay(s.worst.closedAt ?? s.worst.openedAt)}` : "No losing trade"}
                    />
                    <Tile
                      label="Best trade"
                      value={s.best ? fmtUsd(s.best.netPnl) : "–"}
                      tone={s.best ? "good" : undefined}
                      sub={s.best ? `${s.best.market} ${s.best.side}, ${fmtDay(s.best.closedAt ?? s.best.openedAt)}` : "No winning trade"}
                    />
                    <Tile label="Liquidations" value={String(s.liquidated)} sub="positions ended by a liquidation or auto-deleverage" />
                  </div>
                  {h.totals && (
                    <p className="inset mt-3 px-3.5 py-2.5 text-[13px] leading-[1.5] text-ink-2">
                      <strong className="font-medium text-ink">Whole account since {fmtDay(h.totals.since)}:</strong> Phoenix counts{" "}
                      <span className="font-mono">{fmtUsd(h.totals.realizedPnl + h.totals.funding)}</span> of PnL, which leaves out trading fees. With{" "}
                      <span className="font-mono">{fmtUsd(h.totals.fees, false)}</span> of fees taken off, trading made{" "}
                      <span className={`font-mono font-medium ${h.totals.net >= 0 ? "text-good" : "text-bad"}`}>{fmtUsd(h.totals.net)}</span>.
                    </p>
                  )}
                </>
              )}
            </div>

            {h.positions.length > 0 && (
              <div className="panel overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-[12.5px]">
                    <caption className="sr-only">Positions, newest first. Times in UTC; results after fees and funding.</caption>
                    <thead className="bg-subtle text-left">
                      <tr className="text-[11px] tracking-[0.04em] text-muted uppercase">
                        <th className="px-4 py-2.5 font-mono font-semibold">Closed, UTC</th>
                        <th className="px-2 py-2.5 font-mono font-semibold">Market</th>
                        <th className="px-2 py-2.5 text-right font-mono font-semibold">Result</th>
                        <th className="px-2 py-2.5 font-mono font-semibold">Held</th>
                        <th className="px-2 py-2.5 text-right font-mono font-semibold">Entry</th>
                        <th className="px-2 py-2.5 text-right font-mono font-semibold">Exit</th>
                        <th className="px-4 py-2.5 font-mono font-semibold" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((p) => (
                        <tr key={p.id} className="border-t border-line">
                          <td className="px-4 py-2 font-mono whitespace-nowrap tabular-nums text-ink-2">
                            {p.closedAt != null ? fmtUtc(p.closedAt).replace(" UTC", "") : "–"}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-ink">
                            {p.market} <span className={p.side === "long" ? "text-good" : "text-bad"}>{p.side}</span>
                            {p.subaccount > 0 && <span className="text-muted"> · isolated</span>}
                          </td>
                          <td
                            className={`px-2 py-2 text-right font-mono font-medium whitespace-nowrap tabular-nums ${p.status === "open" ? "text-muted" : p.netPnl >= 0 ? "text-good" : "text-bad"}`}
                          >
                            {p.status === "open" ? "–" : fmtUsd(p.netPnl)}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap text-ink-2">{fmtAgo((p.closedAt ?? h.readAt) - p.openedAt)}</td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-ink">{fmtPrice(p.entryPrice)}</td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-ink">{p.exitPrice != null ? fmtPrice(p.exitPrice) : "–"}</td>
                          <td className="px-4 py-2 text-[12px] whitespace-nowrap text-muted">{ending(p)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {h.positions.length > SHOWN && (
                  <div className="border-t border-line px-4 py-2.5">
                    <button type="button" className="chip h-7 text-[12px]" onClick={() => setAll((v) => !v)}>
                      {all ? `Show the latest ${SHOWN}` : `Show all ${h.positions.length}`}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1 px-1 text-[11.5px] text-muted">
              <p>
                Only this wallet&apos;s Phoenix account (cross margin and isolated subaccounts). Other wallets of the same trader are not visible from here, so
                this is not a trader&apos;s whole record.
              </p>
              <p>Results count trading fees and funding. Data: Phoenix public API, read {fmtUtc(h.readAt)}. Not financial or trading advice.</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
