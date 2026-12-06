import { describe, expect, it } from "vitest";

import { HEIF_NAME, looksHeif } from "./prepare-image";

/** The first bytes of an ISO media file: box size, "ftyp", the major brand, a version. */
function head(brand: string): Uint8Array {
  return new Uint8Array([0, 0, 0, 0x18, ...Array.from("ftyp" + brand, (c) => c.charCodeAt(0)), 0, 0, 0, 0]);
}

describe("looksHeif", () => {
  it("knows an iPhone photo and the other HEIF brands", () => {
    for (const brand of ["heic", "heix", "mif1", "msf1", "hevc"]) expect(looksHeif(head(brand))).toBe(true);
  });

  it("leaves AVIF, MP4 and the usual image types to the browser", () => {
    expect(looksHeif(head("avif"))).toBe(false);
    expect(looksHeif(head("isom"))).toBe(false);
    expect(looksHeif(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe(false);
    expect(looksHeif(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]))).toBe(false);
  });

  it("needs the box name, not only a brand somewhere", () => {
    const shifted = head("heic");
    shifted[4] = 0x46; // "Ftyp"
    expect(looksHeif(shifted)).toBe(false);
    expect(looksHeif(head("heic").subarray(0, 11))).toBe(false);
  });
});

describe("HEIF_NAME", () => {
  it("matches HEIC and HEIF file names in any case", () => {
    expect(HEIF_NAME.test("IMG_0042.HEIC")).toBe(true);
    expect(HEIF_NAME.test("photo.heif")).toBe(true);
    expect(HEIF_NAME.test("card.jpg")).toBe(false);
    expect(HEIF_NAME.test("heic.png")).toBe(false);
  });
});
