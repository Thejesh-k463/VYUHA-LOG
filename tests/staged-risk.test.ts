import { describe, expect, it } from "vitest";
import { stagedGapParts, stagedRiskOf } from "@/lib/risk/staged-risk";

// v4.9.0 fix lane FX-MKT (K1 / K2, design review D7): one rule for a staged
// position's risk — a stopped tranche against its own stop, an unstopped tranche
// NOT MEASURED (lower bound), no stopped tranche = unmeasured.
describe("stagedRiskOf", () => {
  const ladder = [
    { qty: 100, price: 100, stop: 95 },
    { qty: 100, price: 110, stop: null },
  ];

  it("measures only stopped tranches; an unstopped one makes it a lower bound", () => {
    const r = stagedRiskOf(ladder, 110, "long");
    expect(r.basis).toBe("lower-bound");
    expect(r.openRiskFromMark).toBe(1500); // (110-95)*100, never + 110*100
    expect(r.unstoppedQty).toBe(100);
    expect(r.unstoppedCost).toBe(11000);
    expect(r.atStopParts).toEqual([500]); // (100-95)*100 against its own fill
  });

  it("no stopped tranche is unmeasured (null), not zero and not the market value", () => {
    const r = stagedRiskOf([{ qty: 10, price: 50, stop: null }], 60, "long");
    expect(r.basis).toBe("unmeasured");
    expect(r.openRiskFromMark).toBeNull();
    expect(r.atStopParts).toEqual([]);
  });

  it("an unknown mark leaves the from-mark figure null but keeps the at-stop parts", () => {
    const r = stagedRiskOf([{ qty: 10, price: 50, stop: 45 }], null, "long");
    expect(r.basis).toBe("complete");
    expect(r.openRiskFromMark).toBeNull();
    expect(r.atStopParts).toEqual([50]);
  });

  it("mirrors a short: stops above the fills, a trailed-past stop is a negative part", () => {
    const r = stagedRiskOf(
      [
        { qty: 100, price: 100, stop: 105 },
        { qty: 100, price: 110, stop: 108 }, // trailed below its own fill
      ],
      100,
      "short",
    );
    expect(r.atStopParts).toEqual([500, -200]);
    // from the mark 100: (105-100)*100 + (108-100)*100
    expect(r.openRiskFromMark).toBe(1300);
  });

  it("clamps each tranche's from-mark risk at 0 (a stop beyond the mark is not negative risk)", () => {
    const r = stagedRiskOf(
      [
        { qty: 100, price: 100, stop: 95 },
        { qty: 100, price: 105, stop: 115 }, // above the mark on a long
      ],
      112,
      "long",
    );
    expect(r.openRiskFromMark).toBe(1700);
  });
});

describe("stagedGapParts", () => {
  it("one row per stopped tranche at its OWN fill, one stopless row for the rest, paise rounded once", () => {
    const parts = stagedGapParts([
      { qty: 3, price: 123.456, stop: 120 },
      { qty: 7, price: 130.333, stop: null },
      { qty: 5, price: 131.1, stop: null },
    ]);
    expect(parts).toEqual([
      { qty: 3, investedP: Math.round(3 * 123.456 * 100), stopP: 12000 },
      { qty: 12, investedP: Math.round(7 * 130.333 * 100) + Math.round(5 * 131.1 * 100), stopP: null },
    ]);
  });

  it("an all-stopped ladder has no stopless row", () => {
    expect(stagedGapParts([{ qty: 1, price: 10, stop: 9 }])).toEqual([{ qty: 1, investedP: 1000, stopP: 900 }]);
  });
});
