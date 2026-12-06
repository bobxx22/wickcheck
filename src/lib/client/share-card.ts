import type { CardFields, CheckReport, Verdict } from "../check/types";
import { fmtAgo, fmtSpan, fmtUtcFull, VERDICT_STYLE } from "./format";

/**
 * The share card: an image of the verdict and the card's numbers, nothing else. No screenshot and
 * no name ever goes on it (privacy rule), and the limit of the check is always printed with the
 * verdict.
 */
export interface ShareContent {
  verdict: Verdict;
  tag: string;
  label: string;
  /** "Bybit · SOLUSDT · Short · 20x · Isolated · Open". */
  headline: string;
  numbers: { label: string; value: string }[];
  reasons: string[];
  lastSeen: { title: string; when: string; gap: string | null } | null;
  limit: string;
  /** "Checked Dec 5, 2026, 18:20 UTC · Prices: CoinGecko, Bybit". */
  footer: string;
  site: string;
}

/** What the check was asked: the numbers and when the post was seen. */
export interface AskedFor {
  fields: CardFields;
  seenAt: number | null;
  seenFrom: number | null;
}

export const SHARE_LIMIT =
  "A careful fake built on real prices, or a trade on a demo account, passes these checks. So “No contradictions found” is the best a screenshot can get, and it is not proof that the trade happened.";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the exit price is called on this card. */
function exitLabel(f: CardFields): string {
  if (f.positionStatus === "closed") return "Exit";
  switch (f.exitPriceLabel) {
    case "mark":
      return "Mark";
    case "last":
      return "Last";
    case "index":
      return "Index";
    case "close":
      return "Exit";
    case "current":
      return "Current";
    default:
      return f.positionStatus === "open" ? "Current" : "Exit";
  }
}

export function shareContent(report: CheckReport, asked: AskedFor, checkedAt: number, site: string): ShareContent {
  const f = asked.fields;
  const headline = [f.platform, f.symbol, f.side && cap(f.side), f.leverage, f.marginMode && cap(f.marginMode), f.positionStatus && cap(f.positionStatus)]
    .filter((x): x is string => !!x)
    .join(" · ");
  const numbers: ShareContent["numbers"] = [];
  if (f.entryPrice) numbers.push({ label: "Entry", value: f.entryPrice });
  if (f.exitPrice) numbers.push({ label: exitLabel(f), value: f.exitPrice });
  if (f.pnlPercent) numbers.push({ label: "PnL", value: f.pnlPercent });
  if (f.pnlAmount) numbers.push({ label: "PnL amount", value: [f.pnlAmount, f.pnlCurrency].filter(Boolean).join(" ") });
  if (f.liquidationPrice) numbers.push({ label: "Liq. price", value: f.liquidationPrice });
  if (f.datetimeText) numbers.push({ label: "Printed time", value: [f.datetimeText, f.timezoneText].filter(Boolean).join(" ") });

  let lastSeen: ShareContent["lastSeen"] = null;
  const exit = report.lastSeen?.exit;
  if (exit && report.lastSeen) {
    const R = report.lastSeen.reference;
    const gapMax = Math.max(0, R - exit.end);
    let gap: string;
    if (asked.seenAt != null) {
      // A day ("yesterday") is a window: old only if old at its start, fresh only if fresh at its end.
      const gapMin = Math.max(0, Math.min(asked.seenFrom ?? R, R) - exit.end);
      gap =
        gapMax <= DAY
          ? "within 24 h before the post was seen"
          : gapMin > DAY
            ? `at least ${fmtAgo(gapMin)} before the post was seen`
            : `${fmtAgo(gapMin)} to ${fmtAgo(gapMax)} before the post was seen`;
    } else {
      gap = gapMax <= HOUR ? "within the hour before this check" : `${fmtAgo(gapMax)} before this check`;
    }
    lastSeen = {
      title: asked.seenAt != null ? "Last at these prices before the post was seen" : "Market last at these prices",
      when: fmtSpan(exit, checkedAt),
      gap,
    };
  }
  const sources = report.sources.length ? ` · Prices: ${report.sources.join(", ")}` : "";
  return {
    verdict: report.verdict,
    tag: VERDICT_STYLE[report.verdict].tag,
    label: report.verdictLabel,
    headline,
    numbers,
    reasons: report.reasons.slice(0, 2),
    lastSeen,
    limit: SHARE_LIMIT,
    footer: `Checked ${fmtUtcFull(checkedAt)}${sources}`,
    site,
  };
}

/**
 * Breaks text into at most maxLines lines no wider than maxWidth; a line that had to be cut ends
 * in "…". measure gives a string's width (the canvas's measureText in the browser).
 */
