import { NextResponse } from "next/server";

import { clientKey, fromAnotherSite, RateLimiter } from "@/lib/server/limits";
import { walletHistory } from "@/lib/server/wallet";
import { SOLANA_ADDRESS, WalletError } from "@/lib/wallet/phoenix";
import { summarize } from "@/lib/wallet/summary";

export const runtime = "nodejs";
export const maxDuration = 20;

/** Each read is several calls to Phoenix, which limits this server as a whole. */
const perClient = new RateLimiter(60, 3_600_000);

/** A wallet's Phoenix perpetuals history and what it adds up to. Read only: nothing is signed. */
export async function GET(request: Request) {
  if (fromAnotherSite(request)) {
    return NextResponse.json({ error: "Wallets are read only for this site's own page." }, { status: 403 });
  }
  const address = new URL(request.url).searchParams.get("address")?.trim() ?? "";
  if (!SOLANA_ADDRESS.test(address)) {
    return NextResponse.json({ error: "That is not a Solana wallet address." }, { status: 400 });
  }
  if (!perClient.take(clientKey(request), Date.now())) {
    return NextResponse.json({ error: "Too many wallet lookups from your network in the last hour. Try again later." }, { status: 429 });
  }
  try {
    const history = await walletHistory(address);
    return NextResponse.json({ history, summary: summarize(history.positions) }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (err instanceof WalletError) {
      return NextResponse.json({ error: err.message }, { status: err.kind === "invalid" ? 400 : 503 });
    }
    return NextResponse.json({ error: "The wallet could not be read. Try again in a minute." }, { status: 503 });
  }
}
