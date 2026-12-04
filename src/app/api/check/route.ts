import { NextResponse } from "next/server";

import { checkCard, CheckRequestSchema } from "@/lib/server/check-card";

export const runtime = "nodejs";
// Bybit refuses requests from US addresses, so the function runs in Frankfurt.
export const preferredRegion = "fra1";
export const maxDuration = 20;

export async function POST(request: Request) {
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
  const result = await checkCard(parsed.data, Date.now());
  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}
