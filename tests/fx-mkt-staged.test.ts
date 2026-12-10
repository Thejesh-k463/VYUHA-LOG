import { describe, expect, it } from "vitest";
import { computeTrackerRow, stagedPartRiskP } from "@/lib/live/tracker-row";
import { gapHeat, gapHeatRowsOf, portfolioHeat, type GapBar, type HeatRow } from "@/lib/live/heat";
import { stagedGapParts, type RiskTranche } from "@/lib/risk/staged-risk";
import { positionOpenRiskText } from "@/components/risk/risk-cockpit-client";
import type { LivePosition, Mark } from "@/lib/live/types";

// v4.9.0 release-audit fix lane FX-MKT, item 1 (design review D7: K1, K2, MA-F3)
// and the TB-S5 survivor. Every staged consumer reads ONE rule
// (`lib/risk/staged-risk.ts`): a stopped tranche against its own fill and stop,
// an unstopped tranche not measured (lower bound), none stopped = null.

const position = (over: Partial<LivePosition> = {}): LivePosition => ({
  id: 1,
  accountId: 1,
  symbol: "TCS",
  tradingsymbol: "TCS",
  segment: "eq_delivery",
  instrumentType: "equity",
  side: "long",
  qty: 200,
  avgEntryP: 10_500,
  investedP: 2_100_000, // 200 × ₹105.00
  entryDate: "2026-08-01",
  slPlannedP: 9_500, // ONE position-level stop at ₹95
  trailingSlP: null,
  targetPlannedP: null,
  riskAmountP: null,
  lotSize: 1,
  sector: "IT",
  sectorTier: "user",
  ...over,
});
const mark = (markP: number | null): Mark => ({ markP, staleness: markP === null ? null : "eod", asOf: "2026-12-09" });
const ctx = { today: "2026-12-10", capitalP: 10_000_000 };

describe("K2 — the desk's riskAtStop reads a staged ladder tranche by tranche", () => {
  it("each stopped tranche against its own fill, never one stop × the whole qty", () => {
    // 100 @ ₹100 stop ₹95 (risk ₹500) + 100 @ ₹110 stop ₹108 (risk ₹200).
    // The old rule: (105 − 95) × 200 = ₹2,000.
    const parts = stagedGapParts([
      { qty: 100, price: 100, stop: 95 },
      { qty: 100, price: 110, stop: 108 },
    ]);
    const row = computeTrackerRow(position(), mark(11_200), ctx, parts);
    expect(row.riskAtStopP).toBe(70_000);
  });

  it("an unstopped tranche is not measured; none stopped is null, not the parent's stop", () => {
    const mixed = computeTrackerRow(position(), mark(11_000), ctx, stagedGapParts([
      { qty: 100, price: 100, stop: 95 },
      { qty: 100, price: 110, stop: null },
    ]));
    expect(mixed.riskAtStopP).toBe(50_000);
    const none = computeTrackerRow(position(), mark(11_000), ctx, stagedGapParts([
      { qty: 100, price: 100, stop: null },
      { qty: 100, price: 110, stop: null },
    ]));
    expect(none.riskAtStopP).toBeNull();
  });

  it("an unstaged row keeps the position stop (no parts = unchanged)", () => {
    expect(computeTrackerRow(position(), mark(11_000), ctx).riskAtStopP).toBe(2_100_000 - 200 * 9_500);
  });
});

