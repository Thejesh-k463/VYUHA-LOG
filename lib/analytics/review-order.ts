/**
 * REVIEW QUEUE ORDER (v4.9.0 W2 FE-08) — PURE, no DB / React (invariant 2).
 *
 * The Review Desk used to list unreviewed closed trades newest close first,
 * windowed BEFORE any ranking — so a ₹40,000 loser from last month sat below
 * thirty ₹200 scalps from this week and never reached the window. The queue now
 * puts the trades that say the most first: the ones whose result is furthest
 * from this queue's TYPICAL result size.
 *
 *   score = |net P&L| ÷ median |net P&L| over every unreviewed closed row in scope
 *
 * Rules (W2-B review): rank ALL rows in scope, THEN window; a TOTAL order —
 * score desc, sellDate desc (undated last), id asc — so two loads never
 * disagree; NO "today" input (the order is a function of the rows alone); the
 * "why it's here" chip is printed from the SAME score term, never a second
 * judgement. A median of 0 (half the queue at break-even) gives no size to
 * compare with: every score is 0 and the order falls back to newest close.
 */

export interface ReviewOrderRow {
  id: number;
  netPnl: number;
  sellDate: string | null;
}

export interface RankedReviewRow {
  id: number;
  /** |net| ÷ the queue's median |net|; 0 when the median is 0. */
  score: number;
  /** The chip — the score in words. */
  why: string;
}

function medianAbs(rows: readonly ReviewOrderRow[]): number {
  const xs = rows.map((r) => Math.abs(r.netPnl)).sort((a, b) => a - b);
  if (xs.length === 0) return 0;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

/** The chip for one score. Pure. */
export function whyLine(score: number, netPnl: number): string {
  if (score === 0) return "newest close";
  const side = netPnl < 0 ? "loss" : netPnl > 0 ? "win" : "result";
  return `${score >= 10 ? Math.round(score) : score.toFixed(1)}× the queue's typical ${side} size`;
}

/** Every row ranked (total order), then the first `limit`. Pure. */
export function rankReviewQueue(rows: readonly ReviewOrderRow[], limit = Infinity): RankedReviewRow[] {
  const med = medianAbs(rows);
  const scored = rows.map((r) => ({ r, score: med > 0 ? Math.abs(r.netPnl) / med : 0 }));
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const da = a.r.sellDate ?? "";
    const dbb = b.r.sellDate ?? "";
    if (da !== dbb) return da < dbb ? 1 : -1; // newest close first; undated ("") last
    return a.r.id - b.r.id;
  });
  return scored.slice(0, limit).map(({ r, score }) => ({ id: r.id, score, why: whyLine(score, r.netPnl) }));
}
