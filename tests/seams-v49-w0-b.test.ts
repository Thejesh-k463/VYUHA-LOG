import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";
import { fyOf } from "@/lib/domain/trading-day";
import { fyOfDate } from "@/lib/analytics/ais";
import { taxByFy } from "@/lib/analytics/tax";
import { itrPackByFy } from "@/lib/analytics/itr";
import { itrScheduleByFy } from "@/lib/analytics/itr-schedule";
import { aggregateTradesByFy } from "@/lib/analytics/capital-gains";
import { summariseByCompanyFy, tdsThresholdFor } from "@/lib/analytics/dividend-tds";
import { computeKpis } from "@/lib/analytics/metrics";
import { profitFactorRows } from "@/lib/domain/kpi-detail";
import { buildShareCard } from "@/lib/analytics/share-card";
import { reviewSession } from "@/lib/analytics/session-review";
import { computeExposure, type ExposureInput } from "@/lib/analytics/exposure";

/**
 * v4.9.0 W0 seam pass, PART 2 (B-TAX D3/D4/D5, B-COPY LB-01/05/11). Both real halves, no mocks of either side
 * (`next/cache` is stubbed as the oracle files do: it is the framework, not a seam half). Second file = second temp DB.
 *
 * | crossing value                    | producer                                           | consumer                                                       | unit   | test |
 * |-----------------------------------|----------------------------------------------------|----------------------------------------------------------------|--------|------|
 * | realised basis "fifo"/"average"   | lib/analytics/realised-rows.ts realisedRows        | tax-itr.ts:60 getTaxBase (tax page, ITR page, ITR export)      | ₹      | B1a |
 * |                                   |                                                    | realised-rows.ts:61 getFifoBook (harvest:70, advance-tax:77)   | ₹      | B1a |
 * |                                   |                                                    | capital.ts:45 getCapitalSummary ("average")                   | ₹      | B1b |
 * | FY label of a sell date           | lib/domain/trading-day.ts fyOf                     | tax.ts taxByFy, itr.ts itrPackByFy, itr-schedule itrScheduleByFy, capital-gains aggregateTradesByFy, ais fyOfDate | "YYYY-YY" | B2a-c |
 * | dividend TDS threshold by FY      | dividend-tds.ts tdsThresholdFor/computeEventTds    | corporate-actions-apply.ts applyCorporateAction ledger + note; tax page summariseByCompanyFy | ₹ | B3 |
 * | heat basis (stops coverage)       | lib/live/heat.ts portfolioHeat via load-desk.ts    | /risk app/risk/page.tsx inputs → computeExposure                 | enum   | B4 |
 * | profitFactor null (LB-11)         | metrics.ts computeKpis                             | kpi-detail profitFactorRows, share-card buildShareCard           | ratio  | B5a |
 * | adherencePct null (LB-05)         | session-review.ts reviewSession                    | sessions page / sunday-ritual-panel (JSX: NO CASE)               | %      | B5b |
 *
 * Book: STG staged ladder e1 100@100 2025-01-10, e2 100@200 2025-12-10, x1 100@250 2026-02-10 (FIFO gain 15,000 LT,
 * average 10,000); FYA/FYB/FYC closed 10 @ 100 → 110 sold 2026-03-31 / 2026-04-01 / legacy "01-04-2026"; HEAT1 (stop)
 * and HEAT2 (no stop) open; DIVCO open 100 sh for two dividends of ₹70/sh, FY24-25 and FY25-26.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

let t: TempDb;
let taxItr: typeof import("@/lib/queries/tax-itr");
let realisedQ: typeof import("@/lib/queries/realised-rows");
let tradesQ: typeof import("@/lib/queries/trades");
let capitalQ: typeof import("@/lib/queries/capital");
let ca: typeof import("@/lib/corporate-actions-apply");
let ledgerQ: typeof import("@/lib/queries/ledger");
let desk: typeof import("@/components/live/load-desk");
let riskPage: typeof import("@/app/(app)/risk/page");
let riskClient: typeof import("@/components/risk/risk-cockpit-client");
const ids: Record<string, number> = {};

function insert(over: Record<string, unknown>): number {
  const row = t.db.insert(t.schema.trades).values(tradeRow(over) as never).returning({ id: t.schema.trades.id }).get() as { id: number };
  return row.id;
}

// Measured locally 2026-12-10 (v4.9.0 W1, IN-08): this hook took 3.8–4.1 s over three runs (five
// temp-DB files in parallel, other builders on the machine) — migrate + seed + the dynamic imports
// (the desk loader and /risk page graphs are the bulk); over the 3 s hook budget for that reason.
// 30 s is for the Windows CI runner (> 15× slower on SQLite-file work, AGENTS.md Testing).
beforeAll(async () => {
  t = await openTempDb("seams-v49-w0-b", { seed: true });
  ids.STG = insert({
    symbol: "STG", tradingsymbol: "STG", bucket: "equity",
    buyQty: 200, avgBuyPrice: 150, buyValue: 30000, buyDate: "2025-01-10",
    sellQty: 100, avgSellPrice: 250, sellValue: 25000, sellDate: "2026-02-10",
    grossPnl: 10000, chargesTotal: 0, netPnl: 10000, isOpen: true, staged: true,
  });
  t.db.insert(t.schema.tradeLegs).values([
    { tradeId: ids.STG, kind: "entry", seq: 1, tradeDate: "2025-01-10", qty: 100, price: 100, chargesTotal: 0, netPnl: 0 },
    { tradeId: ids.STG, kind: "entry", seq: 2, tradeDate: "2025-12-10", qty: 100, price: 200, chargesTotal: 0, netPnl: 0 },
    { tradeId: ids.STG, kind: "exit", seq: 3, tradeDate: "2026-02-10", qty: 100, price: 250, chargesTotal: 0, netPnl: 10000, avgCostAtExit: 150 },
  ] as never).run();
  for (const [sym, sell] of [["FYA", "2026-03-31"], ["FYB", "2026-04-01"], ["FYC", "01-04-2026"]] as const) {
    ids[sym] = insert({
      symbol: sym, tradingsymbol: sym, bucket: "equity",
      buyQty: 10, avgBuyPrice: 100, buyValue: 1000, buyDate: "2024-01-01",
      sellQty: 10, avgSellPrice: 110, sellValue: 1100, sellDate: sell,
      grossPnl: 100, chargesTotal: 0, netPnl: 100, isOpen: false,
    });
  }
  ids.HEAT1 = insert({ symbol: "HEATONE", tradingsymbol: "HEATONE", bucket: "equity", buyQty: 10, avgBuyPrice: 1000, buyValue: 10000, buyDate: "2026-11-02", isOpen: true, slPlanned: 900 });
  ids.HEAT2 = insert({ symbol: "HEATTWO", tradingsymbol: "HEATTWO", bucket: "equity", buyQty: 10, avgBuyPrice: 500, buyValue: 5000, buyDate: "2026-11-02", isOpen: true });
  ids.DIV = insert({ symbol: "DIVCO", tradingsymbol: "DIVCO", bucket: "equity", buyQty: 100, avgBuyPrice: 100, buyValue: 10000, buyDate: "2024-06-01", isOpen: true });

  [taxItr, realisedQ, tradesQ, capitalQ, ca, ledgerQ, desk, riskPage, riskClient] = await Promise.all([
    import("@/lib/queries/tax-itr"),
    import("@/lib/queries/realised-rows"),
    import("@/lib/queries/trades"),
    import("@/lib/queries/capital"),
    import("@/lib/corporate-actions-apply"),
    import("@/lib/queries/ledger"),
    import("@/components/live/load-desk"),
    import("@/app/(app)/risk/page"),
    import("@/components/risk/risk-cockpit-client"),
  ]);
}, 30_000);
afterAll(() => t?.cleanup());

/* ─────────────────────────── B1: tax basis ─────────────────────────── */

