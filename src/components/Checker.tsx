"use client";

import {
  Calculator,
  CircleExclamationPoint,
  ClipboardPaste,
  Clock,
  Clock3,
  Link2,
  PencilLine,
  RefreshCw,
  RotateCcw,
  ScanText,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { EMPTY_CARD, type CardFields } from "@/lib/check/types";
import { HEIF_NAME, ImageOpenError, prepareImage, type Prepared } from "@/lib/client/prepare-image";
import { decodeShared, type Shared } from "@/lib/client/share-link";
import { EXAMPLES, type Example } from "@/lib/examples";
import type { CheckResponse } from "@/lib/server/check-card";
import type { ReadResponse } from "@/lib/server/read-image";

import { CheckCards } from "./CheckCards";
import { CoinPicker } from "./CoinPicker";
import { FieldsForm } from "./FieldsForm";
import { LastSeenPanel, type Seen } from "./LastSeenPanel";
import { PriceChart } from "./PriceChart";
import { SampleCard } from "./SampleCard";
import { ShareBar } from "./ShareBar";
import { VerdictPanel } from "./VerdictPanel";
import { WalletMatchPanel } from "./WalletMatchPanel";

type Source = { kind: "image"; url: string } | { kind: "example"; example: Example } | { kind: "manual" } | { kind: "link" };
type Step = "opening" | "reading" | "checking" | null;

const STEP_LABEL: Record<NonNullable<Step>, string> = {
  opening: "Opening the HEIC photo…",
  reading: "Reading the card…",
  checking: "Checking market candles…",
};

/** What a check was asked about. A report is shown as current only while the screen still asks the same. */
interface Asked {
  fields: CardFields;
  seenAt: number | null;
  seenFrom: number | null;
  coinId: string | null;
  /** A Phoenix wallet the trade may be in. */
  wallet: string | null;
}

const NOTHING: Asked = {
  fields: EMPTY_CARD,
  seenAt: null,
  seenFrom: null,
  coinId: null,
  wallet: null,
};
const ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
/**
 * iPhone photos are HEIC. Offered only where the browser cannot open HEIC itself (Chrome, Edge,
 * Firefox): Safari and every iPhone or iPad browser hand the page a JPEG copy when HEIC is not
 * asked for, and Safari has been reported to turn PNGs into HEIC when it is.
 */
const ACCEPT_HEIF = `${ACCEPT},image/heic,image/heif,.heic,.heif`;
const CANNOT_OPEN = "This image could not be opened. Use a PNG, JPEG, WebP or HEIC image, or enter the numbers by hand.";
const CANNOT_OPEN_HEIC =
  "This HEIC photo could not be opened. Take a screenshot of it or save it as JPEG, then try again. You can also enter the numbers by hand.";
const NOT_A_CARD = "This picture does not look like a PnL card. Upload another screenshot, try a sample, or type the numbers in by hand.";
const CHECK_FAILED = "The check could not be finished. Check the connection and try again.";

const HOW_IT_WORKS = [
  {
    n: "01",
    Icon: ScanText,
    title: "Only what the card prints",
    text: "A smaller copy of the screenshot goes once to a reading service, which copies the numbers into fields you can correct. Nothing is guessed, names are left out, and the image is not kept.",
  },
  {
    n: "02",
    Icon: Calculator,
    title: "Math and the market",
    text: "The percent against the prices and the leverage, and the prices against CoinGecko and the exchange's own candles. Every finding shows its numbers and its source.",
  },
  {
    n: "03",
    Icon: Clock3,
    title: "When the market was last there",
    text: "Most cards hide the date. Wickcheck finds when the market was last at the card's prices, so a win from weeks ago shown as today's stands out.",
  },
];

/** Safari on a Mac, or any browser on an iPhone or iPad (an iPad reports itself as a Mac with a touch screen). */
function appleWebKit(): boolean {
  const ua = navigator.userAgent;
  const iosDevice = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const macSafari = /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg\/|OPR\/|Firefox/.test(ua);
  return iosDevice || macSafari;
}

/** The screenshot as the user's browser shows it; a file it cannot show (HEIC in Chrome) gets a note instead. */
function Preview({ url }: { url: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <p className="rounded-[8px] border border-line bg-subtle px-3 py-6 text-center text-[12.5px] text-muted">This browser cannot show this file as it is.</p>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a local preview, never uploaded or optimized
    <img
      src={url}
      alt="The screenshot being checked"
      onError={() => setBroken(true)}
      className="max-h-[300px] w-full rounded-[8px] border border-line bg-ink/[0.03] object-contain"
    />
  );
}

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

function sameAsked(a: Asked, b: Asked): boolean {
  return (
    a.seenAt === b.seenAt &&
    a.seenFrom === b.seenFrom &&
    a.coinId === b.coinId &&
    a.wallet === b.wallet &&
    JSON.stringify(clean(a.fields)) === JSON.stringify(clean(b.fields))
  );
}

/** The JSON of an answer, or null for anything else (a platform error page, an empty body). */
async function jsonOf<T>(res: Response): Promise<T | null> {
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** A failure whose message is meant for the user. */
class Shown extends Error {}

export function Checker() {
  const fileInput = useRef<HTMLInputElement | null>(null);
  const chooseButton = useRef<HTMLButtonElement | null>(null);
  const verdictHeading = useRef<HTMLHeadingElement | null>(null);
  const workArea = useRef<HTMLDivElement | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const startedAt = useRef(0);
  /** Bumped for every new card: a late answer about an earlier card is dropped. */
  const generation = useRef(0);
  /** What the screen asks now, kept up to date by every handler (a timer reads it when it fires). */
  const latest = useRef<Asked>(NOTHING);
  const focusVerdict = useRef(false);
  const focusHome = useRef(false);
  /** The card the results area was last focused for: a new preview of the same card keeps the focus where it is. */
  const focusedCard = useRef(0);
  const fieldsArea = useRef<HTMLElement | null>(null);
  /** False once the page is left: a photo still being opened is then not sent for reading. */
  const mounted = useRef(false);

  const [source, setSource] = useState<Source | null>(null);
  const [fields, setFields] = useState<CardFields>(EMPTY_CARD);
  const [coinId, setCoinId] = useState<string | null>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [wallet, setWallet] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{
    data: CheckResponse;
    asked: Asked;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<Step>(null);
  const [rechecking, setRechecking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The reader saw no trading card in the image. */
  const [notCard, setNotCard] = useState(false);
  const [took, setTook] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [dragging, setDragging] = useState(false);
  /** The one live region screen readers follow: steps, then the verdict. */
  const [announce, setAnnounce] = useState("");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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

  // Focus follows the work: the results area for a new card (the first field when typing by hand),
  // the verdict once it arrives, the first button when back on the home screen.
  useEffect(() => {
    if (!source) {
      if (focusHome.current) chooseButton.current?.focus();
      focusHome.current = false;
      return;
    }
    if (focusedCard.current === generation.current) return;
    focusedCard.current = generation.current;
    if (source.kind === "manual") fieldsArea.current?.querySelector<HTMLInputElement>("input")?.focus();
    else workArea.current?.focus();
  }, [source]);
  useEffect(() => {
    if (answer && focusVerdict.current) {
      focusVerdict.current = false;
      verdictHeading.current?.focus();
    }
  }, [answer]);

  /** Check what the screen asks. A newer check cancels the one in flight. */
  const runCheck = useCallback(async (asked: Asked, quiet: boolean): Promise<boolean> => {
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, 25_000);
    if (quiet) setRechecking(true);
    else {
      setStep("checking");
      setAnnounce("Checking market candles");
    }
    try {
      const res = await fetch("/api/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fields: clean(asked.fields),
          postSeenAt: asked.seenAt,
          postSeenFrom: asked.seenFrom,
          coinId: asked.coinId,
          wallet: asked.wallet,
        }),
        signal: ctrl.signal,
      });
      const data = await jsonOf<CheckResponse & { error?: string }>(res);
      if (!res.ok || !data?.report) throw new Shown(data?.error ?? CHECK_FAILED);
      setAnswer({ data, asked });
      setFailed(false);
      setError(null);
      setAnnounce(`Verdict: ${data.report.verdictLabel}`);
      return true;
    } catch (err) {
      if (ctrl.signal.aborted && !timedOut) return false;
      const message = timedOut ? "The check took too long. Try again." : err instanceof Shown ? err.message : CHECK_FAILED;
      setFailed(true);
      setError(message);
      setAnnounce(message);
      return false;
    } finally {
      clearTimeout(timer);
      if (inflight.current === ctrl) {
        inflight.current = null;
        setRechecking(false);
        setStep(null);
      }
    }
  }, []);

  const cancelPending = useCallback(() => {
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = null;
    setPending(false);
  }, []);

  /** Start over with a new source: nothing of the previous card is kept. Returns the card's number. */
  const begin = useCallback(
    (next: Source): number => {
      cancelPending();
      inflight.current?.abort();
      inflight.current = null;
      generation.current += 1;
      latest.current = NOTHING;
      // Someone typing the numbers keeps the focus; a read card or a sample hands it to the verdict.
      focusVerdict.current = next.kind !== "manual";
      setSource(next);
      setFields(EMPTY_CARD);
      setCoinId(null);
      setSeen(null);
      setWallet(null);
      setAnswer(null);
      setFailed(false);
      setError(null);
      setNotCard(false);
      setTook(null);
      setElapsed(0);
      setStep(null);
      setRechecking(false);
      startedAt.current = performance.now();
      return generation.current;
    },
    [cancelPending],
  );

  const handleImage = useCallback(
    async (file: File) => {
      if (file.type && !file.type.startsWith("image/") && !HEIF_NAME.test(file.name)) {
        setError("That file is not an image. Use a PNG, JPEG, WebP or HEIC image.");
        return;
      }
      const card = begin({ kind: "image", url: URL.createObjectURL(file) });
      const current = () => mounted.current && generation.current === card;
      setStep("reading");
      setAnnounce("Reading the card");
      let prepared: Prepared;
      try {
        prepared = await prepareImage(file, () => {
          if (!current()) return;
          setStep("opening");
          setAnnounce("Opening the HEIC photo");
        });
      } catch (err) {
        if (!current()) return;
        focusVerdict.current = false;
        setStep(null);
        const message = err instanceof ImageOpenError && err.heif ? CANNOT_OPEN_HEIC : CANNOT_OPEN;
        setError(message);
        setAnnounce(message);
        return;
      }
      if (!current()) return;
      if (prepared.converted) {
        // The browser cannot show the original: the preview becomes the copy that is sent.
        setSource({ kind: "image", url: URL.createObjectURL(prepared.blob) });
        setStep("reading");
        setAnnounce("Reading the card");
      }
      let read: ReadResponse;
      try {
        const form = new FormData();
        form.append("image", prepared.blob, "card.jpg");
        const res = await fetch("/api/read", {
          method: "POST",
          body: form,
          signal: AbortSignal.timeout(20_000),
        });
        read = (await jsonOf<ReadResponse>(res)) ?? {
          ok: false,
          code: "unavailable",
          error: "Reading screenshots is not available right now. Enter the numbers by hand.",
        };
      } catch (err) {
        const late = err instanceof DOMException && err.name === "TimeoutError";
        read = {
          ok: false,
          code: "unavailable",
          error: late
            ? "Reading the screenshot took too long. Try again, or enter the numbers by hand."
            : "The screenshot could not be sent. Check the connection, or enter the numbers by hand.",
        };
      }
      if (!current()) return;
      if (!read.ok) {
        // The user types the numbers next: the focus stays with them.
        focusVerdict.current = false;
        setStep(null);
        setError(read.error);
        setAnnounce(read.error);
        return;
      }
      cancelPending();
      latest.current = { ...NOTHING, fields: read.fields };
      setFields(read.fields);
      if (!read.isPnlCard) {
        focusVerdict.current = false;
        setStep(null);
        setNotCard(true);
        setAnnounce(NOT_A_CARD);
        return;
      }
      const done = await runCheck(latest.current, false);
      if (done && current()) setTook(performance.now() - startedAt.current);
    },
    [begin, cancelPending, runCheck],
  );

  // Ctrl+V on the page takes a screenshot from the clipboard; a paste into a field stays a paste.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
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

  /** The file dialog. Which types it offers is decided here, in the browser, when it opens. */
  function chooseFile() {
    const input = fileInput.current;
    if (!input) return;
    input.accept = appleWebKit() ? ACCEPT : ACCEPT_HEIF;
    input.click();
  }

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
      const card = begin({ kind: "example", example });
      const seenNow: Seen | null = example.seenToday ? { t: Date.now(), from: null, how: "now" } : null;
      latest.current = {
        ...NOTHING,
        fields: example.fields,
        seenAt: seenNow?.t ?? null,
      };
      setFields(example.fields);
      setSeen(seenNow);
      const done = await runCheck(latest.current, false);
      if (done && generation.current === card) setTook(performance.now() - startedAt.current);
    },
    [begin, runCheck],
  );

  /** Numbers from a shared link: shown as they came and checked again here, never trusted. */
  const loadShared = useCallback(
    async (shared: Shared) => {
      const card = begin({ kind: "link" });
      latest.current = {
        ...NOTHING,
        fields: shared.fields,
        seenAt: shared.seenAt,
        seenFrom: shared.seenFrom,
        coinId: shared.coinId,
      };
      setFields(shared.fields);
      setCoinId(shared.coinId);
      setSeen(shared.seenAt != null ? { t: shared.seenAt, from: shared.seenFrom, how: "picked" } : null);
      const done = await runCheck(latest.current, false);
      if (done && generation.current === card) setTook(performance.now() - startedAt.current);
    },
    [begin, runCheck],
  );

  // A link to a result carries its numbers in the address; the address is cleaned once they are
  // taken. After the first render, and only once even when React runs effects twice in development.
  useEffect(() => {
    const shared = decodeShared(window.location.search);
    if (!shared) return;
    const timer = setTimeout(() => {
      window.history.replaceState(null, "", window.location.pathname);
      void loadShared(shared);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadShared]);

  function reset() {
    begin({ kind: "manual" });
    focusHome.current = true;
    setSource(null);
  }

  /** An edited field is checked again after a short pause, without reading the image again. */
  function editField<K extends keyof CardFields>(key: K, value: CardFields[K]) {
    const next = { ...latest.current.fields, [key]: value };
    latest.current = {
      ...latest.current,
      fields: next,
      coinId: key === "symbol" ? null : latest.current.coinId,
    };
    setFields(next);
    if (key === "symbol") setCoinId(null);
    setTook(null);
    if (debounce.current) clearTimeout(debounce.current);
    setPending(true);
    debounce.current = setTimeout(() => {
      debounce.current = null;
      setPending(false);
      void runCheck(latest.current, true);
    }, 450);
  }

  function checkNow() {
    cancelPending();
    void runCheck(latest.current, true);
  }

  function pickCoin(id: string) {
    latest.current = { ...latest.current, coinId: id };
    setCoinId(id);
    checkNow();
  }

  function changeWallet(next: string | null) {
    latest.current = { ...latest.current, wallet: next };
    setWallet(next);
    checkNow();
  }

  function changeSeen(next: Seen | null) {
    latest.current = {
      ...latest.current,
      seenAt: next?.t ?? null,
      seenFrom: next?.from ?? null,
    };
    setSeen(next);
    checkNow();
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
  const liveRegion = (
    <p role="status" aria-live="polite" className="sr-only">
      {announce}
    </p>
  );

  if (!source) {
    return (
      <section className="mx-auto max-w-[1160px] px-3.5 pt-7 pb-16 sm:px-6 sm:pt-16 sm:pb-24">
        {fileInputEl}
        {liveRegion}
        <div className="mx-auto mb-8 max-w-[860px] text-center sm:mb-12">
          <h1 className="text-[38px] leading-[1.02] font-medium tracking-[-0.04em] text-ink sm:text-[60px] lg:text-[72px]">Did the market really go there?</h1>
          <p className="mx-auto mt-4 max-w-[36ch] text-[17px] leading-[1.55] text-ink/75 sm:mt-6 sm:text-[22px]">
            PnL screenshots lie. Drop one in and see if the market agrees.
          </p>
        </div>

        <div className="glow mx-auto max-w-[920px]">
          <div className="panel">
            <div className="p-2.5 sm:p-3.5">
              {/* The whole zone takes a click or a dropped file; the buttons inside are the keyboard's way in. */}
              <div
                onClick={chooseFile}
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
                className={`flex min-h-[220px] cursor-pointer flex-col items-center justify-center rounded-[18px] border-[1.5px] border-dashed px-4 py-7 text-center transition-colors sm:min-h-[280px] sm:px-8 sm:py-9 ${
                  dragging ? "border-ink/60 bg-white" : "border-ink/15 bg-white/55 hover:border-ink/30 hover:bg-white/80"
                }`}
              >
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-white text-ink shadow-[var(--shadow-panel)]">
                  <Upload className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="text-[18px] font-medium tracking-[-0.02em] text-ink sm:text-[21px]">
                  Drop a PnL screenshot, press <kbd className="rounded-md bg-ink/[0.07] px-1.5 py-0.5 font-mono text-[13px] text-ink">Ctrl+V</kbd>, or choose an
                  image
                </div>
                <p className="mt-2 text-[14px] text-muted">A share card or a positions screen from any exchange. PNG, JPEG, WebP or HEIC.</p>
                <div
                  className="mt-6 flex w-full flex-col items-stretch justify-center gap-2.5 sm:w-auto sm:flex-row sm:items-center"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button ref={chooseButton} type="button" onClick={chooseFile} className="btn-primary sm:min-w-[180px]">
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    Choose image
                  </button>
                  <button type="button" onClick={() => void pasteFromButton()} className="btn-secondary">
                    <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
                    Paste
                  </button>
                  <button
                    type="button"
                    onClick={() => begin({ kind: "manual" })}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-[8px] px-4 text-[15px] text-ink-2 transition-colors hover:bg-ink/[0.05] hover:text-ink"
                  >
                    <PencilLine className="h-4 w-4" aria-hidden="true" />
                    Enter numbers by hand
                  </button>
                </div>
              </div>
              {error && (
                <p role="alert" className="mt-3 flex items-start gap-2 rounded-[12px] border border-bad/25 bg-bad/6 px-3.5 py-2.5 text-[13.5px] text-bad">
                  <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {error}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink/[0.06] px-4 py-4 sm:px-6">
              <div className="flex flex-wrap items-center gap-2">
                <span className="eyebrow mr-1">Try a sample</span>
                {EXAMPLES.map((ex) => (
                  <button key={ex.id} type="button" className="chip" onClick={() => void loadExample(ex)}>
                    {ex.label}
                    <span className="rounded-full bg-lime/40 px-1.5 py-px text-[10.5px] font-medium text-ink/70">sample</span>
                  </button>
                ))}
              </div>
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted">
                <ShieldCheck className="h-4 w-4 shrink-0 text-lime-deep" aria-hidden="true" />
                Images are never stored; names are not copied
              </span>
            </div>
          </div>
        </div>

        <div className="mt-20 sm:mt-32">
          <div className="mx-auto mb-9 max-w-[760px] text-center sm:mb-12">
            <h2 className="text-[30px] leading-[1.2] font-medium tracking-[-0.03em] text-ink sm:text-[48px]">How it works</h2>
            <p className="mt-3 text-[17px] leading-[1.55] text-ink/75 sm:text-[21px]">The verdict comes from plain arithmetic and market candles.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-5">
            {HOW_IT_WORKS.map(({ n, Icon, title, text }) => (
              <div key={n} className="panel p-3">
                <div className="inset inset-glow relative flex h-[148px] items-center justify-center">
                  <span className="absolute top-3.5 left-4 font-mono text-[12px] text-muted">{n}</span>
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-ink shadow-[var(--shadow-panel)]">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                </div>
                <div className="px-2.5 pt-5 pb-3">
                  <h3 className="text-[20px] leading-[1.4] font-medium tracking-[-0.02em] text-ink sm:text-[21px]">{title}</h3>
                  <p className="mt-2 text-[15px] leading-[1.7] tracking-[-0.01em] text-ink/75">{text}</p>
                </div>
              </div>
            ))}
          </div>
          <p className="panel mx-auto mt-5 px-5 py-4 text-[14px] leading-[1.6] text-ink/75 sm:px-6">
            <strong className="font-medium text-ink">The limit:</strong> a careful fake built on real prices, or a trade on a demo account, passes these checks.
            So &ldquo;No contradictions found&rdquo; is the best a screenshot can get, and it is not proof that the trade happened.
          </p>
        </div>
      </section>
    );
  }

  const report = answer?.data.report ?? null;
  const asked: Asked = {
    fields,
    seenAt: seen?.t ?? null,
    seenFrom: seen?.from ?? null,
    coinId,
    wallet,
  };
  // Only a Phoenix trade can be in a Phoenix wallet; a card that names no exchange may be one.
  const maybePhoenix = !fields.platform?.trim() || /phoenix/i.test(fields.platform);
  const outOfDate = answer != null && (failed || pending || rechecking || !sameAsked(answer.asked, asked));
  const stale = outOfDate ? (failed && !pending && !rechecking ? "failed" : "checking") : null;
  return (
    <section className="mx-auto max-w-[1160px] px-3.5 py-5 sm:px-5 sm:py-7">
      {fileInputEl}
      {liveRegion}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={reset} className="chip">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Check another
          </button>
          <button type="button" onClick={chooseFile} className="chip">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Upload a screenshot
          </button>
        </div>
        {took != null && !step && !stale && (
          <span className="inline-flex items-center gap-1 rounded border border-line bg-subtle px-2 py-0.5 font-mono text-[11px] text-muted tabular-nums">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {(took / 1000).toFixed(1)} s
          </span>
        )}
      </div>

      {error && !report && (
        <p role="alert" className="mb-4 flex items-start gap-2.5 rounded-[16px] border border-bad/25 bg-bad/6 px-4 py-3 text-[13.5px] text-bad">
          <CircleExclamationPoint className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
        {/* The results come first for reading and the keyboard; on wide screens they sit on the right. */}
        <div ref={workArea} tabIndex={-1} className="min-w-0 space-y-4 outline-none lg:order-2" aria-busy={step != null}>
          {step ? (
            <div className="panel p-8 text-center sm:p-10">
              <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-line border-t-ink" aria-hidden="true" />
              <div className="text-[17px] font-medium text-ink">{STEP_LABEL[step]}</div>
              <p className="mt-1.5 font-mono text-[12px] text-muted tabular-nums" aria-hidden="true">
                {elapsed.toFixed(1)} s
              </p>
            </div>
          ) : report && answer ? (
            <>
              <VerdictPanel
                report={report}
                stale={stale}
                failure={error}
                onRetry={checkNow}
                headingRef={verdictHeading}
                footer={<ShareBar key={answer.data.checkedAt} report={report} asked={answer.asked} checkedAt={answer.data.checkedAt} />}
              />
              <div className={stale ? "space-y-4 opacity-55" : "space-y-4"}>
                <LastSeenPanel report={report} seen={seen} reportBeforePost={answer.asked.seenAt != null} onSeen={changeSeen} />
                {(maybePhoenix || wallet) && (
                  <WalletMatchPanel
                    asked={wallet}
                    found={answer.data.wallet ?? null}
                    card={answer.asked.fields}
                    liqPath={report.checks.find((c) => c.id === "liq_path") ?? null}
                    onWallet={changeWallet}
                  />
                )}
                {report.chart && (
                  <PriceChart
                    chart={report.chart}
                    beforePost={answer.asked.seenAt != null}
                    printed={{
                      Entry: answer.asked.fields.entryPrice,
                      Current: answer.asked.fields.exitPrice,
                      Exit: answer.asked.fields.exitPrice,
                      Liquidation: answer.asked.fields.liquidationPrice,
                    }}
                  />
                )}
                <CheckCards checks={report.checks} />
                <div className="space-y-1 px-1 text-[11.5px] text-muted">
                  <p>Sources: {report.sources.length ? report.sources.join(", ") : "none"}. Not financial or trading advice.</p>
                  {answer.data.notes.map((n, i) => (
                    <p key={i}>{n}</p>
                  ))}
                </div>
              </div>
            </>
          ) : notCard && !rechecking && !pending ? (
            <div className="panel p-6 sm:p-8">
              <div className="eyebrow mb-1.5">What to upload</div>
              <h2 className="text-[20px] font-medium tracking-[-0.02em] text-ink">This picture doesn&apos;t look like a PnL card</h2>
              <p className="mt-2 max-w-[62ch] text-[14px] leading-[1.55] text-ink-2">
                A PnL card is the picture an exchange app makes when you share a position or a closed trade: look for a share button on the position, or on the
                trade in the history. It shows the pair, long or short, the leverage, the entry and exit prices and the profit or loss in percent. A screenshot
                of the open positions screen works too.
              </p>
              <p className="mt-2 max-w-[62ch] text-[14px] leading-[1.55] text-ink-2">
                If the card is inside a chat or a post, crop the screenshot to the card.
              </p>
              <button type="button" onClick={chooseFile} className="btn-primary mt-5">
                <Upload className="h-4 w-4" aria-hidden="true" />
                Upload another screenshot
              </button>
              <div className="mt-5 border-t border-line pt-4">
                <div className="eyebrow mb-2">No card at hand? Try a sample</div>
                <div className="flex flex-wrap gap-2">
                  {EXAMPLES.map((ex) => (
                    <button key={ex.id} type="button" className="chip" onClick={() => void loadExample(ex)}>
                      {ex.label}
                      <span className="font-mono text-[10px] text-muted">sample</span>
                    </button>
                  ))}
                </div>
              </div>
              <p className="mt-4 text-[12.5px] text-muted">If this is a card after all, type its numbers into the fields.</p>
            </div>
          ) : (
            <div className="panel p-8 text-center">
              {rechecking || pending ? (
                <p className="inline-flex items-center gap-2 text-[14px] text-ink-2">
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Checking the numbers…
                </p>
              ) : (
                <>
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
                </>
              )}
            </div>
          )}
        </div>

        <aside ref={fieldsArea} className="min-w-0 space-y-4 lg:order-1">
          {source.kind === "image" && (
            <div className="panel p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                <span className="eyebrow">Your screenshot</span>
                <span className="text-[11px] text-muted">Preview only: just a smaller copy is sent for reading, and it is not kept</span>
              </div>
              <Preview key={source.url} url={source.url} />
            </div>
          )}
          {source.kind === "example" && <SampleCard example={source.example} />}
          {source.kind === "link" && (
            <div className="panel p-4">
              <div className="flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                <span className="eyebrow">From a shared link</span>
              </div>
              <p className="mt-1.5 text-[12.5px] leading-[1.45] text-ink-2">
                These numbers came in a link and were checked again just now, here. The link carries no screenshot, so nothing shows that a card printed them.
              </p>
            </div>
          )}
          {answer?.data.coin && <CoinPicker coin={answer.data.coin} selected={coinId} onPick={pickCoin} />}
          <div className="panel p-4">
            <div className="mb-3">
              <div className="eyebrow">{source.kind === "image" ? "Read from the card" : "The card's numbers"}</div>
              <p className="mt-0.5 text-[12px] text-muted">
                {step === "reading" || step === "opening"
                  ? "The fields fill in when the card has been read."
                  : "Type them exactly as printed. Every change is checked again."}
              </p>
            </div>
            <fieldset disabled={step === "reading" || step === "opening"} className="min-w-0 disabled:opacity-60">
              <FieldsForm fields={fields} onChange={editField} />
            </fieldset>
          </div>
        </aside>
      </div>
    </section>
  );
}
