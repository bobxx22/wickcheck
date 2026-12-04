"use client";

import { CircleExclamationPoint, ClipboardPaste, Clock, PencilLine, RefreshCw, RotateCcw, ShieldCheck, TriangleExclamationPoint, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { EMPTY_CARD, type CardFields } from "@/lib/check/types";
import { prepareImage } from "@/lib/client/prepare-image";
import { EXAMPLES, type Example } from "@/lib/examples";
import type { CheckResponse } from "@/lib/server/check-card";
import type { ReadResponse } from "@/lib/server/read-image";

import { CheckCards } from "./CheckCards";
import { CoinPicker } from "./CoinPicker";
import { FieldsForm } from "./FieldsForm";
import { LastSeenPanel, type Seen } from "./LastSeenPanel";
import { PriceChart } from "./PriceChart";
import { SampleCard } from "./SampleCard";
import { VerdictPanel } from "./VerdictPanel";

type Source = { kind: "image"; url: string } | { kind: "example"; example: Example } | { kind: "manual" };
type Step = "reading" | "checking" | null;

const ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
const CANNOT_OPEN = "This image could not be opened. Use a PNG, JPEG or WebP screenshot, or enter the numbers by hand.";

/** Empty text is a field the card does not print; the check takes at most 64 characters a field. */
function clean(fields: CardFields): CardFields {
  const out: Record<string, unknown> = { ...fields };
  for (const [k, v] of Object.entries(out)) {
    if (typeof v === "string") {
      const t = v.trim().slice(0, 64);
      out[k] = t === "" ? null : t;
    }
  }
  return out as unknown as CardFields;
}

export function Checker() {
  const fileInput = useRef<HTMLInputElement | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const startedAt = useRef(0);

  const [source, setSource] = useState<Source | null>(null);
  const [fields, setFields] = useState<CardFields>(EMPTY_CARD);
  const [coinId, setCoinId] = useState<string | null>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [response, setResponse] = useState<CheckResponse | null>(null);
  const [step, setStep] = useState<Step>(null);
  const [rechecking, setRechecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [took, setTook] = useState<{ ms: number; cached: boolean } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [dragging, setDragging] = useState(false);

  // A running timer while the answer is on its way: the target is within 10 seconds.
  useEffect(() => {
    if (!step) return;
    const timer = setInterval(() => setElapsed((performance.now() - startedAt.current) / 1000), 100);
    return () => clearInterval(timer);
  }, [step]);

  // The preview lives in the browser only; free it when it is replaced.
  useEffect(() => {
    if (source?.kind !== "image") return;
    const url = source.url;
    return () => URL.revokeObjectURL(url);
  }, [source]);

  /** Check the fields against the market. A newer check cancels the one in flight. */
  const runCheck = useCallback(async (f: CardFields, opts: { coinId: string | null; seenAt: number | null; quiet: boolean }): Promise<boolean> => {
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    if (opts.quiet) setRechecking(true);
    else setStep("checking");
    try {
      const res = await fetch("/api/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fields: clean(f), postSeenAt: opts.seenAt, coinId: opts.coinId }),
        signal: ctrl.signal,
      });
      const data = (await res.json()) as CheckResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "The check failed. Try again.");
      setResponse(data);
      setError(null);
      return true;
    } catch (err) {
      if (ctrl.signal.aborted) return false;
      setError(err instanceof Error ? err.message : "The check failed. Try again.");
      return false;
    } finally {
      if (inflight.current === ctrl) {
        setRechecking(false);
        setStep(null);
      }
    }
  }, []);

  /** Start over with a new source: nothing of the previous card is kept. */
  const begin = useCallback((next: Source) => {
    if (debounce.current) clearTimeout(debounce.current);
    inflight.current?.abort();
    setSource(next);
    setFields(EMPTY_CARD);
    setCoinId(null);
    setSeen(null);
    setResponse(null);
    setError(null);
    setNotice(null);
    setTook(null);
    setElapsed(0);
    startedAt.current = performance.now();
  }, []);

  const handleImage = useCallback(
    async (file: File) => {
      if (file.type && !file.type.startsWith("image/")) {
        setError("That file is not an image. Drop a PNG, JPEG or WebP screenshot.");
        return;
      }
      begin({ kind: "image", url: URL.createObjectURL(file) });
      setStep("reading");
      let blob: Blob;
      try {
        blob = await prepareImage(file);
      } catch {
        setStep(null);
        setError(CANNOT_OPEN);
        return;
      }
      let read: ReadResponse;
      try {
        const form = new FormData();
        form.append("image", blob, "card.jpg");
        const res = await fetch("/api/read", { method: "POST", body: form });
        read = (await res.json()) as ReadResponse;
      } catch {
        read = { ok: false, code: "unavailable", error: "The screenshot could not be sent. Check the connection, or enter the numbers by hand." };
      }
      if (!read.ok) {
        setStep(null);
        setError(read.error);
        return;
      }
      setFields(read.fields);
      if (!read.isPnlCard) {
        setStep(null);
        setNotice("This image does not look like a trading position or a PnL card. You can still type its numbers in by hand.");
        return;
      }
      const done = await runCheck(read.fields, { coinId: null, seenAt: null, quiet: false });
      if (done) setTook({ ms: performance.now() - startedAt.current, cached: read.cached });
    },
    [begin, runCheck],
  );

  // Ctrl+V anywhere on the page takes a screenshot from the clipboard.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      for (const item of e.clipboardData?.items ?? []) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleImage(file);
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleImage]);

  async function pasteFromButton() {
    if (!navigator.clipboard?.read) {
      setError("Press Ctrl+V (Cmd+V on a Mac) anywhere on this page to paste a screenshot.");
      return;
    }
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) {
          const blob = await item.getType(type);
          await handleImage(new File([blob], "pasted", { type }));
          return;
        }
      }
      setError("There is no image on the clipboard. Copy a screenshot first.");
    } catch {
      setError("The browser did not allow reading the clipboard. Press Ctrl+V (Cmd+V on a Mac) on the page instead.");
    }
  }

  const loadExample = useCallback(
    async (example: Example) => {
      begin({ kind: "example", example });
      const seenAt = example.seenToday ? { t: Date.now(), how: "now" as const } : null;
      setFields(example.fields);
      setSeen(seenAt);
      const done = await runCheck(example.fields, { coinId: null, seenAt: seenAt?.t ?? null, quiet: false });
      if (done) setTook({ ms: performance.now() - startedAt.current, cached: false });
    },
    [begin, runCheck],
  );

  function enterByHand() {
    begin({ kind: "manual" });
  }

  function reset() {
    begin({ kind: "manual" });
    setSource(null);
  }

  /** An edited field is checked again after a short pause, without reading the image again. */
  function editField<K extends keyof CardFields>(key: K, value: CardFields[K]) {
    const next = { ...fields, [key]: value };
    const nextCoin = key === "symbol" ? null : coinId;
    setFields(next);
    if (key === "symbol") setCoinId(null);
    setTook(null);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void runCheck(next, { coinId: nextCoin, seenAt: seen?.t ?? null, quiet: true }), 450);
  }

  function pickCoin(id: string) {
    setCoinId(id);
    void runCheck(fields, { coinId: id, seenAt: seen?.t ?? null, quiet: true });
  }

  function changeSeen(next: Seen | null) {
    setSeen(next);
    void runCheck(fields, { coinId, seenAt: next?.t ?? null, quiet: true });
  }

  const fileInputEl = (
    <input
      ref={fileInput}
      type="file"
      accept={ACCEPT}
      className="hidden"
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) void handleImage(f);
        e.currentTarget.value = "";
      }}
    />
  );

  if (!source) {
    return (
      <section className="mx-auto max-w-[900px] px-3.5 pt-5 pb-10 sm:px-5 sm:pt-11">
        {fileInputEl}
        <div className="mx-auto mb-4 max-w-[660px] text-center sm:mb-7">
          <h1 className="text-[27px] leading-[1.1] font-medium tracking-[-0.035em] text-ink sm:text-[44px]">Did the market really go there?</h1>
          <p className="mt-2 text-[14px] leading-[1.45] text-ink-2 sm:text-[17px]">PnL screenshots lie. Drop one in and see if the market agrees.</p>
        </div>

        <div className="panel overflow-hidden">
          <div className="p-3.5 sm:p-6">
            {/* The whole zone takes a click or a dropped file; the buttons inside are the keyboard's way in. */}
            <div
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleImage(f);
              }}
              className={`flex min-h-[168px] cursor-pointer flex-col items-center justify-center rounded-[12px] border-[1.5px] border-dashed px-4 py-5 text-center transition-colors sm:min-h-[236px] sm:px-5 sm:py-7 ${
                dragging ? "border-ink bg-hover" : "border-line-strong bg-canvas hover:border-ink/60 hover:bg-subtle"
              }`}
            >
              <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-[12px] border border-line bg-card text-ink shadow-[0_1px_2px_rgba(15,17,16,0.04)]">
                <Upload className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="text-[16px] font-medium tracking-[-0.015em] text-ink sm:text-[17px]">
                Drop a PnL screenshot, press <kbd className="rounded border border-line-strong bg-card px-1.5 py-0.5 font-mono text-[12px] text-ink">Ctrl+V</kbd>, or choose an image
              </div>
              <p className="mt-1 text-[13px] text-muted">A share card or a positions screen from any exchange. PNG, JPEG or WebP.</p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#272a28]"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Choose image
                </button>
                <button
                  type="button"
                  onClick={() => void pasteFromButton()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-line-strong bg-card px-4 text-[13.5px] font-medium text-ink transition-colors hover:bg-hover"
                >
                  <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                  Paste
                </button>
                <button
                  type="button"
                  onClick={enterByHand}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink"
                >
                  <PencilLine className="h-4 w-4" aria-hidden="true" />
                  Enter numbers by hand
                </button>
              </div>
            </div>
            {error && (
              <p role="alert" className="mt-3 flex items-start gap-2 rounded-[10px] border border-bad/25 bg-bad/6 px-3.5 py-2.5 text-[13px] text-bad">
                <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {error}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-subtle px-4 py-3.5 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow mr-1">Try a sample</span>
              {EXAMPLES.map((ex) => (
                <button key={ex.id} type="button" className="chip" onClick={() => void loadExample(ex)}>
                  {ex.label}
                  <span className="font-mono text-[10px] text-muted">sample</span>
                </button>
              ))}
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-good" aria-hidden="true" />
              Images are never stored; names are not read
            </span>
          </div>
        </div>

        <div className="mt-14 border-t border-line pt-10">
          <div className="eyebrow mb-2">How it works</div>
          <h2 className="mb-7 text-[24px] leading-[1.18] font-normal tracking-[-0.03em] text-ink sm:text-[32px]">The verdict comes from plain arithmetic and market candles.</h2>
          <div className="grid grid-cols-1 gap-7 md:grid-cols-3 md:gap-9">
            <div>
              <div className="eyebrow mb-1.5">01 · Read</div>
              <h3 className="mb-1.5 text-[16px] font-semibold tracking-[-0.015em] text-ink">Only what the card prints</h3>
              <p className="text-[14px] leading-[1.55] text-ink-2">
                The numbers are read into fields you can correct. Nothing is guessed: what the card does not print stays empty.
              </p>
            </div>
            <div>
              <div className="eyebrow mb-1.5">02 · Check</div>
              <h3 className="mb-1.5 text-[16px] font-semibold tracking-[-0.015em] text-ink">Math and the market</h3>
              <p className="text-[14px] leading-[1.55] text-ink-2">
                The percent against the prices and the leverage, and the prices against CoinGecko and the exchange&apos;s own candles. Every finding shows its numbers
                and its source.
              </p>
            </div>
            <div>
              <div className="eyebrow mb-1.5">03 · When</div>
              <h3 className="mb-1.5 text-[16px] font-semibold tracking-[-0.015em] text-ink">When the market was last there</h3>
              <p className="text-[14px] leading-[1.55] text-ink-2">
                Most cards hide the date. Wickcheck finds when the market was last at the card&apos;s prices, so a win from weeks ago shown as today&apos;s stands out.
              </p>
            </div>
          </div>
          <p className="inset mt-9 px-4 py-3.5 text-[13px] text-ink-2">
            <strong className="font-medium text-ink">The limit:</strong> a careful fake built on real prices, or a trade on a demo account, passes these checks.
            &ldquo;No contradictions found&rdquo; is not proof that the trade happened.
          </p>
        </div>
      </section>
    );
  }

  const report = response?.report ?? null;
  return (
    <section className="mx-auto max-w-[1160px] px-3.5 py-5 sm:px-5 sm:py-7">
      {fileInputEl}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={reset} className="chip">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Check another
          </button>
          <button type="button" onClick={() => fileInput.current?.click()} className="chip">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Upload a screenshot
          </button>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] text-muted tabular-nums" aria-live="polite">
          {rechecking && (
            <span className="inline-flex items-center gap-1 text-ink">
              <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
              Checking again…
            </span>
          )}
          {took && !step && !rechecking && (
            <span className="inline-flex items-center gap-1 rounded border border-line bg-subtle px-2 py-0.5">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {(took.ms / 1000).toFixed(1)} s{took.cached ? " · read before" : ""}
            </span>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="mb-4 flex items-start gap-2.5 rounded-[12px] border border-bad/25 bg-bad/6 px-4 py-3 text-[13.5px] text-bad">
          <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
      {notice && (
        <p role="status" className="mb-4 flex items-start gap-2.5 rounded-[12px] border border-warn/25 bg-warn/7 px-4 py-3 text-[13.5px] text-warn">
          <TriangleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
        <aside className="order-2 space-y-4 lg:order-1">
          {source.kind === "image" && (
            <div className="panel p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="eyebrow">Your screenshot</span>
                <span className="text-[11px] text-muted">Kept in this browser only</span>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview, never uploaded or optimized */}
              <img src={source.url} alt="The screenshot being checked" className="max-h-[300px] w-full rounded-[8px] border border-line bg-ink/[0.03] object-contain" />
            </div>
          )}
          {source.kind === "example" && <SampleCard example={source.example} />}
          {response?.coin && <CoinPicker coin={response.coin} selected={coinId} onPick={pickCoin} />}
          <div className="panel p-4">
            <div className="mb-3">
              <div className="eyebrow">{source.kind === "manual" ? "The card's numbers" : "Read from the card"}</div>
              <p className="mt-0.5 text-[12px] text-muted">Type them exactly as printed. Every change is checked again.</p>
            </div>
            <FieldsForm fields={fields} onChange={editField} />
          </div>
        </aside>

        <div className="order-1 min-w-0 space-y-4 lg:order-2">
          {step ? (
            <div className="panel p-8 text-center sm:p-10" role="status">
              <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-line border-t-ink" aria-hidden="true" />
              <div className="text-[17px] font-medium text-ink">{step === "reading" ? "Reading the card…" : "Checking market candles…"}</div>
              <p className="mt-1.5 font-mono text-[12px] text-muted tabular-nums">{elapsed.toFixed(1)} s</p>
            </div>
          ) : report ? (
            <>
              <VerdictPanel report={report} />
              <LastSeenPanel report={report} seen={seen} onSeen={changeSeen} />
              {report.chart && (
                <PriceChart
                  chart={report.chart}
                  printed={{ Entry: fields.entryPrice, Current: fields.exitPrice, Exit: fields.exitPrice, Liquidation: fields.liquidationPrice }}
                />
              )}
              <CheckCards checks={report.checks} />
              <div className="space-y-1 px-1 text-[11.5px] text-muted">
                <p>
                  Sources: {report.sources.length ? report.sources.join(", ") : "none"}. Not financial or trading advice.
                </p>
                {response?.notes.map((n, i) => (
                  <p key={i}>{n}</p>
                ))}
              </div>
            </>
          ) : (
            <div className="panel p-8 text-center">
              <div className="eyebrow mb-1.5">Ready when the numbers are</div>
              <h2 className="text-[20px] font-medium text-ink">Fill in the card&apos;s numbers</h2>
              <p className="mx-auto mt-1.5 max-w-[420px] text-[14px] text-muted">
                The pair, side, leverage, entry and exit prices and the PnL % are enough to start. Or try a sample:
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {EXAMPLES.map((ex) => (
                  <button key={ex.id} type="button" className="chip" onClick={() => void loadExample(ex)}>
                    {ex.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
