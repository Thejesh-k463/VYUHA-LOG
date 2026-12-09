// FIRST READ (v4.9.0 W1 B-FIRST, UX-04) — PURE, no DB / React (invariant 2).
//
// The dashboard card a user sees once after their first trades land: their
// realised P&L by TAX HEAD for the newest financial year that has rows. It
// re-shapes the SAME `FySummary` rows /reports/tax prints (lib/queries/
// tax-itr.ts `getFySummaries`) and never recomputes a head, so the card equals
// the tax page to the paisa by construction.
//
// Two rules the card must state rather than hide:
//  * Gross = net realised + charges, both from the same FY row (FySummary has
//    no gross of its own).
//  * The capital-gains heads ADD BACK STT and MTF interest / pledge charges
//    (they are not deductible there, unlike in the business heads), so the
//    heads are NOT a partition of the net — the add-back is printed as its own
//    line, never silently netted (invariant 6: no invented reconciliation).

import type { FySummary } from "@/lib/analytics/tax";

export interface FirstReadHead {
  key: "stcg111A" | "stcgOther" | "ltcg112A" | "ltcg112" | "cgUndetermined" | "intradaySpeculative" | "fnoBusiness";
  label: string;
  amount: number;
}

export interface FirstRead {
  fy: string;
  trades: number;
  gross: number;
  charges: number;
  net: number;
  /** Non-zero heads only, in the tax page's column order. */
  heads: FirstReadHead[];
  /** ₹ added back into the CG heads (STT + MTF/pledge) — why the heads do not sum to `net`. */
  addedBack: number;
}

/** The tax page's column order and labels (app/reports/tax/page.tsx COLS). */
export const FIRST_READ_HEADS: readonly Omit<FirstReadHead, "amount">[] = [
  { key: "stcg111A", label: "STCG 111A" },
  { key: "stcgOther", label: "STCG slab/50AA" },
  { key: "ltcg112A", label: "LTCG 112A" },
  { key: "ltcg112", label: "LTCG 112" },
  { key: "cgUndetermined", label: "CG head undetermined" },
  { key: "intradaySpeculative", label: "Intraday speculative" },
  { key: "fnoBusiness", label: "F&O business" },
];

const r2 = (n: number) => Math.round(n * 100) / 100;

/** "2026-27" > "2025-26": FY labels sort lexically by their start year. */
function newestWithRows(rows: readonly FySummary[]): FySummary | null {
  let best: FySummary | null = null;
  for (const r of rows) if (r.trades > 0 && (best == null || r.fy > best.fy)) best = r;
  return best;
}

/** The First read for the newest FY with realised rows, or null when there are none. Pure. */
export function buildFirstRead(rows: readonly FySummary[]): FirstRead | null {
  const fy = newestWithRows(rows);
  if (!fy) return null;
  return {
    fy: fy.fy,
    trades: fy.trades,
    gross: r2(fy.totalRealised + fy.charges),
    charges: fy.charges,
    net: fy.totalRealised,
    heads: FIRST_READ_HEADS.map((h) => ({ ...h, amount: fy[h.key] })).filter((h) => h.amount !== 0),
    addedBack: r2(fy.sttAddedBack + fy.notDeductedMtf),
  };
}

/** Every string the First read card prints (descriptive, never prescriptive). */
export const FIRST_READ_COPY = {
  title: "First read",
  gotIt: "Got it",
  footer: "Read live from the same figures as the tax report; nothing here is stored.",
  taxLink: "Open the tax report",
  choosePerson: "This view holds more than one tax person, so no single figure is shown.",
} as const;

/** The add-back sentence, or null when nothing was added back. Pure. */
export function addBackLine(read: Pick<FirstRead, "addedBack">, inr: (n: number) => string): string | null {
  if (read.addedBack === 0) return null;
  return `The capital-gains heads add back ${inr(read.addedBack)} of STT, MTF interest and pledge charges — not deductible there — so the heads do not sum to the net.`;
}
