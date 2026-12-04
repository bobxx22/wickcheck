/**
 * The quality run described in docs/quality-plan.md.
 *
 *   npm run quality             field copies and images
 *   npm run quality -- --fields field copies only (no reading cost)
 *
 * Needs COINGECKO_API_KEY; images also need CLAUDE_API_KEY and the local samples folder with its
 * hand transcription. Results and the market data they used are saved under .cache/quality/
 * (local only), and the summary is written to docs/quality.md.
 */
import { execSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";

import { SAMPLE_CARDS } from "../../src/lib/check/fixtures";
import { parsePrinted } from "../../src/lib/check/parse";
import { runChecks } from "../../src/lib/check/run";
import { EMPTY_CARD, type CardFields, type Verdict } from "../../src/lib/check/types";
import { readCard, READER_MODEL } from "../../src/lib/extract/read-card";
import { CoinGeckoClient } from "../../src/lib/market-data/coingecko";
import { gatherMarketData } from "../../src/lib/market-data/gather";
import { MemoryCache } from "../../src/lib/market-data/http";
import { VenueClient } from "../../src/lib/market-data/venues";
import { editsFor } from "./edits";

const ROOT = path.resolve(import.meta.dirname, "../..");
const args = new Set(process.argv.slice(2));
const fieldsOnly = args.has("--fields");

const cgKey = process.env.COINGECKO_API_KEY;
if (!cgKey) {
  console.error("COINGECKO_API_KEY is not set (npm run quality reads .env).");
  process.exit(1);
}

const now = Date.now();
const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
const outDir = path.join(ROOT, ".cache", "quality", stamp);
await fs.mkdir(outDir, { recursive: true });
const cache = new MemoryCache();
const coingecko = new CoinGeckoClient({ apiKey: cgKey, cache });
const venues = new VenueClient({ cache });

type Group = "genuine" | "edited" | "not_card";
interface Row {
  part: "image" | "fields";
  name: string;
  rule: string;
  group: Group;
  verdict: Verdict | "not_a_card" | "read_failed";
  failing: string[];
  freshness: string | null;
  readOk?: boolean;
  fieldMismatches?: string[];
  ms: { read?: number; data: number; checks: number };
  costUsd?: number;
}
const rows: Row[] = [];
let saved = 0;

async function checkFields(part: Row["part"], name: string, rule: string, group: Group, fields: CardFields, extra: Partial<Row> = {}): Promise<Row> {
  const t0 = performance.now();
  const data = await gatherMarketData(fields, {}, { coingecko, venues, now });
  const t1 = performance.now();
  const report = runChecks(fields, data, { now });
  const t2 = performance.now();
  const seenNow = runChecks(fields, data, { now, postSeenAt: now }).checks.find((c) => c.id === "freshness");
  await fs.writeFile(path.join(outDir, `${String(++saved).padStart(3, "0")}-${part}-${rule}.json`), JSON.stringify({ name, rule, group, fields, data, report }));
  const row: Row = {
    part,
    name,
    rule,
    group,
    verdict: report.verdict,
    failing: report.checks.filter((c) => c.status === "fail").map((c) => c.id),
    freshness: seenNow ? `${seenNow.status}: ${seenNow.summary}` : null,
    ms: { data: Math.round(t1 - t0), checks: Math.round(t2 - t1) },
    ...extra,
  };
  rows.push(row);
  console.log(`${part.padEnd(6)} ${group.padEnd(8)} ${rule.padEnd(12)} ${row.verdict.padEnd(18)} ${name} ${row.failing.length ? `[${row.failing.join(", ")}]` : ""}`);
  return row;
}

// ---------- field copies ----------
for (const sample of SAMPLE_CARDS) {
  await checkFields("fields", sample.name, "genuine", "genuine", sample.fields);
  for (const edit of editsFor(sample.fields)) {
    await checkFields("fields", sample.name, edit.rule, "edited", edit.fields);
  }
}

// ---------- images ----------
type TruthRow = Record<string, string | boolean | null> & { file: string };
const fromTruth = (t: TruthRow): CardFields => ({
  ...EMPTY_CARD,
  platform: (t.platform as string) ?? null,
  symbol: (t.symbol as string) ?? null,
  side: (t.side as CardFields["side"]) ?? null,
  leverage: (t.leverage as string) ?? null,
  marginMode: (t.margin_mode as CardFields["marginMode"]) ?? null,
  entryPrice: (t.entry_price as string) ?? null,
  exitPrice: (t.exit_price as string) ?? null,
  exitPriceLabel: (t.exit_price_label as CardFields["exitPriceLabel"]) ?? null,
  pnlPercent: (t.pnl_percent as string) ?? null,
  pnlAmount: (t.pnl_amount as string) ?? null,
  positionSize: (t.position_size as string) ?? null,
  margin: (t.margin as string) ?? null,
  liquidationPrice: (t.liquidation_price as string) ?? null,
  datetimeText: (t.datetime_text as string) ?? null,
});

const CORE: (keyof CardFields)[] = ["symbol", "side", "leverage", "entryPrice", "exitPrice", "pnlPercent", "pnlAmount", "liquidationPrice", "datetimeText"];
const same = (a: string | null, b: string | null, numeric: boolean) => {
  if (a == null || b == null) return a == b;
  if (numeric) return parsePrinted(a)?.value === parsePrinted(b)?.value;
  return a.replace(/[\s/-]|perp/gi, "").toLowerCase() === b.replace(/[\s/-]|perp/gi, "").toLowerCase();
};

let readCost = 0;
if (!fieldsOnly) {
  const claudeKey = process.env.CLAUDE_API_KEY;
  if (!claudeKey) {
    console.error("CLAUDE_API_KEY is not set: images skipped.");
  } else {
    const anthropic = new Anthropic({ apiKey: claudeKey });
    const truthFiles = [
      { dir: "samples", truth: "research/stage0/ground-truth.json" },
      { dir: "samples/derived", truth: "research/stage0/claude-eval/derived-truth.json" },
    ];
    for (const { dir, truth } of truthFiles) {
      let cards: TruthRow[];
      try {
        cards = (JSON.parse(await fs.readFile(path.join(ROOT, truth), "utf8")) as { cards: TruthRow[] }).cards;
      } catch {
        console.error(`No local transcription at ${truth}: those images are skipped.`);
        continue;
      }
      for (const t of cards) {
        const file = t.file;
        const group: Group = t.is_pnl_card === false ? "not_card" : /edited/.test(file) ? "edited" : "genuine";
        const original = await fs.readFile(path.join(ROOT, dir, file));
        const jpeg = await sharp(original).resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
        const read = await readCard(anthropic, { base64: jpeg.toString("base64"), mediaType: "image/jpeg" });
        readCost += read.costUsd;
        if (!read.ok) {
          rows.push({ part: "image", name: file, rule: "image", group, verdict: "read_failed", failing: [read.reason], freshness: null, ms: { read: read.ms, data: 0, checks: 0 }, costUsd: read.costUsd });
          console.log(`image  ${group.padEnd(8)} read failed: ${read.reason} ${file}`);
          continue;
        }
        if (!read.isPnlCard) {
          rows.push({ part: "image", name: file, rule: "image", group, verdict: "not_a_card", failing: [], freshness: null, readOk: group === "not_card", ms: { read: read.ms, data: 0, checks: 0 }, costUsd: read.costUsd });
          console.log(`image  ${group.padEnd(8)} not a card ${file}`);
          continue;
        }
        const expected = fromTruth(t);
        const mismatches = CORE.filter((k) => !same(read.fields[k] as string | null, expected[k] as string | null, !["symbol", "side", "datetimeText", "leverage"].includes(k)));
        await checkFields("image", file, "image", group, read.fields, { readOk: mismatches.length === 0, fieldMismatches: mismatches, costUsd: read.costUsd });
        rows[rows.length - 1]!.ms.read = read.ms;
      }
    }
  }
}

// ---------- summary ----------
const count = (rs: Row[], v: Row["verdict"]) => rs.filter((r) => r.verdict === v).length;
const genuine = rows.filter((r) => r.group === "genuine");
const falseAccusations = genuine.filter((r) => r.verdict === "mismatch");
const rules = [...new Set(rows.filter((r) => r.part === "fields" && r.group === "edited").map((r) => r.rule))];
const commit = execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim();
const images = rows.filter((r) => r.part === "image");
const total = (r: Row) => (r.ms.read ?? 0) + r.ms.data + r.ms.checks;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

const lines: string[] = [];
lines.push("# Quality check results", "");
lines.push(`Run ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC on commit \`${commit}\`, following [the plan](quality-plan.md). Market data is live at run time; the run's data is saved locally under \`.cache/quality/${stamp}\`.`, "");
lines.push("## False accusations", "");
lines.push(`Genuine cards and unedited copies called "Doesn't match the market": **${falseAccusations.length} of ${genuine.length}**.`, "");
if (falseAccusations.length) for (const r of falseAccusations) lines.push(`- ${r.part} ${r.name}: ${r.failing.join(", ")}`);
lines.push("## Edited field copies", "");
lines.push("| Rule | Copies | Doesn't match the market | Not enough data | No contradictions found |", "|---|---|---|---|---|");
for (const rule of rules) {
  const rs = rows.filter((r) => r.part === "fields" && r.rule === rule);
  lines.push(`| \`${rule}\` | ${rs.length} | ${count(rs, "mismatch")} | ${count(rs, "not_enough_data")} | ${count(rs, "no_contradictions")} |`);
}
const edited = rows.filter((r) => r.part === "fields" && r.group === "edited");
lines.push(`| all | ${edited.length} | ${count(edited, "mismatch")} | ${count(edited, "not_enough_data")} | ${count(edited, "no_contradictions")} |`, "");
if (images.length) {
  lines.push("## Images through the whole pipeline", "");
  lines.push(`Reader: \`${READER_MODEL}\`, effort low, images resized to 1280 px JPEG 85. Reading cost for ${images.length} images: $${readCost.toFixed(4)}.`, "");
  lines.push("| Image | Kind | Fields read as printed | Verdict | Seconds (read + data + checks) |", "|---|---|---|---|---|");
  for (const r of images) {
    const read = r.readOk == null ? "-" : r.readOk ? "yes" : `no: ${(r.fieldMismatches ?? []).join(", ")}`;
    lines.push(`| ${r.name} | ${r.group} | ${read} | ${r.verdict} | ${(total(r) / 1000).toFixed(1)} |`);
  }
  const checked = images.filter((r) => r.ms.data > 0);
  lines.push("", `Median time from image to verdict: ${(median(checked.map(total)) / 1000).toFixed(1)} s; slowest: ${(Math.max(...checked.map(total)) / 1000).toFixed(1)} s (without the upload).`, "");
}
lines.push("## Freshness on the genuine cards", "");
lines.push("If each genuine card had been posted at the time of the run (the question \"when did you see the post\" answered with \"now\"):", "");
for (const r of rows.filter((x) => x.part === "fields" && x.group === "genuine")) lines.push(`- ${r.name}: ${r.freshness ?? "-"}`);
// Deviations and the reading of the numbers are written by hand in notes.md and kept across runs.
const notes = await fs.readFile(path.join(import.meta.dirname, "notes.md"), "utf8").catch(() => "## Deviations from the plan\n\nNone.\n");
lines.push("", notes.trim(), "");

await fs.writeFile(path.join(outDir, "rows.json"), JSON.stringify(rows, null, 1));
await fs.writeFile(path.join(ROOT, "docs", "quality.md"), lines.join("\n"));
console.log(`\nFalse accusations: ${falseAccusations.length} of ${genuine.length}. Edited copies caught: ${count(edited, "mismatch")} of ${edited.length}. Reading cost: $${readCost.toFixed(4)}.`);
console.log(`Saved to ${path.relative(ROOT, outDir)} and docs/quality.md`);