describe("B1 one staged ladder — FIFO on every tax surface, average on capital", () => {
  it("B1a tax base, ITR page inputs, ITR export and the harvest/advance-tax FIFO book carry cost 10,000 / gain 15,000", () => {
    const base = taxItr.getTaxBase();
    const stg = base.realisedTrades.filter((r) => r.id === ids.STG);
    expect(stg.map((r) => [r.buyDate, r.buyValue, r.netPnl])).toEqual([["2025-01-10", 10000, 15000]]);
    const exp = taxItr.getItrExportRows().filter((r) => r.scrip === "STG");
    expect(exp.map((r) => [r.cost, r.netGain, r.term])).toEqual([[10000, 15000, "LT"]]);
    const pageIn = taxItr.getItrPageInputs();
    const fy2526 = aggregateTradesByFy(pageIn.capitalGains, 4, "2026-27").find((f) => f.fy === "2025-26")!;
    expect(fy2526.ltcg112A).toBe(15000 + 100); // STG + FYA
    const book = realisedQ.getFifoBook(tradesQ.getTrades());
    expect(book.realised.filter((r) => r.id === ids.STG).map((r) => r.netPnl)).toEqual([15000]);
    expect(book.openTranches.get(ids.STG)).toEqual([{ legId: expect.any(Number), tradeDate: "2025-12-10", price: 200, openQty: 100 }]);
  });

  it("B1b capital (P&L) reads the same ladder at the weighted average: 10,000, differing by exactly the cost gap", () => {
    const cap = capitalQ.getCapitalSummary();
    // equity bucket = STG 10,000 (average) + FYA/FYB/FYC 3 × 100
    expect(cap.equityRealised).toBe(10000 + 300);
    const taxStg = taxItr.getTaxBase().realisedTrades.find((r) => r.id === ids.STG)!.netPnl;
    expect(taxStg - (cap.equityRealised - 300)).toBe(15000 - 10000);
  });
});

