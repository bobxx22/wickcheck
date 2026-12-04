import { describe, expect, it } from "vitest";

import { SAMPLE_CARDS } from "../../src/lib/check/fixtures";
import { checkMath } from "../../src/lib/check/math";
import { parseCard } from "../../src/lib/check/parse";
import { editsFor } from "./edits";

const byRule = (i: number) => Object.fromEntries(editsFor(SAMPLE_CARDS[i]!.fields).map((e) => [e.rule, e.fields]));

describe("editsFor", () => {
  it("makes every rule for a card with an amount and no date", () => {
    expect(Object.keys(byRule(0))).toEqual(["pct_x2", "pct_plus10", "amount_x10", "lev_x2", "exit_3pc", "exit_20pc", "prices_x1_5"]);
  });

  it("keeps the printed style", () => {
    const e = byRule(0);
    expect(e.pct_x2!.pnlPercent).toBe("+56.42%");
    expect(e.amount_x10!.pnlAmount).toBe("+284.6100");
    expect(e.lev_x2!.leverage).toBe("50x");
    expect(e.prices_x1_5!.entryPrice).toBe("10.503");
  });

  it("recomputes the percent when the exit moves, so the math still adds up", () => {
    for (const s of SAMPLE_CARDS) {
      for (const e of editsFor(s.fields).filter((x) => x.rule.startsWith("exit_") || x.rule === "prices_x1_5" || x.rule === "lev_x2")) {
        expect(checkMath(parseCard(e.fields), e.fields.platform).status, `${s.name} ${e.rule}`).toBe("pass");
      }
    }
  });

  it("moves printed dates", () => {
    const e = byRule(5);
    expect(e.date_plus1d!.datetimeText).toBe("11-05 20:57");
    expect(e.date_plus7d!.datetimeText).toBe("11-11 20:57");
  });
});
