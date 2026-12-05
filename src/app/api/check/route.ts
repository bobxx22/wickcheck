import { NextResponse } from "next/server";

import { checkCard, CheckRequestSchema } from "@/lib/server/check-card";
import { clientKey, fromAnotherSite, RateLimiter } from "@/lib/server/limits";

// Bybit refuses requests from US addresses: vercel.json runs the functions in Frankfurt.
export const runtime = "nodejs";
export const maxDuration = 20;

/** Every edit of a field checks again, so the limit is generous; it only stops a flood. */
const perClient = new RateLimiter(240, 3_600_000);

export async function POST(request: Request) {
  if (fromAnotherSite(request)) {
    return NextResponse.json({ error: "Checks are run only for this site's own page." }, { status: 403 });
  }
  const client = clientKey(request);
  if (!perClient.take(client, Date.now())) {
    return NextResponse.json({ error: "Too many checks from your network in the last hour. Try again later." }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send the card's fields as JSON." }, { status: 400 });
  }
  const parsed = CheckRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Some fields are not valid.", issues: parsed.error.issues.map((i) => i.path.join(".")) }, { status: 400 });
  }
  const result = await checkCard(parsed.data, Date.now(), undefined, client);
  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}
