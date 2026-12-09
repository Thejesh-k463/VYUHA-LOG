import { describe, it, expect } from "vitest";
import { chargeShare, computeKpis, type AnalyticsTrade } from "@/lib/analytics/metrics";
import { CONTRACT_FIXTURES, GROUP_RULES } from "@/lib/intelligence/rules/group";

// v4.9.0 W0 LB-06 (report 4.8.1 #8; 47 D3): charges as a % of a gross LOSS is
// not a share of anything ("380 % of gross"). The dashboard's charges line reads
// `chargeShare`, which states both rupee figures on a gross loss instead.
function t(p: Partial<AnalyticsTrade>): AnalyticsTrade {
  return {
    broker: "dhan", bucket: "active", segment: "index_option",
    netPnl: 0, grossPnl: 0, chargesTotal: 0, rMultiple: null, isOpen: false,
    sellDate: "2026-06-01", buyDate: "2026-06-01", setupTag: null,
    acquisition: null, acquisitionPrice: null, buyValue: 0,
    ...p,
  };
}

describe("chargeShare — the dashboard's charges line", () => {
  it("a gross LOSS states rupees, never a % of it", () => {
    const k = computeKpis([t({ netPnl: -1380, grossPnl: -1000, chargesTotal: 380 })]);
    expect(chargeShare(k)).toEqual({ kind: "gross-loss", charges: 380, grossLoss: 1000 });
  });

  it("a gross PROFIT is still a share of it", () => {
    const k = computeKpis([t({ netPnl: 900, grossPnl: 1000, chargesTotal: 100 })]);
    expect(chargeShare(k)).toEqual({ kind: "pct", pct: 10 });
  });

  it("the group charge-drag rule refuses on a gross LOSS and still fires on a gross profit", () => {
    const rule = GROUP_RULES.find((r) => r.id === "charge-drag")!;
    const lossGroup = CONTRACT_FIXTURES[0];
    expect(lossGroup.kpis.grossPnl).toBeLessThan(0);
    expect(lossGroup.kpis.charges / Math.abs(lossGroup.kpis.grossPnl)).toBeGreaterThan(0.3); // would have fired before
    expect(rule.compute(lossGroup)).toBeNull();
    expect(rule.compute(CONTRACT_FIXTURES[2])?.headline).toContain("40%");
  });

  it("gross exactly 0 has no denominator", () => {
    const k = computeKpis([
      t({ netPnl: 900, grossPnl: 1000, chargesTotal: 100 }),
      t({ netPnl: -1100, grossPnl: -1000, chargesTotal: 100 }),
    ]);
    expect(chargeShare(k)).toEqual({ kind: "gross-zero" });
  });
});
