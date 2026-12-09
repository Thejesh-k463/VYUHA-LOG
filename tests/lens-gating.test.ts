import { describe, expect, it } from "vitest";
import { toLensRow, type LensRow } from "@/lib/domain/lens-edge";
import { computeKpis, type AnalyticsTrade } from "@/lib/analytics/metrics";
import { kpiEvidence } from "@/lib/analytics/evidence";

/**
 * The Lenses hybrid gate is a statement about the WIRE, not about CSS: when
 * unlicensed, the Pro figures must not exist in the payload at all. These
 * tests serialise the split the way the RSC boundary will and assert the
 * absence — a blurred number would pass a render test and still be a leak.
 */

const trade = (over: Partial<AnalyticsTrade> = {}): AnalyticsTrade => ({
  broker: "dhan", bucket: "equity", segment: "eq_delivery",
  netPnl: 500, grossPnl: 520, chargesTotal: 20, rMultiple: 1.5,
  isOpen: false, sellDate: "2026-07-10", buyDate: "2026-07-01",
  setupTag: null,
  // edgeMeasurable needs a cost basis
  buyValue: 1000, sellValue: 1500,
  ...over,
} as AnalyticsTrade);

const kpisOf = (trades: AnalyticsTrade[]) => computeKpis(trades);

describe("the split is an allow-list", () => {
  it("free totals carry exactly the free fields — a new Kpis field lands nowhere by default", () => {
    const row = toLensRow(kpisOf([trade()]), false);
    expect(Object.keys(row.totals).sort()).toEqual(
      // chargeHeads is a deliberate free-side addition (v3.5.0): charges are
      // the user's own costs, the same side of the line as `charges` itself.
      ["chargeHeads", "charges", "closedCount", "count", "netPnl", "openCount", "unpricedCount", "unpricedNetPnl"].sort(),
    );
    expect(row.totals.chargeHeads).toBeNull(); // not computed unless a caller aggregates
    expect(row.edge).toBeNull();
  });

  it("pro edge carries exactly the pro fields", () => {
    const row = toLensRow(kpisOf([trade()]), true);
    expect(row.edge).not.toBeNull();
    expect(Object.keys(row.edge!).sort()).toEqual(
      // The v3.5.0 additions (streaks, avg win/loss) land PRO side — every new
      // derived-edge figure does, and the unlicensed-wire test proves absence.
      [
        "avgR", "expectancy", "losses", "profitFactor", "winRate", "wins",
        "avgWin", "avgLoss", "maxWinStreak", "maxLossStreak", "currentStreak",
        // v4.4.0 D2 — the Avg R denominator and its provenance split. Derived
        // edge counts, so Pro side like avgR itself; the unlicensed-wire test
        // below proves their absence from a free payload.
        "rCount", "rPlanCount", "rCapCount",
      ].sort(),
    );
  });
});

describe("Kpis.winnersNet / losersNet (v4.4.0 D6) cross NEITHER side", () => {
  // Together they rebuild the profit factor, which is Pro — so they are not
  // free totals; and the Pro edge already carries profitFactor itself, so they
  // add nothing there. The dashboard reads them from its own client-side Kpis.
  it("absent from the free wire AND the Pro wire", () => {
    const k = kpisOf([trade({ netPnl: 777 }), trade({ netPnl: -333 })]);
    expect(k.winnersNet).toBe(777);
    expect(k.losersNet).toBe(-333);
    for (const pro of [false, true]) {
      const wire = JSON.stringify(toLensRow(k, pro));
      expect(wire, `pro=${pro}`).not.toContain("winnersNet");
      expect(wire, `pro=${pro}`).not.toContain("losersNet");
    }
  });
});

describe("the serialisation proof", () => {
  it("an unlicensed payload contains no Pro field name and no Pro value", () => {
    const trades = [trade({ netPnl: 777 }), trade({ netPnl: -333 })];
    const k = kpisOf(trades);
    const wire = JSON.stringify(toLensRow(k, false));
    for (const field of [
      "winRate", "profitFactor", "expectancy", "avgR", "wins", "losses",
      "avgWin", "avgLoss", "maxWinStreak", "maxLossStreak", "currentStreak",
    ]) {
      expect(wire, `${field} leaked to an unlicensed client`).not.toContain(field);
    }
    // The expectancy value itself must be absent too, not just its label.
    expect(wire).not.toContain(String(k.expectancy));
    expect(wire).toContain('"edge":null');
  });

  it("insights never cross the wire unlicensed, even when a caller passes them", () => {
    // The gate lives in toLensRow, not in the page: a future call site that
    // forgets to check `pro` before running the rules still cannot leak.
    const k = kpisOf([trade({ netPnl: 777 }), trade({ netPnl: -333 })]);
    const insight = {
      id: "test-insight", tone: "warn" as const,
      headline: "SECRET-HEADLINE", evidence: [], sampleSize: 10,
    };
    const wire = JSON.stringify(toLensRow(k, false, { insights: [insight] }));
    expect(wire).not.toContain("insights");
    expect(wire).not.toContain("SECRET-HEADLINE");

    const proWire = JSON.stringify(toLensRow(k, true, { insights: [insight] }));
    expect(proWire).toContain("SECRET-HEADLINE");
  });

  it("a licensed row's edge matches computeKpis exactly — the gate changes visibility, never the maths", () => {
    const trades = [trade({ netPnl: 800 }), trade({ netPnl: -200 })];
    const k = kpisOf(trades);
    const row = toLensRow(k, true);
    expect(row.edge!.winRate).toBe(k.winRate);
    expect(row.edge!.expectancy).toBe(k.expectancy);
    expect(row.edge!.wins).toBe(k.wins);
  });
});

describe("the Infinity trap", () => {
  it("a group with no losing trade round-trips through JSON unchanged", () => {
    // profitFactor is grossWins/grossLosses = Infinity with zero losers. This
    // value now CROSSES the RSC payload, where JSON silently turns Infinity
    // into null — normalise it deliberately at the boundary instead.
    const k = kpisOf([trade({ netPnl: 100 }), trade({ netPnl: 200 })]);
    const row = toLensRow(k, true);
    expect(row.edge!.profitFactor).toBeNull(); // normalised, not Infinity
    const roundTripped = JSON.parse(JSON.stringify(row)) as LensRow;
    expect(roundTripped).toEqual(row);
  });
});

describe("FE-07 evidence chips ride INSIDE the Pro edge (v4.9.0 W2)", () => {
  const days = Array.from({ length: 12 }, (_, i) => `2026-07-${String(i + 1).padStart(2, "0")}`);
  const rows = days.flatMap((d, i) => [trade({ buyDate: d, sellDate: d, netPnl: i % 3 ? 400 : -300 }), trade({ buyDate: d, sellDate: d, netPnl: i % 4 ? 250 : -150 })]);
  const evidence = kpiEvidence(rows);

  it("pro: the wire carries the chips; free: no interval even when a caller computed one", () => {
    const pro = JSON.stringify(toLensRow(kpisOf(rows), true, { evidence }));
    expect(pro).toContain("\"evidence\"");
    expect(pro).toContain("\"clusters\":12");
    const free = JSON.stringify(toLensRow(kpisOf(rows), false, { evidence }));
    expect(free).not.toContain("evidence");
    expect(free).not.toContain("clusters");
  });

  it("absent when the caller computed none — the pro key pin above is unchanged", () => {
    expect(toLensRow(kpisOf(rows), true).edge).not.toHaveProperty("evidence");
  });
});
