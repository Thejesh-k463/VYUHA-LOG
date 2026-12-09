// v4.9.0 W3 FE-13 — dependence-honest intervals in the Edge Clinic: the cell CI and p,
// every gap check and the hold ratio come from a day-clustered bootstrap
// (lib/analytics/evidence.ts `clusterBootstrap`). Each case was graded on iid draws before.
import { describe, expect, it } from "vitest";
import { edgeClinic, type ClinicTrade } from "@/lib/analytics/edge-clinic";

let nextId = 1;
const day = (i: number) => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10);
function ct(p: Partial<ClinicTrade>): ClinicTrade {
  return {
    id: nextId++, segment: "eq_intraday", buyQty: 10, sellQty: 10, side: "long", buyDate: day(0), sellDate: day(0),
    entryTime: null, exitTime: null, isOpen: false, grossPnl: 0, chargesTotal: 0, netPnl: 0, rMultiple: 0,
    riskAmount: 1000, riskSource: "set", slPlanned: null, trailingSl: null, avgBuyPrice: 100, avgSellPrice: 100,
    setupTag: null, ruleViolations: null, entryDte: null, lotSize: null, ...p,
  };
}
const withR = (r: number, p: Partial<ClinicTrade>) => ct({ rMultiple: r, netPnl: r * 1000, grossPnl: r * 1000, ...p });

describe("cells: forty trades of one session are one session's evidence", () => {
  // 12 sessions × 10 trades; every trade of a session shares that session's outcome.
  const dayMeans = [3, -2, 4, 1, -3, 5, 2, -1, 0, 6, -4, 2];
  const book = dayMeans.flatMap((m, d) => Array.from({ length: 10 }, (_, i) => withR(m + (i - 4.5) * 0.01, { buyDate: day(d), sellDate: day(d) })));
  const cell = edgeClinic(book, { today: "2026-03-01" }).cells.find((c) => c.key === "all|all")!;

  it("the interval spans zero once the sessions are resampled (iid: 1.08 R, clearly above 0)", () => {
    expect(cell.meanR!).toBeGreaterThan(1);
    expect(cell.ci!.lo).toBeLessThan(0);
    expect(cell.grade).toBe("unclear");
  });

  it("reports the sessions and the effective n, and p agrees with the interval", () => {
    expect(cell.clusters).toBe(12);
    expect(cell.nEff!).toBeLessThan(20);
    expect(cell.pTwoSided!).toBeGreaterThan(0.05);
    expect(cell.copy.detail).toMatch(/over 12 trading days/);
  });
});

describe("cells: under ten sessions a cell is never established", () => {
  it("a strong edge over 6 sessions reads `likely`, not `established`", () => {
    const book = Array.from({ length: 60 }, (_, i) => withR(2 + (i % 5) * 0.1, { buyDate: day(i % 6), sellDate: day(i % 6) }));
    const cell = edgeClinic(book, { today: "2026-03-01" }).cells.find((c) => c.key === "all|all")!;
    expect(cell.ci!.lo).toBeGreaterThan(0);
    expect(cell.grade).toBe("likely");
    expect(cell.clusters).toBe(6);
    expect(cell.verb).not.toBe("imperative");
  });
});

describe("gap checks: one trading day gives no interval", () => {
  it("rule adherence over 30 trades of ONE session is insufficient, not a confident gap", () => {
    const book = Array.from({ length: 30 }, (_, i) =>
      withR(i % 2 ? 1.5 : -1.5, { ruleViolations: i % 2 ? [] : ["Playbook: Wait for the retest"] }),
    );
    const rep = edgeClinic(book, { today: "2026-03-01" });
    const chk = rep.cells.find((c) => c.key === "all|all")!.ruleAdherence.check!;
    expect(chk.grade).toBe("insufficient");
    expect(chk.copy.detail).toMatch(/one trading day/);
  });
});

describe("hold ratio: the second uncorrected source of `established` is capped", () => {
  it("losers held 5 days vs winners 1 day reads `likely` with the not-corrected note", () => {
    const book: ClinicTrade[] = [];
    for (let i = 0; i < 40; i++) {
      const win = i % 2 === 0;
      book.push(withR(win ? 1 : -1, { buyDate: day(i * 7), sellDate: day(i * 7 + (win ? 1 : 5)) }));
    }
    const hold = edgeClinic(book, { today: "2027-03-01" }).behaviour[0].hold;
    expect(hold.days.holdRatio).toBe(5);
    expect(hold.days.disposition).toBe(true);
    expect(hold.days.grade).toBe("likely");
    expect(hold.copy.detail).toMatch(/not corrected for the other behaviour checks/);
  });
});
