/** The longest side sent for reading: the size the reader was measured at (docs/quality.md). */
export const MAX_EDGE = 1280;

/** How long loading the HEIC decoder and decoding one photo may take. */
const HEIF_TIMEOUT_MS = 45_000;

/** The brands an ISO media file names when it holds a HEIF image (HEIC is how iPhones save photos). */
const HEIF_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs", "mif1", "msf1"]);

/** A file name that says HEIF, for a browser that gives such a file no type. */
export const HEIF_NAME = /\.(heic|heif)$/i;

/** The file's first bytes are a HEIF image's: an "ftyp" box that names a HEIF brand. */
export function looksHeif(head: Uint8Array): boolean {
  if (head.length < 12) return false;
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  return ascii(4, 8) === "ftyp" && HEIF_BRANDS.has(ascii(8, 12));
}

/** The image could not be opened. heif: it is a HEIC photo, and the decoder loaded for it failed too. */
export class ImageOpenError extends Error {
  constructor(
    readonly heif: boolean,
    message: string,
  ) {
    super(message);
  }
}

export interface Prepared {
  /** What is sent for reading. */
  blob: Blob;
  /** The original is a HEIC photo this browser cannot show: show this copy as the preview. */
  converted: boolean;
}

/** The bitmap, or a timeout; a bitmap that arrives after the timeout is freed. */
function within(promise: Promise<ImageBitmap>, ms: number): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      reject(new Error("Opening the photo took too long"));
    }, ms);
    promise.then(
      (bitmap) => {
        if (late) bitmap.close();
        else {
          clearTimeout(timer);
          resolve(bitmap);
        }
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/**
 * The browser's own decoder first. Chrome, Edge and Firefox cannot open HEIC, so for a HEIC photo a
 * decoder (libheif, about 0.8 MB compressed) is loaded then, and only then, and runs in a worker.
 */
async function openImage(file: Blob, onHeif?: () => void): Promise<{ bitmap: ImageBitmap; converted: boolean }> {
  try {
    return { bitmap: await createImageBitmap(file), converted: false };
  } catch (err) {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (!looksHeif(head)) throw new ImageOpenError(false, err instanceof Error ? err.message : String(err));
  }
  onHeif?.();
  try {
    const decoded = import("heic-to/csp").then(({ heicTo }) => heicTo({ blob: file, type: "bitmap" }));
    return { bitmap: await within(decoded, HEIF_TIMEOUT_MS), converted: true };
  } catch (err) {
    throw new ImageOpenError(true, err instanceof Error ? err.message : String(err));
  }
}

/**
 * Shrink a screenshot in the browser before it is sent: at most 1280 px on the longest side, as
 * JPEG at quality 0.85, on white (transparent PNGs). Metadata such as location is dropped with it.
 * A HEIC photo is decoded here too: only the JPEG copy leaves the browser.
 */
export async function prepareImage(file: Blob, onHeif?: () => void): Promise<Prepared> {
  const { bitmap, converted } = await openImage(file, onHeif);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No canvas");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("Could not encode the image");
    return { blob, converted };
  } finally {
    bitmap.close();
  }
}