describe("D7 seam — desk heat, desk gap triple and /risk gap triple agree on a ladder", () => {
  // Tranche 2 trailed PAST its own fill: its part is −₹300 (locked-in), and must
  // not be netted against tranche 1's ₹500 anywhere.
  const tranches: RiskTranche[] = [
    { qty: 100, price: 100, stop: 95 },
    { qty: 100, price: 110, stop: 113 },
    { qty: 50, price: 120, stop: null },
  ];
  const bars: GapBar[] = Array.from({ length: 25 }, () => ({ open: 99, prevClose: 100 }));

  // The desk, built exactly as components/live/load-desk.ts builds it.
  const parts = stagedGapParts(tranches);
  const row = computeTrackerRow(position({ qty: 250, investedP: 2_700_000 }), mark(11_500), ctx, parts);
  const heatRow: HeatRow = {
    id: 1,
    riskAtStopP: row.riskAtStopP,
    investedP: row.investedP,
    sector: null,
    sectorTier: null,
    riskPartsP: parts.filter((x) => x.stopP !== null).map((x) => stagedPartRiskP("long", x)),
    riskLowerBound: parts.some((x) => x.stopP === null),
  };
  const deskHeat = portfolioHeat([heatRow], ctx.capitalP);
  const deskGap = gapHeat(parts.map((p) => ({ id: 1, side: "long" as const, ...p, markP: row.markP, gaps: [0.01] })));
  // /risk, through app/risk/page.tsx's own row builder.
  const riskGap = gapHeat(
    gapHeatRowsOf(
      [{ id: 1, side: "long", qty: 250, entry: 108, mtm: 115, marked: true, originalSl: 95, trailingSl: null, tranches }],
      () => bars,
    ),
  );

  it("at-stops is ₹500 everywhere — clamped per tranche, the −₹300 is locked-in profit", () => {
    expect(deskHeat.openRiskP).toBe(50_000);
    expect(deskHeat.lockedInProfitP).toBe(30_000);
    expect(deskGap.atStopsP).toBe(50_000);
    expect(riskGap.atStopsP).toBe(50_000);
  });

  it("the unstopped tranche makes desk heat a LOWER BOUND, and both triples count one stopless position", () => {
    expect(deskHeat.basis).toBe("lower-bound");
    expect(deskHeat.rowsCounted).toBe(1);
    // Not a stopless ROW — a partial one, so the desk says which (DESK_COPY.heatPartial).
    expect(deskHeat.rowsWithoutStop).toBe(0);
    expect(deskHeat.partialRows).toBe(1);
    expect(deskGap.stoplessRows).toBe(1);
    expect(riskGap.stoplessRows).toBe(1);
  });

  it("/risk values each tranche at its OWN fill, not the weighted entry", () => {
    const rows = gapHeatRowsOf(
      [{ id: 1, side: "long", qty: 250, entry: 108, mtm: 115, marked: true, originalSl: 95, trailingSl: null, tranches }],
      () => bars,
    );
    expect(rows.map((r) => r.investedP)).toEqual([1_000_000, 1_100_000, 600_000]);
  });
});

describe("MA-F3 — /risk's gap view has no mark where the desk has none", () => {
  const bars: GapBar[] = Array.from({ length: 25 }, () => ({ open: 95, prevClose: 100 }));
  const unmarked = { id: 7, side: "long" as const, qty: 10, entry: 100, mtm: 100, originalSl: 90, trailingSl: null };

  it("marked: false hands gapHeat a null mark → the stopped row is NOT MEASURED (lower bound)", () => {
    const v = gapHeat(gapHeatRowsOf([{ ...unmarked, marked: false }], () => bars));
    expect(v.gapBasis).toBe("lower-bound");
    expect(v.notMeasuredRows).toBe(1);
    expect(v.ifGapP).toBe(v.atStopsP);
  });

  it("a marked row is measured from its mark (absent flag = marked)", () => {
    const v = gapHeat(gapHeatRowsOf([unmarked], () => bars));
    expect(v.gapBasis).toBe("complete");
  });
});

describe("K1 — the cockpit says 'at least' for a lower-bound position", () => {
  it("prefixes a mixed ladder's figure and leaves a complete one alone", () => {
    expect(positionOpenRiskText({ openRiskAmt: 1500, openRiskPct: 1.5, openRiskLowerBound: true }, true)).toBe("at least 1.50%");
    expect(positionOpenRiskText({ openRiskAmt: 1500, openRiskPct: 1.5, openRiskLowerBound: false }, true)).toBe("1.50%");
    expect(positionOpenRiskText({ openRiskAmt: null, openRiskPct: null, openRiskLowerBound: false }, true)).toBe("—");
  });
});

describe("TB-S5 — gapHeat floors a stop trailed above entry at 0 (A and B)", () => {
  it("long, entry ₹100, stop ₹110, mark ₹120, 1% gaps → at stops 0 and if they gap 0", () => {
    const v = gapHeat([{ id: 1, side: "long", qty: 1, investedP: 10_000, stopP: 11_000, markP: 12_000, gaps: Array(20).fill(0.01) }]);
    expect(v.atStopsP).toBe(0);
    expect(v.ifGapP).toBe(0);
    expect(v.atStopsP!).toBeLessThanOrEqual(v.ifGapP!);
  });
});
