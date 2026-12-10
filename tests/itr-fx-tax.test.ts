import { describe, expect, it } from "vitest";
import { itrPackByFy, type ItrTrade } from "@/lib/analytics/itr";
import { taxByFy, type TaxTrade } from "@/lib/analytics/tax";
import { aggregateTradesByFy, type CapitalGainsTrade } from "@/lib/analytics/capital-gains";
import { addBackLine, buildFirstRead } from "@/lib/domain/first-read";

/**
 * v4.9.0 fix wave FX-TAX — the ITR pack's own pins (mutation pass survivors
 * I1, I2/I6, I4, I5: the W2 FMV fix was pinned only OUTSIDE an itr importer),
 * one rounding rule for the grandfathering delta across the three builders
 * (MB-F7), and the First read naming the grandfathering adjustment (MB-F6).
 */

/** A pre-2018 equity lot sold long-term in FY 2025-26. */
const lot = (over: Partial<ItrTrade & TaxTrade> = {}) => ({
  segment: "eq_delivery",
  assetClass: "share" as const,
  instrumentType: "equity",
  buyDate: "2017-01-02",
  sellDate: "2025-06-02",
  fyDate: "2025-06-02",
  grossPnl: 100000,
  netPnl: 99000,
  buyValue: 100000,
  sellValue: 200000,
  chargesTotal: 1000,
  sttCtt: 200,
  fmv31Jan2018: 150000,
  isOpen: false,
  ...over,
});
const pack = (rows: ReturnType<typeof lot>[]) => {
  const p = itrPackByFy(rows, 4, "2025-26");
  expect(p.map((x) => x.fy)).toEqual(["2025-26"]);
  return p[0];
};

describe("itrPackByFy — grandfathering and the add-backs, pinned in an itr importer (I1, I2/I6, I5)", () => {
  it("I2/I6: a pre-2018 lot is grandfathered: 99,000 − (1,50,000 − 1,00,000) + STT 200 = 49,200", () => {
    const cg = pack([lot()]).capitalGains;
    expect(cg.ltcg112A).toBe(49200);
    expect(cg.sttAddedBack).toBe(200);
  });

  it("I1: an FMV on a lot bought AFTER 31-Jan-2018 is not eligible — no adjustment", () => {
    expect(pack([lot({ buyDate: "2018-03-01" })]).capitalGains.ltcg112A).toBe(99200);
  });

  it("I5: a negative STT never reduces the gain (clamped at 0)", () => {
    const cg = pack([lot({ fmv31Jan2018: null, sttCtt: -50 })]).capitalGains;
    expect(cg.ltcg112A).toBe(99000);
    expect(cg.sttAddedBack).toBe(0);
  });
});

describe("itrPackByFy — a business-head LOSS in either head is named (I4)", () => {
  const biz = (segment: string, netPnl: number): ItrTrade => ({
    ...lot({ segment, netPnl, grossPnl: netPnl, buyDate: "2025-06-02", fmv31Jan2018: null, sttCtt: 0 }), sellValue: 1000,
  });
  const lossNote = (rows: ItrTrade[]) => itrPackByFy(rows, 4, "2025-26")[0].audit.notes.some((n) => n.includes("business-head LOSS"));
  it("a speculative loss with an F&O profit, and the reverse, both carry the note; two profits do not", () => {
    expect(lossNote([biz("eq_intraday", -1000), biz("future", 5000)])).toBe(true);
    expect(lossNote([biz("eq_intraday", 5000), biz("future", -1000)])).toBe(true);
    expect(lossNote([biz("eq_intraday", 5000), biz("future", 1000)])).toBe(false);
  });
});

describe("one rounding rule for the grandfathering delta (MB-F7)", () => {
  // FMV total 1,00,000.004 on a 1,00,000 cost: a 0.4-paisa uplift per lot. Per
  // row it rounds away; summed first (the old taxByFy rule) two lots lost a paisa.
  const rows = [lot({ fmv31Jan2018: 100000.004 }), lot({ fmv31Jan2018: 100000.004 })];
  it("taxByFy, itrPackByFy and the set-off engine state ONE 112A figure: 1,98,400", () => {
    const [summary] = taxByFy(rows, 4, "2025-26");
    const itr = pack(rows).capitalGains.ltcg112A;
    const [engine] = aggregateTradesByFy(rows as CapitalGainsTrade[], 4, "2025-26");
    expect([summary.ltcg112A, itr, engine.ltcg112A]).toEqual([198400, 198400, 198400]);
  });
});

describe("First read names the grandfathering adjustment (MB-F6)", () => {
  const inr = (n: number) => `₹${n}`;
  it("the FY summary carries the uplift, and the line names it beside the add-back", () => {
    const [summary] = taxByFy([lot()], 4, "2025-26");
    expect(summary.grandfatherUplift).toBe(50000);
    const read = buildFirstRead([summary])!;
    expect(read.grandfathered).toBe(50000);
    expect(addBackLine(read, inr)).toContain("deduct ₹50000 of grandfathering");
    expect(addBackLine(read, inr)).toContain("add back ₹200 of STT");
  });

  it("the line shows when grandfathering alone moves the heads (STT 0)", () => {
    const [summary] = taxByFy([lot({ sttCtt: 0 })], 4, "2025-26");
    const line = addBackLine(buildFirstRead([summary])!, inr);
    expect(line).toBe("The capital-gains heads deduct ₹50000 of grandfathering (the 31-Jan-2018 fair market value raises a pre-2018 lot's cost), so the heads do not sum to the net.");
  });

  it("no add-back and no uplift: no line; an add-back alone keeps its sentence", () => {
    expect(addBackLine({ addedBack: 0, grandfathered: 0 }, inr)).toBeNull();
    expect(addBackLine({ addedBack: 12, grandfathered: 0 }, inr)).toBe(
      "The capital-gains heads add back ₹12 of STT, MTF interest and pledge charges — not deductible there — so the heads do not sum to the net.",
    );
  });
});
