"use client";

import { ExternalLink, LocateFixed, Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { ChartData } from "@/lib/check/types";
import { build, indexAt, offered } from "@/lib/client/candles";
import { fmtClock, fmtDay, fmtPrice, fmtUtc } from "@/lib/client/format";

const MARKERS: Record<string, { color: string; dash?: string; tag: string }> = {
  Entry: { color: "#1d4ed8", dash: "5 3", tag: "IN" },
  Current: { color: "#1c1c29", tag: "NOW" },
  Exit: { color: "#1c1c29", tag: "OUT" },
  Liquidation: { color: "#8f5100", dash: "2 3", tag: "LIQ" },
};

const PAD = { l: 10, r: 86, t: 16, b: 28 };
const H = 250;
const PLOT_H = H - PAD.t - PAD.b;
/** Candles shown at first: about a day and a half before the marked time and half a day after, in hours. */
const FIRST = { before: 36, after: 12 };
const MIN_COUNT = 10;

interface Window {
  count: number;
  /** One past the last candle shown. */
  end: number;
}

/**
 * Candles around the moment the market was last at the card's price, with the card's prices on top.
 * The interval can be changed as on a trading terminal (built in the browser from the minute, hour
 * and day candles the check used), the window dragged and zoomed. Lines sit at the card's prices on
 * the chart's scale (a USDT price on CoinGecko's USD scale, a 1000-coin contract's price per coin).
 */
export function PriceChart({ chart, printed, beforePost }: { chart: ChartData; printed: Record<string, string | null>; beforePost: boolean }) {
  const views = chart.views;
  const intervals = useMemo(() => offered(views), [views]);
  const markT = chart.markers.find((m) => m.t != null)?.t ?? null;
  const [ms, setMs] = useState(() => intervals.find((i) => i.ms === chart.resolutionMs)?.ms ?? intervals[0]?.ms ?? chart.resolutionMs);
  const built = useMemo(() => build(views, ms), [views, ms]);
  const all = useMemo(() => built?.candles ?? [], [built]);
  const factor = built?.view.factor ?? 1;
  const [win, setWin] = useState<Window | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  // Drawn at the width it is shown at, so the labels keep their size on a phone.
  const [W, setW] = useState(720);
  const box = useRef<HTMLDivElement | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => entry && setW(Math.max(300, Math.round(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const PLOT_W = W - PAD.l - PAD.r;

  const markIdx = markT != null && all.length ? indexAt(all, markT) : null;
  /** The first view: around the marked time. */
  const around = (cs: typeof all, idx: number | null): Window => {
    const count = Math.min(FIRST.before + FIRST.after + 1, cs.length);
    const anchor = idx ?? cs.length - 1;
    return { count, end: Math.min(cs.length, Math.max(count, anchor + FIRST.after + 1)) };
  };
  const w = win ?? around(all, markIdx);
  const start = Math.max(0, w.end - w.count);
  const candles = all.slice(start, w.end);

  const clampWin = (count: number, end: number, total = all.length): Window => {
    const c = Math.max(Math.min(MIN_COUNT, total), Math.min(total, Math.round(count)));
    return { count: c, end: Math.max(c, Math.min(total, Math.round(end))) };
  };
  const zoom = (k: number) => {
    const center = w.end - w.count / 2;
    const count = w.count * k;
    setWin(clampWin(count, center + count / 2));
    setHover(null);
  };
  const choose = (next: number) => {
    // The marked moment stays in view when it was; otherwise the middle of what is shown stays.
    const nextAll = build(views, next)?.candles ?? [];
    const count = Math.min(FIRST.before + FIRST.after + 1, nextAll.length);
    setMs(next);
    if (markT != null && markIdx != null && markIdx >= start && markIdx < w.end) {
      const anchor = indexAt(nextAll, markT);
      setWin(clampWin(count, anchor + Math.round(count / 4) + 1, nextAll.length));
    } else {
      const mid = candles[Math.floor(candles.length / 2)]?.t ?? 0;
      setWin(clampWin(count, indexAt(nextAll, mid + 1) + count / 2 + 1, nextAll.length));
    }
    setHover(null);
  };
  // Ctrl + wheel, and a pinch on a touchpad, zoom; a plain wheel scrolls the page as usual.
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  });
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomRef.current(e.deltaY > 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const drag = useRef<{ x0: number; end0: number; moved: boolean; perCandle: number } | null>(null);

  const scale = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of candles) {
      lo = Math.min(lo, c.l);
      hi = Math.max(hi, c.h);
    }
    const span = Math.max(hi - lo, lo * 0.02, 1e-12);
    // Card prices near the candles widen the scale; far ones are listed as off the chart.
    const inScale = new Set<string>();
    for (const m of chart.markers) {
      const p = m.value * factor;
      const reach = m.label === "Liquidation" ? 0.6 : 2.5;
      if (p >= lo - span * reach && p <= hi + span * reach) {
        inScale.add(m.label);
        lo = Math.min(lo, p);
        hi = Math.max(hi, p);
      }
    }
    const padded = Math.max(hi - lo, lo * 0.01, 1e-12) * 0.08;
    const yMin = Math.max(0, lo - padded);
    const yMax = hi + padded;
    const step = PLOT_W / Math.max(candles.length, 1);
    return {
      inScale,
      yMin,
      yMax,
      y: (p: number) => PAD.t + PLOT_H - ((p - yMin) / (yMax - yMin)) * PLOT_H,
      x: (i: number) => PAD.l + step * i + step / 2,
      bar: Math.max(1.5, Math.min(8, step * 0.62)),
    };
  }, [candles, chart.markers, factor, PLOT_W]);

  if (candles.length === 0 || !built) return null;
  const { y, x, bar } = scale;
  const converted = Math.abs(factor - 1) > 0.0005;
  const perCoin = factor < 0.01;
  const legend = (m: { label: string; value: number }) => {
    const text = printed[m.label] ?? fmtPrice(m.value);
    return converted ? `${text} (${fmtPrice(m.value * factor)} on the chart)` : text;
  };
  const tag = (m: { label: string; value: number }) => (converted ? fmtPrice(m.value * factor) : (printed[m.label] ?? fmtPrice(m.value)));
  const span = candles[candles.length - 1]!.t - candles[0]!.t;
  const axisLabel = (t: number) => (span <= 2 * 86_400_000 ? fmtClock(t) : fmtDay(t));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => scale.yMax - f * (scale.yMax - scale.yMin));
  const axis = [...new Set([0, Math.floor(candles.length / 3), Math.floor((2 * candles.length) / 3), candles.length - 1])];
  const shownMark = markIdx != null && markIdx >= start && markIdx < w.end ? markIdx - start : null;
  const hovered = hover != null ? candles[hover] : undefined;
  const source = built.view.resolutionMs === ms ? built.view.source : `${built.view.source}, grouped into ${intervals.find((i) => i.ms === ms)?.label ?? ""}`;
  const fromCoinGecko = /coingecko/i.test(source);
  const at = (e: { clientX: number; currentTarget: Element }) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (((e.clientX - rect.left) / rect.width) * W - PAD.l) / PLOT_W;
    return Math.max(0, Math.min(candles.length - 1, Math.floor(rel * candles.length)));
  };

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="eyebrow">Price chart</h3>
          <span className="truncate text-[13px] font-medium text-ink">{source}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
          {chart.markers.map((m) => {
            const s = MARKERS[m.label] ?? MARKERS.Current!;
            return (
              <span key={m.label} className="inline-flex items-center gap-1.5" style={{ color: s.color }}>
                <svg width="14" height="4" aria-hidden="true">
                  <line x1="0" x2="14" y1="2" y2="2" stroke={s.color} strokeWidth="1.5" strokeDasharray={s.dash} />
                </svg>
                {m.label} {legend(m)}
                {!scale.inScale.has(m.label) && " (off the chart)"}
              </span>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5" role="group" aria-label="Candle interval">
          {intervals.map((i) => (
            <button
              key={i.ms}
              type="button"
              aria-pressed={i.ms === ms}
              onClick={() => choose(i.ms)}
              className={`h-7 min-w-9 rounded-[6px] px-2 font-mono text-[12px] font-medium transition-colors ${
                i.ms === ms ? "bg-ink text-white" : "text-ink-2 hover:bg-hover hover:text-ink"
              }`}
            >
              {i.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-0.5">
          <button type="button" onClick={() => zoom(1.4)} aria-label="Zoom out" className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-ink-2 hover:bg-hover hover:text-ink">
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => zoom(1 / 1.4)} aria-label="Zoom in" className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-ink-2 hover:bg-hover hover:text-ink">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          {markIdx != null && (
            <button
              type="button"
              onClick={() => {
                setWin(null);
                setHover(null);
              }}
              className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium text-ink-2 hover:bg-hover hover:text-ink"
            >
              <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
              {beforePost ? "Last before the post" : "Last at this price"}
            </button>
          )}
        </div>
      </div>

      <div className="flex min-h-[28px] flex-wrap items-center justify-between gap-2 border-b border-line bg-subtle px-4 py-1.5 font-mono text-[11px] tabular-nums text-ink-2">
        {hovered ? (
          <>
            <span className="font-medium text-ink">{fmtUtc(hovered.t)}</span>
            <span className="flex items-center gap-3">
              {hovered.o != null && <span>O {fmtPrice(hovered.o)}</span>}
              <span className="text-good">H {fmtPrice(hovered.h)}</span>
              <span className="text-bad">L {fmtPrice(hovered.l)}</span>
              {hovered.c != null && <span>C {fmtPrice(hovered.c)}</span>}
            </span>
          </>
        ) : (
          <>
            <span>
              {fmtUtc(candles[0]!.t)} – {fmtUtc(candles[candles.length - 1]!.t)}
            </span>
            <span className="text-muted">Drag to move · Ctrl + scroll or pinch to zoom</span>
          </>
        )}
      </div>

      <div ref={box} className="bg-card p-2 sm:p-3">
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full cursor-grab touch-pan-y select-none active:cursor-grabbing"
          role="img"
          aria-label={`${source}, ${intervalText(ms)} candles, around the time the market was last at the card's price`}
          onPointerDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            drag.current = { x0: e.clientX, end0: w.end, moved: false, perCandle: (PLOT_W / Math.max(w.count, 1)) * (rect.width / W) };
            e.currentTarget.setPointerCapture(e.pointerId);
            setHover(at(e));
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) {
              const dx = e.clientX - d.x0;
              if (Math.abs(dx) > 4) d.moved = true;
              if (d.moved) {
                setWin(clampWin(w.count, d.end0 - Math.round(dx / d.perCandle)));
                return;
              }
            }
            setHover(at(e));
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          // A finger lifts off the screen: on touch the readout stays until the next tap.
          onPointerLeave={(e) => e.pointerType !== "touch" && !drag.current && setHover(null)}
        >
          {ticks.map((v, i) => (
            <g key={i}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#e3e3e9" strokeWidth="1" strokeDasharray={i === ticks.length - 1 ? undefined : "2 3"} />
              <text x={W - PAD.r + 6} y={y(v) + 3.5} fontSize="9.5" fill="#63636f" fontFamily="var(--font-mono)">
                {fmtPrice(v)}
              </text>
            </g>
          ))}

          {shownMark != null && (
            <rect x={x(shownMark) - Math.max(bar, 5)} y={PAD.t} width={Math.max(bar, 5) * 2} height={PLOT_H} fill="rgba(14, 122, 67, 0.09)" stroke="rgba(14, 122, 67, 0.28)" rx="2" />
          )}

          {candles.map((c, i) => {
            const cx = x(i);
            if (c.o == null || c.c == null) {
              return <circle key={c.t} cx={cx} cy={y((c.h + c.l) / 2)} r="1.8" fill="#4a4a57" />;
            }
            const up = c.c >= c.o;
            const color = up ? "#3b7a1e" : "#b42318";
            const top = Math.min(y(c.o), y(c.c));
            return (
              <g key={c.t} opacity={hover === i ? 1 : 0.85}>
                <line x1={cx} x2={cx} y1={y(c.h)} y2={y(c.l)} stroke={color} strokeWidth={hover === i ? 1.8 : 1.1} />
                <rect x={cx - bar / 2} y={top} width={bar} height={Math.max(1.2, Math.abs(y(c.o) - y(c.c)))} fill={color} rx="0.6" />
              </g>
            );
          })}

          {chart.markers
            .filter((m) => scale.inScale.has(m.label))
            .map((m) => {
              const s = MARKERS[m.label] ?? MARKERS.Current!;
              const my = y(m.value * factor);
              return (
                <g key={m.label}>
                  <line x1={PAD.l} x2={W - PAD.r} y1={my} y2={my} stroke={s.color} strokeWidth="1.3" strokeDasharray={s.dash} />
                  <rect x={W - PAD.r + 2} y={my - 7.5} width={PAD.r - 4} height={15} rx="3" fill={s.color} />
                  <text x={W - PAD.r + 6} y={my + 3} fontSize="8.5" fill="#ffffff" fontFamily="var(--font-mono)">
                    {s.tag} {tag(m)}
                  </text>
                </g>
              );
            })}

          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + PLOT_H} stroke="#63636f" strokeWidth="1" strokeDasharray="2 2" />}

          {axis.map((i) => (
            <text
              key={i}
              x={x(i)}
              y={H - 8}
              textAnchor={i === 0 ? "start" : i === candles.length - 1 ? "end" : "middle"}
              fontSize="9.5"
              fill="#63636f"
              fontFamily="var(--font-mono)"
            >
              {axisLabel(candles[i]!.t)}
            </text>
          ))}
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas px-4 py-2 text-[11.5px] text-muted">
        <span>
          {shownMark != null
            ? beforePost
              ? "The green band is the last time before you saw the post that the market was at the card's price. "
              : "The green band is when the market was last at the card's price. "
            : ""}
          {perCoin ? "The card's contract holds many coins, so its prices are drawn per coin. " : converted ? "The card's prices are drawn on the chart's USD scale. " : ""}
          Times in UTC.
        </span>
        {fromCoinGecko && (
          <a href="https://www.coingecko.com" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-ink-2 underline underline-offset-2 hover:text-ink">
            Powered by CoinGecko
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        )}
      </div>
    </section>
  );
}

function intervalText(ms: number): string {
  const min = ms / 60_000;
  if (min < 60) return `${min}-minute`;
  if (min < 1440) return `${min / 60}-hour`;
  return `${min / 1440}-day`;
}
