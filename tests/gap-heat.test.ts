import { describe, it, expect } from "vitest";
import { adverseGaps, gap95, gapHeat, GAP_MIN_SESSIONS, portfolioHeat, type GapHeatRow } from "@/lib/live/heat";

/**
 * v4.9.0 W2 FE-05 — the heat triple (lib/live/heat.ts `gapHeat`): A at stops,
 * B if they gap (fill = min(stop, mark × (1 − g95)), the row's OWN 95th-pct
 * adverse overnight gap), C stopless, never summed. RED on HEAD: the function
 * does not exist.
 */

/** n gaps of `g` (fraction) each — a flat series whose 95th percentile is g. */
const flat = (n: number, g: number) => Array.from({ length: n }, () => g);

const long = (over: Partial<GapHeatRow> = {}): GapHeatRow => ({
  id: 1, side: "long", qty: 100, investedP: 100 * 10_000, stopP: 9_500, markP: 10_000, gaps: flat(30, 0.08), ...over,
});

describe("adverseGaps / gap95", () => {
  it("a long is hurt by a gap DOWN, a short by a gap UP; favourable gaps count as 0", () => {
    const bars = [{ open: 95, prevClose: 100 }, { open: 104, prevClose: 100 }, { open: 0, prevClose: 100 }];
    expect(adverseGaps(bars, "long")).toEqual([0.05, 0]);
    expect(adverseGaps(bars, "short").map((x) => Math.round(x * 1e6) / 1e6)).toEqual([0, 0.04]);
  });

  it("nearest-rank 95th percentile; under 20 gaps is not measured", () => {
    expect(gap95(flat(GAP_MIN_SESSIONS - 1, 0.1))).toBeNull();
    const g = [...flat(19, 0.01), 0.5]; // 20 gaps: rank ceil(19) = the 19th = 0.01
    expect(gap95(g)).toBe(0.01);
    expect(gap95([...flat(18, 0.01), 0.3, 0.5])).toBe(0.3);
  });
});

describe("gapHeat — A ≤ B, C apart", () => {
  it("long: the gap fill (10,000 × 0.92 = 9,200) is worse than the stop (9,500) → B > A", () => {
    const v = gapHeat([long()]);
    expect(v.atStopsP).toBe(100 * 500);
    expect(v.ifGapP).toBe(100 * 800);
    expect(v.gapBasis).toBe("complete");
  });

  it("a small gap never makes B better than the stop: B = A", () => {
    const v = gapHeat([long({ gaps: flat(30, 0.01) })]);
    expect(v.ifGapP).toBe(v.atStopsP);
  });

  it("short mirrors: fill = max(stop, mark × (1 + g95))", () => {
    const v = gapHeat([long({ side: "short", stopP: 10_500, gaps: flat(30, 0.08) })]);
    expect(v.atStopsP).toBe(100 * 500);
    expect(v.ifGapP).toBe(100 * 800);
  });

  it("a derivative with < 20 sessions of its own gaps is NOT MEASURED: counted, at-stop in B, B a lower bound", () => {
    const v = gapHeat([long(), long({ id: 2, gaps: flat(5, 0.5) })]);
    expect(v.notMeasuredRows).toBe(1);
    expect(v.gapBasis).toBe("lower-bound");
    expect(v.ifGapP).toBe(100 * 800 + 100 * 500);
  });

  it("stopless rows are C with their count, never in A or B; A equals portfolioHeat's open risk", () => {
    const rows = [long(), long({ id: 3, stopP: null, markP: 12_000 })];
    const v = gapHeat(rows);
    expect(v).toMatchObject({ stoplessRows: 1, stoplessP: 100 * 12_000, atStopsP: 50_000 });
    const h = portfolioHeat(
      rows.map((r) => ({ id: r.id, riskAtStopP: r.stopP === null ? null : r.investedP - r.qty * r.stopP, investedP: r.investedP, sector: null, sectorTier: null })),
      null,
    );
    expect(v.atStopsP).toBe(h.openRiskP);
  });

  it("no stopped row (W0 B4b): A and B are null, never ₹0", () => {
    const v = gapHeat([long({ stopP: null })]);
    expect(v.atStopsP).toBeNull();
    expect(v.ifGapP).toBeNull();
  });

  it("A ≤ B over a mixed book", () => {
    const rows = [long(), long({ id: 2, side: "short", stopP: 10_200, gaps: flat(40, 0.03) }), long({ id: 4, stopP: 11_000 })];
    const v = gapHeat(rows);
    expect(v.atStopsP!).toBeLessThanOrEqual(v.ifGapP!);
  });
});