export function wrapText(text: string, maxWidth: number, maxLines: number, measure: (s: string) => number): string[] {
  if (maxLines <= 0) return [];
  const fit = (s: string, cut: boolean) => {
    if (!cut && measure(s) <= maxWidth) return s;
    let t = s;
    while (t && measure(`${t}…`) > maxWidth) t = t.slice(0, -1).trimEnd();
    return `${t}…`;
  };
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  let i = 0;
  for (; i < words.length; i++) {
    const word = words[i]!;
    const test = line ? `${line} ${word}` : word;
    if (!line || measure(test) <= maxWidth) {
      line = test;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === maxLines) break;
  }
  const cut = i < words.length;
  if (!cut && line) lines.push(line);
  return lines.map((l, k) => fit(l, cut && k === lines.length - 1));
}

const COLOR = {
  canvas: "#fbfbf9",
  card: "#ffffff",
  subtle: "#f5f6f3",
  ink: "#0f1110",
  ink2: "#3d423f",
  muted: "#646a66",
  line: "#e8e9e6",
  mint: "#34d399",
};
const VERDICT_COLOR: Record<Verdict, string> = { mismatch: "#b42318", no_contradictions: "#0e7a43", not_enough_data: "#8f5100" };

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 675;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** The site's mark: a candle and a check, as in the header. */
function drawMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.fillStyle = COLOR.ink;
  roundRect(ctx, x, y, size, size, size * 0.29);
  ctx.fill();
  const s = size / 28;
  const ox = x + 6 * s;
  const oy = y + 6 * s;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.4 * s;
  ctx.beginPath();
  ctx.moveTo(ox + 5 * s, oy + 2.25 * s);
  ctx.lineTo(ox + 5 * s, oy + 13.75 * s);
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  roundRect(ctx, ox + 3.3 * s, oy + 5 * s, 3.4 * s, 5.5 * s, 0.9 * s);
  ctx.fill();
  ctx.strokeStyle = COLOR.mint;
  ctx.lineWidth = 1.65 * s;
  ctx.beginPath();
  ctx.moveTo(ox + 8.5 * s, oy + 8.8 * s);
  ctx.lineTo(ox + 10.4 * s, oy + 10.7 * s);
  ctx.lineTo(ox + 13.6 * s, oy + 5.6 * s);
  ctx.stroke();
}

/**
 * Draws the card on a canvas of CARD_WIDTH x CARD_HEIGHT times scale. The top (the site, the
 * verdict, the numbers) is laid out downwards and the bottom (the limit, when the market was last
 * there) upwards; the reasons take the room between.
 */
