/**
 * Runs the nine sample cards (typed-in fields, no images) against live market data and prints the
 * verdicts. Needs COINGECKO_API_KEY: npx tsx --env-file=.env scripts/smoke-cards.ts
 */
import { SAMPLE_CARDS } from "../src/lib/check/fixtures";
import { runChecks } from "../src/lib/check/run";
import { CoinGeckoClient } from "../src/lib/market-data/coingecko";
import { gatherMarketData } from "../src/lib/market-data/gather";
import { MemoryCache } from "../src/lib/market-data/http";
import { VenueClient } from "../src/lib/market-data/venues";

const key = process.env.COINGECKO_API_KEY;
if (!key) {
  console.error("COINGECKO_API_KEY is not set (run with --env-file=.env).");
  process.exit(1);
}

const cache = new MemoryCache();
const coingecko = new CoinGeckoClient({ apiKey: key, cache });
const venues = new VenueClient({ cache });
const only = process.argv[2];

for (const sample of SAMPLE_CARDS) {
  if (only && !sample.name.toLowerCase().includes(only.toLowerCase())) continue;
  const now = Date.now();
  const t0 = performance.now();
  const data = await gatherMarketData(sample.fields, {}, { coingecko, venues, now });
  const t1 = performance.now();
  const report = runChecks(sample.fields, data, { now });
  const t2 = performance.now();
  console.log(`\n== ${sample.name}: ${report.verdictLabel}  (data ${Math.round(t1 - t0)} ms, checks ${Math.round(t2 - t1)} ms)`);
  console.log(`   coin: ${data.coin ? `${data.coin.id} (${data.coin.confidence})` : "none"}; series: ${[...data.aggregate, ...(data.venue?.series ?? [])].map((s) => `${s.label} [${s.candles.length}]`).join("; ")}`);
  for (const n of data.notes) console.log(`   note: ${n}`);
  for (const c of report.checks) {
    if (c.status === "skipped") continue;
    console.log(`   ${c.status.padEnd(12)} ${c.id.padEnd(17)} ${c.summary}`);
  }
}