/* ─────────────────────────── B2: fyOf ─────────────────────────── */

describe("B2 one FY bucketer — every former private copy agrees on 31 Mar / 1 Apr / a legacy day-first date", () => {
  it("B2a fyOf and the AIS bucketer", () => {
    expect([fyOf("2026-03-31", 4, null), fyOf("2026-04-01", 4, null), fyOf("01-04-2026", 4, null)]).toEqual(["2025-26", "2026-27", "2026-27"]);
    expect([fyOfDate("2026-03-31"), fyOfDate("2026-04-01"), fyOfDate("01-04-2026")]).toEqual(["2025-26", "2026-27", "2026-27"]);
  });

  it("B2b an impossible or blank date is null where the caller asks for null — never a fabricated FY", () => {
    expect([fyOf("2026-02-30", 4, null), fyOf("", 4, null), fyOf(null, 4, null), fyOfDate("2026-13-01")]).toEqual([null, null, null, null]);
  });

  it("B2c tax pack, ITR pack, ITR schedule and capital-gains file FYA in 2025-26 and FYB + legacy FYC in 2026-27 — from the real tax base", () => {
    const base = taxItr.getTaxBase();
    const pageIn = taxItr.getItrPageInputs();
    const keep = new Set([ids.FYA, ids.FYB, ids.FYC]);
    // taxRows, pack, capitalGains and schedule are 1:1 with realisedTrades, in order (tax-itr.ts:133, itr.ts itrPageInputs).
    const fyaIdx = base.realisedTrades.map((r, i) => (keep.has(r.id) ? i : -1)).filter((i) => i >= 0);
    expect(fyaIdx).toHaveLength(3);
    const pick = <T,>(arr: readonly T[]) => fyaIdx.map((i) => arr[i]);
    const tax = taxByFy(pick(base.taxRows), 4, "2099-00");
    expect(tax.map((f) => [f.fy, f.ltcg112A]).sort()).toEqual([["2025-26", 100], ["2026-27", 200]]);
    const pack = itrPackByFy(pick(pageIn.pack), 4, "2099-00");
    expect(pack.map((f) => [f.fy, f.capitalGains.ltcg112A]).sort()).toEqual([["2025-26", 100], ["2026-27", 200]]);
    const cg = aggregateTradesByFy(pick(pageIn.capitalGains), 4, "2099-00");
    expect(cg.map((f) => [f.fy, f.ltcg112A]).sort()).toEqual([["2025-26", 100], ["2026-27", 200]]);
    const sched = itrScheduleByFy(pick(pageIn.schedule), 4, "2099-00");
    expect(sched.map((f) => f.fy).sort()).toEqual(["2025-26", "2026-27"]);
  });
});

