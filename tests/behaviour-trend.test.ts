// v4.9.0 W3 B9 — the per-detector quarterly behaviour trend on /arjuns-eye:
// descriptive figures per quarter, MIN_SAMPLE-gated, no streak mechanic.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { behaviourTrend, MIN_SAMPLE, type CockpitTrade } from "@/lib/analytics/cockpit";

let id = 1;
const day = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
function t(p: Partial<CockpitTrade>): CockpitTrade {
  return {
    id: id++, symbol: "T", segment: "eq_intraday", netPnl: 0, buyValue: 1e5, sellValue: 1e5,
    buyDate: null, sellDate: null, entryTime: null, exitTime: null, isOpen: false, rMultiple: null, ...p,
  };
}

/** One trade a day for `n` days from (y, m, 1), alternating win / loss. */
function quarterBook(y: number, m: number, n: number, loss: number, win: number) {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1, 1 + i)).toISOString().slice(0, 10);
    return t({ buyDate: d, sellDate: d, netPnl: i % 2 ? loss : win });
  });
}

describe("behaviourTrend", () => {
  it("buckets by the quarter of ENTRY and reads the tilt detector per quarter", () => {
    const rows = [...quarterBook(2026, 1, 40, -500, 300), ...quarterBook(2026, 4, 40, -200, 400)];
    const tr = behaviourTrend(rows);
    expect(tr.map((q) => q.quarter)).toEqual(["2026-Q1", "2026-Q2"]);
    // Alternating: after a win comes a loss and vice versa.
    expect(tr[0].afterWin).toEqual({ value: -500, n: 20 });
    expect(tr[0].afterLoss).toEqual({ value: 300, n: 19 });
    expect(tr[1].afterWin.value).toBe(-200);
    expect(tr[1].closed).toBe(40);
  });

  it("a figure under MIN_SAMPLE is null, never shown", () => {
    const tr = behaviourTrend(quarterBook(2026, 7, 20, -100, 100));
    expect(tr[0].afterWin.n).toBeLessThan(MIN_SAMPLE);
    expect(tr[0].afterWin.value).toBeNull();
    expect(tr[0].holdRatioDays.value).toBeNull();
  });

  it("an untimed same-day book is all unordered — refused, counted", () => {
    const rows = Array.from({ length: 30 }, (_, i) => t({ buyDate: day(2026, 10, 1 + (i % 10)), sellDate: day(2026, 10, 1 + (i % 10)), netPnl: i % 2 ? -1 : 1 }));
    const q = behaviourTrend(rows)[0];
    expect(q.unordered).toBe(30);
    expect(q.afterLoss.n + q.afterWin.n).toBe(0);
  });

  it("B9: no streak mechanic — the trend and its card name no streak, run or improvement count", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "lib/analytics/cockpit.ts"), "utf8");
    const fn = src.slice(src.indexOf("export function behaviourTrend"), src.indexOf("// ── Segment scorecard"));
    expect(fn).not.toMatch(/streak|consecutive|in a row|improved/i);
    const page = fs.readFileSync(path.join(process.cwd(), "app/(app)/arjuns-eye/page.tsx"), "utf8");
    const card = page.slice(page.indexOf("Quarterly trend (B9)"), page.indexOf("── Sizing ─"));
    expect(card.length).toBeGreaterThan(100);
    expect(card).not.toMatch(/streak|consecutive|in a row|improved|quarters? better/i);
  });
});
