"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { parsePrinted } from "@/lib/check/parse";
import type { ChartData } from "@/lib/check/types";
import { fmtClock, fmtDay, fmtPrice, fmtUtc } from "@/lib/client/format";

const MARKERS: Record<string, { color: string; dash?: string; tag: string }> = {
  Entry: { color: "#1d4ed8", dash: "5 3", tag: "IN" },
  Current: { color: "#0f1110", tag: "NOW" },
  Exit: { color: "#0f1110", tag: "OUT" },
  Liquidation: { color: "#8f5100", dash: "2 3", tag: "LIQ" },
};

const PAD = { l: 10, r: 86, t: 16, b: 28 };
const H = 250;
const PLOT_H = H - PAD.t - PAD.b;

/**
 * Candles around the moment the market was last at the card's price, with the card's prices on top.
 * Lines sit at the prices on the chart's scale (a USDT price on CoinGecko's USD scale, a 1000-coin
 * contract's price per coin); labels show the card's number and, where it differs, the drawn one.
 */
export function PriceChart({ chart, printed, beforePost }: { chart: ChartData; printed: Record<string, string | null>; beforePost: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at the width it is shown at, so the labels keep their size on a phone.
  const [W, setW] = useState(720);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => entry && setW(Math.max(300, Math.round(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const PLOT_W = W - PAD.l - PAD.r;
  const candles = chart.candles;
  /** The drawn price over the card's price, or null when they are the same number. */
  const ratio = (m: { label: string; price: number }) => {
    const p = Math.abs(parsePrinted(printed[m.label])?.value ?? 0);
    return p > 0 && Math.abs(m.price / p - 1) > 0.0005 ? m.price / p : null;
  };
  const legend = (m: { label: string; price: number }) => {
    const text = printed[m.label];
    if (!text) return fmtPrice(m.price);
    return ratio(m) == null ? text : `${text} (${fmtPrice(m.price)} on the chart)`;
  };
  // The tag sits on the axis, so it shows the number the axis uses.
  const tag = (m: { label: string; price: number }) => (ratio(m) == null && printed[m.label] ? printed[m.label]! : fmtPrice(m.price));
  const ratios = chart.markers.map(ratio).filter((r): r is number => r != null);
  const perCoin = ratios.some((r) => r < 0.01);
  const converted = ratios.length > 0;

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
      const reach = m.label === "Liquidation" ? 0.6 : 2.5;
      if (m.price >= lo - span * reach && m.price <= hi + span * reach) {
        inScale.add(m.label);
        lo = Math.min(lo, m.price);
        hi = Math.max(hi, m.price);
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
  }, [candles, chart.markers, PLOT_W]);

  if (candles.length === 0) return null;
  const { y, x, bar } = scale;
  const span = candles[candles.length - 1]!.t - candles[0]!.t;
  const axisLabel = (t: number) => (span <= 2 * 86_400_000 ? fmtClock(t) : fmtDay(t));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => scale.yMax - f * (scale.yMax - scale.yMin));
  const axis = [...new Set([0, Math.floor(candles.length / 3), Math.floor((2 * candles.length) / 3), candles.length - 1])];
  // The last candle the market was at the card's exit or current price in (the marker's time is the
  // end of that stretch, so the candle opens before it).
  const markT = chart.markers.find((m) => m.t != null)?.t ?? null;
  let markIdx: number | null = null;
  if (markT != null) candles.forEach((c, i) => c.t < markT && (markIdx = i));
  const hovered = hover != null ? candles[hover] : undefined;
  const fromCoinGecko = /coingecko/i.test(chart.source);

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="eyebrow">Price chart</h3>
          <span className="truncate text-[13px] font-medium text-ink">{chart.source}</span>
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
            <span className="text-muted">Point at or tap a candle to read it</span>
          </>
        )}
      </div>

      <div ref={box} className="bg-card p-2 sm:p-3">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full touch-pan-y select-none"
          role="img"
          aria-label={`${chart.source} around the time the market was last at the card's price`}
          // A finger lifts off the screen: on touch the readout stays until the next tap.
          onPointerLeave={(e) => e.pointerType !== "touch" && setHover(null)}
          onPointerDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const rel = (((e.clientX - rect.left) / rect.width) * W - PAD.l) / PLOT_W;
            setHover(Math.max(0, Math.min(candles.length - 1, Math.floor(rel * candles.length))));
          }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const rel = (((e.clientX - rect.left) / rect.width) * W - PAD.l) / PLOT_W;
            setHover(Math.max(0, Math.min(candles.length - 1, Math.floor(rel * candles.length))));
          }}
        >
          {ticks.map((v, i) => (
            <g key={i}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#e1e3df" strokeWidth="1" strokeDasharray={i === ticks.length - 1 ? undefined : "2 3"} />
              <text x={W - PAD.r + 6} y={y(v) + 3.5} fontSize="9.5" fill="#646a66" fontFamily="var(--font-mono)">
                {fmtPrice(v)}
              </text>
            </g>
          ))}

          {markIdx != null && (
            <rect x={x(markIdx) - Math.max(bar, 5)} y={PAD.t} width={Math.max(bar, 5) * 2} height={PLOT_H} fill="rgba(14, 122, 67, 0.09)" stroke="rgba(14, 122, 67, 0.28)" rx="2" />
          )}

          {candles.map((c, i) => {
            const cx = x(i);
            if (c.o == null || c.c == null) {
              return <circle key={c.t} cx={cx} cy={y((c.h + c.l) / 2)} r="1.8" fill="#3d423f" />;
            }
            const up = c.c >= c.o;
            const color = up ? "#0e7a43" : "#b42318";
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
              const my = y(m.price);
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

          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + PLOT_H} stroke="#646a66" strokeWidth="1" strokeDasharray="2 2" />}

          {axis.map((i) => (
            <text
              key={i}
              x={x(i)}
              y={H - 8}
              textAnchor={i === 0 ? "start" : i === candles.length - 1 ? "end" : "middle"}
              fontSize="9.5"
              fill="#646a66"
              fontFamily="var(--font-mono)"
            >
              {axisLabel(candles[i]!.t)}
            </text>
          ))}
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas px-4 py-2 text-[11.5px] text-muted">
        <span>
          {markIdx != null
            ? beforePost
              ? "The green band is the last time before you saw the post that the market was at the card's price. "
              : "The green band is when the market was last at the card's price. "
            : ""}
          {perCoin
            ? "The card's contract holds many coins, so its prices are drawn per coin. "
            : converted
              ? "The card's prices are drawn on the chart's USD scale. "
              : ""}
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
