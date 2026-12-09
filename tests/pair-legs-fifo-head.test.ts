import { describe, it, expect } from "vitest";
import { pairLegs, type Leg } from "@/lib/import/pair-legs";

/**
 * RECORDED RESIDUAL (v4.9.0 W0 D5 design review; owner ruling A4). An imported
 * sale that consumes two buy lots straddling the 12-month line is written as ONE
 * flat closed row dated at the OLDEST lot (`lib/import/pair-legs.ts`, the
 * `buyDate` reduce in `pairSymbolLegs`), so the whole sale takes the long-term
 * head. s.45(2A) FIFO gives each lot its own holding period: 100 long-term and
 * 100 short-term. Fixing it re-splits import rows and moves dedup hashes — its
 * own design, not W0. When it is fixed this `it.fails` turns red: flip it to `it`.
 */
const leg = (p: Pick<Leg, "side" | "date" | "qty" | "value">): Leg => ({ symbol: "ABC", charges: 0, ...p });

describe("pair-legs — a sale straddling 12 months is one row per lot (FIFO head)", () => {
  it.fails("splits the sale at the lot boundary so each lot keeps its own acquisition date", () => {
    const rows = pairLegs([
      leg({ side: "buy", date: "2024-12-01", qty: 100, value: 10000 }),
      leg({ side: "buy", date: "2025-11-01", qty: 100, value: 20000 }),
      leg({ side: "sell", date: "2026-01-15", qty: 200, value: 50000 }),
    ]).filter((r) => r.kind === "closed");
    expect(rows.map((r) => [r.buyDate, r.buyQty])).toEqual([["2024-12-01", 100], ["2025-11-01", 100]]);
  });
});
