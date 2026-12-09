import { describe, it, expect } from "vitest";
import { summarise, parentAggregate, type Leg } from "@/lib/domain/staged";
import { realisedRows, openFifoTranches, type LadderInput, type RealisedParent } from "@/lib/analytics/realised-rows";
import { aggregateTradesByFy, computeFySetOff } from "@/lib/analytics/capital-gains";
import { openLotsOf } from "@/lib/analytics/harvest";

/**
 * v4.9.0 W0 D5 — owner ruling A4 (2026-12-09): FIFO cost on TAX rows, the
 * weighted average for P&L. Seam: the SAME ladder through both bases, with
 * UNEQUAL entry prices (the oracle book's A1STG ladder has equal ones, so it
 * cannot see the difference — design review D5).
 *
 *   e1 100 @ 100  2025-01-10    e2 100 @ 200  2025-12-10    x1 100 @ 250  2026-02-10
 */
const legs: Leg[] = [
  { id: 1, seq: 1, kind: "entry", qty: 100, price: 100, tradeDate: "2025-01-10", chargesTotal: 0 },
  { id: 2, seq: 2, kind: "entry", qty: 100, price: 200, tradeDate: "2025-12-10", chargesTotal: 0 },
  { id: 3, seq: 3, kind: "exit", qty: 100, price: 250, tradeDate: "2026-02-10", chargesTotal: 0 },
];

function book(ls: Leg[]) {
  const position = summarise(ls, "long");
  const agg = parentAggregate(ls, "long");
  const parent: RealisedParent & { segment: string } = {
    id: 7, staged: true, segment: "eq_delivery", ...agg,
    grossPnl: position.realisedGross, chargesTotal: 0, netPnl: position.realisedGross,
    sttCtt: null, mtfInterest: null, pledgeCharges: null,
  };
  const ladders = new Map<number, LadderInput>([[7, { legs: ls, position }]]);
  return { parent, ladders };
}

describe("FIFO tax rows vs weighted-average P&L — one ladder, two bases (D5)", () => {
  const { parent, ladders } = book(legs);
  const fifo = realisedRows([parent], ladders, "fifo");
  const avg = realisedRows([parent], ladders, "average");

  it("tax (FIFO): cost 10,000, gain 15,000 — long-term from e1's date", () => {
    expect(fifo.map((r) => [r.buyDate, r.buyValue, r.netPnl])).toEqual([["2025-01-10", 10000, 15000]]);
    const [fy] = aggregateTradesByFy(
      fifo.map((r) => ({ segment: "eq_delivery", assetClass: "share" as const, buyDate: r.buyDate!, sellDate: r.sellDate!, fyDate: r.sellDate!, buyValue: r.buyValue!, sellValue: r.sellValue!, netPnl: r.netPnl! })),
      4, "2025-26",
    );
    expect(fy.ltcg112A).toBe(15000);
    expect(computeFySetOff(fy, []).taxDue).toBe(0); // inside the ₹1.25 L exemption
  });

  it("P&L (average): cost 15,000, gain 10,000 — differing by EXACTLY the cost gap", () => {
    expect(avg.map((r) => [r.buyValue, r.netPnl])).toEqual([[15000, 10000]]);
    expect(fifo[0].netPnl! - avg[0].netPnl!).toBe(15000 - 10000);
  });

  it("a CLOSED ladder settles to the parent under both bases (invariant 5)", () => {
    const closedLegs: Leg[] = [...legs, { id: 4, seq: 4, kind: "exit", qty: 100, price: 250, tradeDate: "2026-03-10", chargesTotal: 0 }];
    const c = book(closedLegs);
    const total = (rows: { netPnl?: number }[]) => rows.reduce((s, r) => s + (r.netPnl ?? 0), 0);
    expect(total(realisedRows([c.parent], c.ladders, "fifo"))).toBe(c.parent.netPnl);
    expect(total(realisedRows([c.parent], c.ladders, "average"))).toBe(c.parent.netPnl);
  });

  it("the open lot is e2's FIFO tranche: 100 @ 200 marked 150 carries −5,000 (never 0)", () => {
    const tranches = openFifoTranches(ladders);
    expect(tranches.get(7)).toEqual([{ legId: 2, tradeDate: "2025-12-10", price: 200, openQty: 100 }]);
    const lots = openLotsOf(
      [{ id: 7, symbol: "X", segment: "eq_delivery", buyDate: "2025-01-10", buyQty: 200, sellQty: 100, avgBuyPrice: 150 }],
      tranches, () => 150, () => "ST",
    );
    expect(lots).toEqual([{ id: -2, symbol: "X", qty: 100, entry: 200, mtm: 150, term: "ST", unrealised: -5000 }]);
  });
});
