import { NextResponse } from "next/server";

import { clientKey, fromAnotherSite } from "@/lib/server/limits";
import { MAX_IMAGE_BYTES, READ_STATUS, readDeps, readImage } from "@/lib/server/read-image";

export const runtime = "nodejs";
export const maxDuration = 30;

const noStore = { "cache-control": "no-store" };

/** The image is read in memory and dropped: it is never stored or logged. */
export async function POST(request: Request) {
  if (fromAnotherSite(request)) {
    return NextResponse.json({ ok: false, code: "unavailable", error: "Screenshots are read only for this site's own page." }, { status: 403, headers: noStore });
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES + 64 * 1024) {
    return NextResponse.json({ ok: false, code: "too_large", error: "The image is larger than 4 MB." }, { status: 413, headers: noStore });
  }
  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("image");
  } catch {
    file = null;
  }
  if (!(file instanceof Blob)) {
    return NextResponse.json({ ok: false, code: "not_an_image", error: "Send the screenshot as the form field “image”." }, { status: 400, headers: noStore });
  }
  try {
    const result = await readImage(new Uint8Array(await file.arrayBuffer()), clientKey(request), Date.now(), readDeps());
    return NextResponse.json(result, { status: result.ok ? 200 : READ_STATUS[result.code], headers: noStore });
  } catch {
    return NextResponse.json(
      { ok: false, code: "unavailable", error: "Reading screenshots is not available right now. Enter the numbers by hand." },
      { status: 503, headers: noStore },
    );
  }
}