export function drawShareCard(ctx: CanvasRenderingContext2D, c: ShareContent, fonts: { sans: string; mono: string }, scale = 2) {
  const accent = VERDICT_COLOR[c.verdict];
  const sans = (weight: number, size: number) => `${weight} ${size}px ${fonts.sans}`;
  const mono = (weight: number, size: number) => `${weight} ${size}px ${fonts.mono}`;
  const measure = (s: string) => ctx.measureText(s).width;
  const text = (s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = "left") => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
    ctx.textAlign = "left";
  };

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = COLOR.canvas;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // The panel, with the verdict's color along its top edge.
  const px = 32;
  const py = 32;
  const pw = CARD_WIDTH - 2 * px;
  const ph = CARD_HEIGHT - 2 * py;
  ctx.save();
  ctx.shadowColor = "rgba(15,17,16,0.08)";
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = COLOR.card;
  roundRect(ctx, px, py, pw, ph, 24);
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, px, py, pw, ph, 24);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(px, py, pw, 8);
  ctx.restore();
  ctx.strokeStyle = COLOR.line;
  ctx.lineWidth = 1;
  roundRect(ctx, px + 0.5, py + 0.5, pw - 1, ph - 1, 24);
  ctx.stroke();

  const left = 80;
  const right = CARD_WIDTH - 80;
  const width = right - left;

  // The site.
  drawMark(ctx, left, 64, 28);
  text("wickcheck", left + 40, 86, sans(600, 22), COLOR.ink);
  text("PNL SCREENSHOT CHECK", right, 85, mono(600, 12.5), COLOR.muted, "right");

  // The verdict.
  ctx.font = mono(600, 13);
  const tag = c.tag.toUpperCase();
  const tagW = measure(tag) + 24;
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.fillStyle = accent;
  roundRect(ctx, left, 114, tagW, 27, 7);
  ctx.fill();
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = accent;
  roundRect(ctx, left + 0.5, 114.5, tagW - 1, 26, 7);
  ctx.stroke();
  ctx.restore();
  text(tag, left + 12, 132, mono(600, 13), accent);
  ctx.font = sans(600, 54);
  text(wrapText(c.label, width, 1, measure)[0] ?? "", left, 202, sans(600, 54), accent);

  // The card's numbers.
  let y = 202;
  if (c.headline) {
    y += 42;
    ctx.font = sans(500, 23);
    text(wrapText(c.headline, width, 1, measure)[0] ?? "", left, y, sans(500, 23), COLOR.ink);
  }
  if (c.numbers.length) {
    y += 38;
    let x = left;
    for (const n of c.numbers) {
      ctx.font = mono(600, 23);
      const vw = measure(n.value);
      ctx.font = mono(600, 11.5);
      const w = Math.max(vw, measure(n.label.toUpperCase()));
      // Less important numbers come last and give way first.
      if (x + w > right) break;
      text(n.label.toUpperCase(), x, y, mono(600, 11.5), COLOR.muted);
      text(n.value, x, y + 29, mono(600, 23), COLOR.ink);
      x += w + 44;
    }
    y += 29;
  }

  // Bottom up: the footer, the limit, when the market was last at these prices.
  const footerLine = CARD_HEIGHT - py - 50;
  ctx.font = sans(400, 15);
  const limit = wrapText(c.limit, width, 2, measure);
  const limitFirst = footerLine - 20 - (limit.length - 1) * 21;
  let bottom = limitFirst - 16;
  let inset: { top: number; h: number } | null = null;
  if (c.lastSeen) {
    inset = { top: bottom - 16 - 70, h: 70 };
    bottom = inset.top;
  }

  // The reasons, in the room left between.
  const lineH = 26;
  let ry = y + 42;
  let room = Math.floor((bottom - 14 - ry) / lineH) + 1;
  ctx.font = sans(400, 18);
  for (const reason of c.reasons) {
    if (room <= 0) break;
    const lines = wrapText(reason, width - 22, Math.min(2, room), measure);
    text("–", left, ry, sans(400, 18), COLOR.muted);
    for (const l of lines) {
      text(l, left + 22, ry, sans(400, 18), COLOR.ink2);
      ry += lineH;
    }
    room -= lines.length;
  }

  if (c.lastSeen && inset) {
    ctx.fillStyle = COLOR.subtle;
    roundRect(ctx, left, inset.top, width, inset.h, 12);
    ctx.fill();
    ctx.strokeStyle = COLOR.line;
    roundRect(ctx, left + 0.5, inset.top + 0.5, width - 1, inset.h - 1, 12);
    ctx.stroke();
    text(c.lastSeen.title.toUpperCase(), left + 20, inset.top + 26, mono(600, 11.5), COLOR.muted);
    ctx.font = mono(500, 19);
    const when = c.lastSeen.gap ? `${c.lastSeen.when} · ${c.lastSeen.gap}` : c.lastSeen.when;
    text(wrapText(when, width - 40, 1, measure)[0] ?? "", left + 20, inset.top + 53, mono(500, 19), COLOR.ink);
  }

  // The limit, always with the verdict.
  limit.forEach((l, i) => text(l, left, limitFirst + i * 21, sans(400, 15), COLOR.ink2));

  // Footer: when, from what, and where anyone can check a card.
  ctx.strokeStyle = COLOR.line;
  ctx.beginPath();
  ctx.moveTo(px, footerLine);
  ctx.lineTo(px + pw, footerLine);
  ctx.stroke();
  ctx.font = mono(600, 15);
  const siteW = measure(c.site);
  text(c.site, right, footerLine + 31, mono(600, 15), COLOR.ink, "right");
  ctx.font = mono(400, 12.5);
  text(wrapText(c.footer, width - siteW - 32, 1, measure)[0] ?? "", left, footerLine + 30, mono(400, 12.5), COLOR.muted);
}

/** The card as a PNG, drawn with the page's own fonts once they are loaded. */
export async function renderShareCard(c: ShareContent): Promise<Blob> {
  const root = getComputedStyle(document.documentElement);
  const sansVar = root.getPropertyValue("--font-space-grotesk").trim();
  const monoVar = root.getPropertyValue("--font-jetbrains-mono").trim();
  const fonts = {
    sans: `${sansVar ? `${sansVar}, ` : ""}-apple-system, "Segoe UI", sans-serif`,
    mono: `${monoVar ? `${monoVar}, ` : ""}ui-monospace, Menlo, monospace`,
  };
  const faces = [`400 18px ${fonts.sans}`, `500 23px ${fonts.sans}`, `600 54px ${fonts.sans}`, `400 13px ${fonts.mono}`, `500 19px ${fonts.mono}`, `600 23px ${fonts.mono}`];
  await Promise.all(faces.map((f) => document.fonts.load(f))).catch(() => undefined);
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH * scale;
  canvas.height = CARD_HEIGHT * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw images.");
  drawShareCard(ctx, c, fonts, scale);
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The image could not be made."))), "image/png"));
}
