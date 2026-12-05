"use client";

import { Check, Copy, Download, ImageIcon, Link2, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { CheckReport } from "@/lib/check/types";
import { renderShareCard, shareContent, type AskedFor } from "@/lib/client/share-card";
import { encodeShared } from "@/lib/client/share-link";

interface Props {
  report: CheckReport;
  /** What this verdict was computed for: the share carries exactly these numbers. */
  asked: AskedFor & { coinId: string | null };
  checkedAt: number;
}

type Done = "link" | "image" | null;

/**
 * Share the result: an image with the numbers and the verdict only (no screenshot, no names), and a
 * link that opens the same numbers here and checks them again. Render with key={checkedAt}: a new
 * verdict needs a new image.
 */
export function ShareBar({ report, asked, checkedAt }: Props) {
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null);
  const [making, setMaking] = useState(false);
  const [done, setDone] = useState<Done>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [canShareFiles, setCanShareFiles] = useState(false);
  const [canCopyImage, setCanCopyImage] = useState(false);
  /** Shown to copy by hand when the browser does not allow writing to the clipboard. */
  const [manualLink, setManualLink] = useState<string | null>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The image is drawn after an await: once the bar is gone, nothing is made for it. */
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (doneTimer.current) clearTimeout(doneTimer.current);
    };
  }, []);
  // The preview lives in the browser only; free it when it goes.
  useEffect(() => {
    if (!image) return;
    const url = image.url;
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const name = `wickcheck-${(asked.fields.symbol ?? "card").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "card"}.png`;
  const link = () => `${window.location.origin}/?${encodeShared(asked)}`;

  function flash(what: Done) {
    setDone(what);
    if (doneTimer.current) clearTimeout(doneTimer.current);
    doneTimer.current = setTimeout(() => setDone(null), 2_500);
  }

  async function makeImage() {
    if (image || making) return;
    setMaking(true);
    setProblem(null);
    try {
      const blob = await renderShareCard(shareContent(report, asked, checkedAt, window.location.host));
      if (!mounted.current) return;
      const file = new File([blob], name, { type: "image/png" });
      setCanShareFiles(typeof navigator.canShare === "function" && navigator.canShare({ files: [file] }));
      setCanCopyImage(typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function");
      setImage({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setProblem("The image could not be made in this browser. The link below still works.");
    } finally {
      setMaking(false);
    }
  }

  async function copyLink() {
    setProblem(null);
    const url = link();
    try {
      await navigator.clipboard.writeText(url);
      setManualLink(null);
      flash("link");
    } catch {
      setManualLink(url);
      setProblem("The browser did not allow copying. Copy the link from the box below.");
    }
  }

  function copyImage() {
    if (!image) return;
    setProblem(null);
    // Called straight from the click, as Safari requires.
    navigator.clipboard.write([new ClipboardItem({ "image/png": image.blob })]).then(
      () => flash("image"),
      () => setProblem("The browser did not allow copying the image. Download it instead."),
    );
  }

  function download() {
    if (!image) return;
    const a = document.createElement("a");
    a.href = image.url;
    a.download = name;
    a.click();
  }

  async function share() {
    if (!image) return;
    setProblem(null);
    try {
      await navigator.share({ files: [new File([image.blob], name, { type: "image/png" })], text: `${report.verdictLabel}. Check it yourself: ${link()}` });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setProblem("Sharing did not work here. Download the image instead.");
    }
  }

  const button = "chip h-8 text-[12.5px]";
  return (
    <div className="mt-4 border-t border-line pt-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="eyebrow">Share the result</div>
          <p className="mt-0.5 text-[12px] text-muted">Numbers and verdict only: no screenshot, no names.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={button} onClick={() => void makeImage()} disabled={making} aria-expanded={image != null}>
            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {making ? "Making the image…" : "Image"}
          </button>
          <button type="button" className={button} onClick={() => void copyLink()}>
            {done === "link" ? <Check className="h-3.5 w-3.5 text-good" aria-hidden="true" /> : <Link2 className="h-3.5 w-3.5" aria-hidden="true" />}
            {done === "link" ? "Link copied" : "Copy link"}
          </button>
        </div>
      </div>
      {image && (
        <div className="mt-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local image made in this browser */}
          <img
            src={image.url}
            alt={`Share image: ${report.verdictLabel}${asked.fields.symbol ? ` for ${asked.fields.symbol}` : ""}, with the card's numbers and the limit of the check.`}
            className="w-full rounded-[10px] border border-line"
          />
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {canShareFiles && (
              <button type="button" className={button} onClick={() => void share()}>
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                Share…
              </button>
            )}
            <button type="button" className={button} onClick={download}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download
            </button>
            {canCopyImage && (
              <button type="button" className={button} onClick={copyImage}>
                {done === "image" ? <Check className="h-3.5 w-3.5 text-good" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {done === "image" ? "Image copied" : "Copy image"}
              </button>
            )}
          </div>
          <p className="mt-2 text-[12px] leading-[1.45] text-muted">The link opens these numbers here and checks them again, so anyone can see the evidence for themselves.</p>
        </div>
      )}
      {manualLink && (
        <input
          readOnly
          aria-label="Link to these numbers"
          className="field mt-2 h-8 font-mono text-[11.5px]"
          value={manualLink}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <p role="status" className={problem ? "mt-2 text-[12.5px] text-bad" : "sr-only"}>
        {problem ?? (done === "link" ? "Link copied" : done === "image" ? "Image copied" : "")}
      </p>
    </div>
  );
}
