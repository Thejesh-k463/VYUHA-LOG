import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { runwayLotsOf } from "@/lib/analytics/harvest";
import { ltcgRunway } from "@/lib/analytics/tax-levers";

/**
 * v4.9.0 W2 B-TAX (W0 B-TAX-BOX2 "not done") — the harvest LTCG runway dates a
 * staged ladder's open FIFO tranche from its OWN entry leg, not the parent's
 * first buy. Pure; no database.
 */

// A ladder entered 2025-01-10 (leg 1, sold) whose still-open tranche is leg 2,
// bought 2025-12-10. On 2026-01-20 the parent is > 12 months old; the open
// tranche is 41 days old and is NOT long-term.
const parent = { id: 7, symbol: "X", segment: "eq_delivery", buyDate: "2025-01-10", buyQty: 200, sellQty: 100, avgBuyPrice: 150, isOpen: true };
const tranches = new Map([[7, [{ legId: 2, tradeDate: "2025-12-10", price: 200, openQty: 100 }]]]);

describe("ltcg runway — one lot per open FIFO tranche, dated from its own leg", () => {
  it("the open tranche is short-term on 2026-01-20 (its leg was bought 2025-12-10)", () => {
    // v4.9.0 fix wave (MB-F1) — FLIPPED. This pinned −5,000: the page fell back
    // to the ladder's AVERAGE price (150) as the mark of an unmarked tranche
    // bought at 200, a loss nobody has. No mark → no figure ("—").
    const lots = runwayLotsOf([parent], tranches, () => null);
    expect(lots).toEqual([{ id: -2, symbol: "X", segment: "eq_delivery", buyDate: "2025-12-10", unrealised: null }]);
    expect(runwayLotsOf([parent], tranches, () => 210)[0].unrealised, "a real mark still prices the tranche").toBe(1000);
    const [row] = ltcgRunway(lots, "2026-01-20").rows;
    expect(row.alreadyLongTerm).toBe(false);
    expect(row.daysToLongTerm).toBeGreaterThan(300);
  });

  it("a trade with no open tranche keeps its own buy date and parent quantity", () => {
    const lots = runwayLotsOf([{ ...parent, id: 8, sellQty: 0 }], tranches, () => 150);
    expect(lots).toEqual([{ id: 8, symbol: "X", segment: "eq_delivery", buyDate: "2025-01-10", unrealised: 0 }]);
  });

  it("/reports/harvest feeds the runway through runwayLotsOf with the FIFO book's tranches", () => {
    const src = readFileSync(path.join(process.cwd(), "app/(app)/reports/harvest/page.tsx"), "utf8");
    expect(src).toMatch(/ltcgRunway\(\s*runwayLotsOf\(\s*trades\.filter\(\(t\) => t\.isOpen\),\s*openTranches,/);
  });

  it("MB-F1: neither page falls back to the average cost as a mark, and the runway states '—' for none", () => {
    for (const f of ["app/(app)/reports/harvest/page.tsx", "app/(app)/reports/advance-tax/page.tsx"]) {
      const code = readFileSync(path.join(process.cwd(), f), "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
      expect(code, f).not.toMatch(/closingPrice \?\? t\.avgBuyPrice/);
      expect(code, f).toMatch(/mtm\.get\(t\.symbol\.toUpperCase\(\)\) \?\? t\.closingPrice \?\? null/);
    }
    const unmarked = { ...parent, id: 9, sellQty: 0 };
    const rows = ltcgRunway(runwayLotsOf([unmarked], tranches, () => null), "2026-01-20").rows;
    expect(rows.map((r) => r.unrealised)).toEqual([null]);
  });
});