/* ─────────────────────────── B3: dividend TDS ─────────────────────────── */

describe("B3 dividend TDS threshold by FY — the apply path and the tax page's summary agree", () => {
  it("B3 ₹7,000 to one company: TDS above ₹5,000 in FY 2024-25, none under ₹10,000 in FY 2025-26", () => {
    const mk = (exDate: string) =>
      (t.db.insert(t.schema.corporateActions).values({ symbol: "DIVCO", type: "dividend", exDate, dividendPerShare: 70 } as never).returning({ id: t.schema.corporateActions.id }).get() as { id: number }).id;
    const r1 = ca.applyCorporateAction(mk("2025-03-10"));
    const r2 = ca.applyCorporateAction(mk("2025-09-10"));
    expect(r1.ok && r2.ok).toBe(true);
    expect(r1.message).toContain("FY 2024-25 aggregate crossed ₹5,000");
    expect(r2.message).not.toContain("TDS");
    const tdsRows = t.sqlite.prepare("SELECT date, amount_paise AS p, note FROM ledger_entries WHERE type = 'dividend_tds' AND symbol = 'DIVCO'").all() as { date: string; p: number; note: string }[];
    expect(tdsRows.map((r) => [r.date, r.p])).toEqual([["2025-03-10", -70000]]);
    expect(tdsRows[0].note).toBe("DIVCO TDS @10% on dividend (FY 2024-25 aggregate crossed ₹5,000)");
    // The tax page's path: the same ledger rows → fyOf → summariseByCompanyFy.
    const events = ledgerQ.getDividendLedgerEntries().filter((e) => e.symbol === "DIVCO").map((e) => ({
      symbol: e.symbol, fy: fyOf(e.date, 4, "2099-00"), date: e.date, grossAmount: e.amountPaise / 100,
    }));
    expect(summariseByCompanyFy(events).map((s) => [s.fy, s.grossTotal, s.tdsTotal, s.thresholdCrossed])).toEqual([
      ["2024-25", 7000, 700, true],
      ["2025-26", 7000, 0, false],
    ]);
    expect([tdsThresholdFor("2024-25"), tdsThresholdFor("2025-26")]).toEqual([5000, 10000]);
  });
});

/* ─────────────────────────── B4: heat basis ─────────────────────────── */

type El = { type?: unknown; props?: { children?: unknown; inputs?: ExposureInput[]; capitals?: { all: number } } };
function findProps(node: unknown, type: unknown): El["props"] | null {
  if (node == null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const n of node) { const f = findProps(n, type); if (f) return f; }
    return null;
  }
  const el = node as El;
  if (el.type === type) return el.props ?? null;
  return findProps(el.props?.children, type);
}

