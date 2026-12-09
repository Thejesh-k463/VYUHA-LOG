import { describe, expect, it } from "vitest";
import { rankReviewQueue, whyLine } from "@/lib/analytics/review-order";

/** v4.9.0 W2 FE-08 — information-ordered review queue: rank all, then window; total order; chip = score term. */

describe("rankReviewQueue", () => {
  it("ranks ALL rows before windowing: an old large loser beats this week's small scalps", () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, i) => ({ id: 100 + i, netPnl: i % 2 ? 200 : -180, sellDate: "2026-12-08" })),
      { id: 7, netPnl: -40000, sellDate: "2026-11-02" },
    ];
    const top = rankReviewQueue(rows, 5);
    expect(top[0].id).toBe(7);
    expect(top[0].why).toBe("200× the queue's typical loss size"); // median |net| of 31 rows = 200
    expect(top).toHaveLength(5);
  });

  it("a tie on score breaks on sellDate desc, then id ASC — never on load order", () => {
    const rows = [
      { id: 9, netPnl: 500, sellDate: "2026-12-01" },
      { id: 3, netPnl: -500, sellDate: "2026-12-01" },
      { id: 5, netPnl: 500, sellDate: "2026-12-02" },
      { id: 1, netPnl: 500, sellDate: null },
    ];
    const ids = rankReviewQueue(rows).map((r) => r.id);
    expect(ids).toEqual([5, 3, 9, 1]);
    expect(rankReviewQueue([...rows].reverse()).map((r) => r.id)).toEqual(ids);
  });

  it("median 0: no size to compare — scores 0, newest close first, chip says so", () => {
    const rows = [
      { id: 1, netPnl: 0, sellDate: "2026-12-01" },
      { id: 2, netPnl: 0, sellDate: "2026-12-03" },
      { id: 3, netPnl: 900, sellDate: "2026-12-02" },
    ];
    const r = rankReviewQueue(rows);
    expect(r.map((x) => x.id)).toEqual([2, 3, 1]);
    expect(r[0]).toEqual({ id: 2, score: 0, why: "newest close" });
  });

  it("the chip is the score term in words", () => {
    expect(whyLine(2.345, -10)).toBe("2.3× the queue's typical loss size");
    expect(whyLine(12.6, 10)).toBe("13× the queue's typical win size");
  });
});
