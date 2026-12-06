import { describe, expect, it } from "vitest";

import { DISCLAIMER } from "../check/run";
import { VERDICT_LABEL } from "../check/types";
import { VERDICT_MEANING } from "./format";
import { SHARE_LIMIT } from "./share-card";

describe("the verdict in plain words", () => {
  it("is there for every verdict", () => {
    for (const verdict of Object.keys(VERDICT_LABEL) as (keyof typeof VERDICT_LABEL)[]) expect(VERDICT_MEANING[verdict].length).toBeGreaterThan(20);
  });

  it("never calls a card or a trader fake, real or a scam", () => {
    for (const text of Object.values(VERDICT_MEANING)) expect(text).not.toMatch(/\b(fake|real|genuine|scam|fraud|legit|confirmed)\b/i);
  });

  it("says what a pass shows, that it is the best a screenshot can get, and that it is not a confirmation", () => {
    expect(VERDICT_MEANING.no_contradictions).toMatch(/market was at the card's prices/);
    expect(VERDICT_MEANING.no_contradictions).toMatch(/best result a screenshot can get/);
    expect(VERDICT_MEANING.no_contradictions).toMatch(/not a confirmation/);
  });

  it("points a contradiction back at the read numbers first", () => {
    expect(VERDICT_MEANING.mismatch).toMatch(/misread digit/);
  });
});

describe("the limit of the check", () => {
  it("is on screen under every verdict and on the share image", () => {
    for (const text of [DISCLAIMER, SHARE_LIMIT]) {
      expect(text).toMatch(/careful fake built on real prices, or a trade on a demo account/);
      expect(text).toMatch(/not proof that the trade happened/);
    }
  });

  it("on the share image fits every verdict: it never hints that this card is the fake", () => {
    expect(SHARE_LIMIT).toMatch(/best a screenshot can get/);
    expect(SHARE_LIMIT).not.toMatch(/\btoo\b/);
  });
});