describe("B4 heat basis — the Live Desk and /risk agree about one book", () => {
  async function both() {
    const d = await desk.loadLiveDesk({ pro: true });
    const tree = await (riskPage.default as () => unknown)();
    const props = findProps(tree, riskClient.RiskCockpitClient)!;
    // The SAME open book on both sides: every open row the page hands its client (HEAT1, HEAT2, STG, DIVCO).
    const e = computeExposure(props.inputs!, props.capitals!.all);
    return { heat: d.heat!, e };
  }

  it("B4a one stop of two: desk 'lower-bound' ⇔ /risk openRiskLowerBound; neither reads 0 of the stopped row", async () => {
    const { heat, e } = await both();
    // The desk counts every open row (STG / DIVCO have no stop either).
    expect(heat.basis).toBe("lower-bound");
    expect(heat.openRiskP).toBe(100000); // 10 × (1000 − 900) in paise
    expect(e.openRiskLowerBound).toBe(true);
    expect(e.openRiskPct).not.toBe(0);
    // Renders the /risk page and the desk: measured 1,409 ms alone locally (2026-12-11, --reporter=verbose); it
    // timed out at the 5 s default twice under the full parallel verify.
  }, 20_000);

  // DEFECT (seam pass v4.9.0 W0 part 2): lib/analytics/exposure.ts:287-288 — a STAGED position whose open tranche
  // has no stop counts `mtm × qty` as open risk ("unstopped: the whole position is the risk"), so with no stop
  // anywhere /risk prints openRiskPct 0.88 % + "lower bound" (STG: 100 × 150 = ₹15,000 on ₹17 L) while the Live
  // Desk (lib/live/heat.ts, LB-01) says basis "no-stops", open risk null. Right: an unstopped tranche is
  // UNMEASURED (null), the same as an unstopped unstaged row two lines below (:296). FIXED by the session (00:42):
  // a ladder with no stopped tranche is null in computeExposure.
  it("B4b no stop anywhere: desk 'no-stops' + null open risk ⇔ /risk openRiskPct null", async () => {
    t.sqlite.prepare("UPDATE trades SET sl_planned = NULL WHERE id = ?").run(ids.HEAT1);
    try {
      const { heat, e } = await both();
      expect([heat.basis, heat.openRiskP, heat.heatPpm]).toEqual(["no-stops", null, null]);
      expect([e.openRiskPct, e.openRiskLowerBound]).toEqual([null, false]);
    } finally {
      t.sqlite.prepare("UPDATE trades SET sl_planned = 900 WHERE id = ?").run(ids.HEAT1);
    }
  });
});

describe("B4c heat basis — the unstaged rows, where both sides already agree", () => {
  it("B4c no stop anywhere: desk stoppedRows 0 / 'no-stops' ⇔ /risk measures none of the unstaged rows", async () => {
    t.sqlite.prepare("UPDATE trades SET sl_planned = NULL WHERE id = ?").run(ids.HEAT1);
    try {
      const d = await desk.loadLiveDesk({ pro: true });
      const props = findProps(await (riskPage.default as () => unknown)(), riskClient.RiskCockpitClient)!;
      const e = computeExposure(props.inputs!, props.capitals!.all);
      expect([d.heat!.basis, d.heat!.stoppedRows]).toEqual(["no-stops", 0]);
      const unstaged = new Set([ids.HEAT1, ids.HEAT2, ids.DIV]);
      expect(e.positions.filter((p) => unstaged.has(p.id)).map((p) => p.openRiskAmt)).toEqual([null, null, null]);
    } finally {
      t.sqlite.prepare("UPDATE trades SET sl_planned = 900 WHERE id = ?").run(ids.HEAT1);
    }
  });
});

/* ─────────────────────────── B5: nullable KPIs ─────────────────────────── */

describe("B5 nullable profitFactor / adherencePct reach their readers as '—'", () => {
  it("B5a a book with neither a winner nor a loser: computeKpis → null → kpi-detail and share-card print '—', never 0/NaN", () => {
    const k = computeKpis([
      tradeRow({ id: 1, isOpen: false, netPnl: 0, grossPnl: 0, buyValue: 1000, sellValue: 1000, sellDate: "2026-11-02", buyDate: "2026-11-01", chargesTotal: 0 }) as never,
    ]);
    expect(k.profitFactor).toBeNull();
    expect(computeKpis([]).profitFactor).toBeNull();
    const pf = profitFactorRows(k).find((r) => /profit factor/i.test(r.label));
    expect([pf?.value, pf?.tone]).toEqual(["—", "neutral"]);
    const card = buildShareCard({ profitFactor: k.profitFactor } as never, { metrics: ["profitFactor"], privacy: "full" as never });
    expect(card.map((c) => [c.display, c.tone])).toEqual([["—", "neutral"]]);
  });

  it("B5b a plan with nothing measurable: reviewSession → adherencePct null (never a free 100)", () => {
    const r = reviewSession(
      { sessionDate: "2026-12-08", plannedSymbols: [], plannedPlaybookIds: [], maxTrades: null, maxLoss: null, cutoffTime: null },
      [],
    );
    expect(r.adherencePct).toBeNull();
  });
});

void React;
