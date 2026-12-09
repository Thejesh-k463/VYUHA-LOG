import { describe, it, expect } from "vitest";
import {
  computeEventTds,
  annotateDividendTds,
  summariseByCompanyFy,
  tdsThresholdFor,
  TDS_RATE,
  type DividendEvent,
} from "@/lib/analytics/dividend-tds";

// v4.9.0 W0 D4 (TX-05, audit M5) — the threshold is DATED data: ₹5,000 to FY
// 2024-25, ₹10,000 from FY 2025-26 (Finance Act 2025 s.57, in force 1-4-2025;
// Income-tax Act 2025 s.393(3) Table Sl.10(f) from tax year 2026-27). The pins
// below that used FY 2026-27 at ₹5,000 moved to FY 2024-25, where ₹5,000 is right.
const OLD = "2024-25";

describe("tdsThresholdFor — the s.194 / s.393 threshold by FY", () => {
  it("₹5,000 up to FY 2024-25, ₹10,000 from FY 2025-26", () => {
    expect(tdsThresholdFor("2020-21")).toBe(5000);
    expect(tdsThresholdFor("2024-25")).toBe(5000);
    expect(tdsThresholdFor("2025-26")).toBe(10000);
    expect(tdsThresholdFor("2026-27")).toBe(10000);
  });

  it("a ₹6,000 dividend from one company in FY 2025-26 carries NO TDS (audit M5)", () => {
    expect(computeEventTds("2025-26", 0, 6000)).toEqual({ tds: 0, net: 6000 });
    expect(computeEventTds(OLD, 0, 6000).tds).toBeCloseTo(600, 6);
  });
});

describe("computeEventTds", () => {
  it("no TDS when cumulative stays at or under the threshold", () => {
    expect(computeEventTds(OLD, 0, 3000)).toEqual({ tds: 0, net: 3000 });
    expect(computeEventTds(OLD, 2000, 3000)).toEqual({ tds: 0, net: 3000 }); // exactly 5000, not exceeding
    expect(computeEventTds("2026-27", 0, 10000)).toEqual({ tds: 0, net: 10000 }); // exactly 10,000
  });

  it("taxes the whole payment that pushes the aggregate over the threshold", () => {
    const { tds, net } = computeEventTds(OLD, 4000, 2000); // cumulative after = 6000 > 5000
    expect(tds).toBeCloseTo(2000 * TDS_RATE, 6);
    expect(net).toBeCloseTo(2000 - tds, 6);
  });

  it("taxes the whole payment when already past the threshold", () => {
    const { tds, net } = computeEventTds(OLD, 6000, 1000);
    expect(tds).toBeCloseTo(100, 6);
    expect(net).toBeCloseTo(900, 6);
  });

  it("a single payment exceeding the threshold outright is fully taxed", () => {
    expect(computeEventTds(OLD, 0, 10000).tds).toBeCloseTo(1000, 6);
    expect(computeEventTds("2026-27", 0, 10001).tds).toBeCloseTo(1000.1, 6);
  });
});

describe("annotateDividendTds — running threshold per company+FY", () => {
  it("keeps separate running totals per symbol", () => {
    const events: DividendEvent[] = [
      { symbol: "TCS", fy: "2026-27", date: "2026-04-01", grossAmount: 8000 },
      { symbol: "INFY", fy: "2026-27", date: "2026-04-01", grossAmount: 8000 },
      { symbol: "TCS", fy: "2026-27", date: "2026-07-01", grossAmount: 4000 }, // crosses TCS's ₹10,000
    ];
    const out = annotateDividendTds(events);
    const tcs2 = out.find((e) => e.symbol === "TCS" && e.date === "2026-07-01")!;
    const infy = out.find((e) => e.symbol === "INFY")!;
    expect(tcs2.tds).toBeGreaterThan(0);
    expect(infy.tds).toBe(0);
  });

  it("keeps separate running totals per FY for the same company", () => {
    const events: DividendEvent[] = [
      { symbol: "TCS", fy: "2025-26", date: "2025-06-01", grossAmount: 8000 },
      { symbol: "TCS", fy: "2026-27", date: "2026-06-01", grossAmount: 8000 }, // new FY — fresh threshold
    ];
    expect(annotateDividendTds(events).every((e) => e.tds === 0)).toBe(true);
  });

  it("orders events by date within a group regardless of input order", () => {
    const events: DividendEvent[] = [
      { symbol: "TCS", fy: OLD, date: "2024-09-01", grossAmount: 2000 },
      { symbol: "TCS", fy: OLD, date: "2024-04-01", grossAmount: 4000 },
    ];
    const out = annotateDividendTds(events);
    expect(out.find((e) => e.date === "2024-04-01")!.tds).toBe(0);
    expect(out.find((e) => e.date === "2024-09-01")!.tds).toBeGreaterThan(0);
  });
});

describe("summariseByCompanyFy", () => {
  it("aggregates gross/tds/net per company+FY and flags threshold crossing", () => {
    const events: DividendEvent[] = [
      { symbol: "TCS", fy: OLD, date: "2024-04-01", grossAmount: 4000 },
      { symbol: "TCS", fy: OLD, date: "2024-07-01", grossAmount: 2000 },
    ];
    const rows = summariseByCompanyFy(events);
    expect(rows).toHaveLength(1);
    expect(rows[0].grossTotal).toBe(6000);
    expect(rows[0].thresholdCrossed).toBe(true);
    expect(rows[0].tdsTotal).toBeCloseTo(200, 6); // 10% of the 2000 crossing payment
    expect(rows[0].netTotal).toBeCloseTo(5800, 6);
  });

  it("does not flag threshold when aggregate stays at or under the FY's threshold", () => {
    const rows = summariseByCompanyFy([{ symbol: "ITC", fy: "2026-27", date: "2026-04-01", grossAmount: tdsThresholdFor("2026-27") }]);
    expect(rows[0].thresholdCrossed).toBe(false);
    expect(rows[0].tdsTotal).toBe(0);
  });

  it("sorts rows by FY then symbol", () => {
    const events: DividendEvent[] = [
      { symbol: "TCS", fy: "2026-27", date: "2026-04-01", grossAmount: 100 },
      { symbol: "INFY", fy: "2025-26", date: "2025-04-01", grossAmount: 100 },
    ];
    expect(summariseByCompanyFy(events).map((r) => `${r.fy}:${r.symbol}`)).toEqual(["2025-26:INFY", "2026-27:TCS"]);
  });
});
