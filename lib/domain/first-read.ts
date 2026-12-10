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
import type { ClinicCard } from "@/lib/analytics/edge-clinic-contract";
import type { EvidenceGrade } from "@/lib/analytics/edge-clinic";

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
  /** ₹ the 31-Jan-2018 grandfathering deducted from the CG heads (MB-F6). */
  grandfathered: number;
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
    // `?? 0` — a hand-built summary from before the field existed.
    grandfathered: fy.grandfatherUplift ?? 0,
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

// ── The ONE behaviour sentence (v4.9.0 W2 B-INSIGHT, UX-02 remainder) ─────────
//
// PRO (owner ruling B4: the split stays free, only this sentence is checked).
// It is the Edge Clinic's own graded reading, never a second engine: the first
// finding of the cached weekly note (`getClinicCard`, the Arjun's Eye card's
// source), printed with the Clinic's grade as its evidence chip. Rules:
//  * NEVER ADVICE — a finding whose verb is "imperative" is skipped (only an
//    `established` cell carries one), as is an `insufficient` one (headline "—");
//    the headline alone is printed, never the "Test: …" detail.
//  * Otherwise the whole-book teaser's "trades still needed" (the Clinic's own
//    `tradesStillNeeded`, linked — never recomputed here).
//  * No cached report → says so; nothing to say → null (no sentence at all).
// Scope: the Clinic reads the SELECTED account's whole book (all years), not
// the tax person's FY — the sentence carries that scope line. A card from
// another engine version (`engineChanged`) has no report and reads not-computed.

export type FirstReadBehaviour =
  | { kind: "finding"; label: string; grade: EvidenceGrade; headline: string; provenanceLine: string }
  | { kind: "needs-trades"; grade: EvidenceGrade; tradesStillNeeded: number; closedTrades: number }
  | { kind: "not-computed" };

/** Which VIEW the Clinic read: one selected account, or All accounts over ONE
 *  tax person (two persons never reach here — the First read is a picker then). */
export type BehaviourScope = "account" | "person-all-accounts";

/** The scope line — states the VIEW, never "this account" under All accounts. Pure. */
export function behaviourScopeLine(scope: BehaviourScope): string {
  return scope === "account"
    ? "From the Edge Clinic's last reading of this account's whole book, all years."
    : "From the Edge Clinic's last reading of every account of this tax person, all years.";
}

export const FIRST_READ_BEHAVIOUR_COPY = {
  notComputed: "No Edge Clinic reading yet — it is computed on the Edge Clinic page.",
  clinicLink: "Open the Edge Clinic",
} as const;

/** The "needs n more trades" sentence. Pure. */
export function needsTradesLine(n: number): string {
  return `The Edge Clinic needs ${n} more trade${n === 1 ? "" : "s"} before it can read a behaviour from this book.`;
}

/** The ONE behaviour sentence from the Clinic's cached card, or null. Pure. */
export function firstReadBehaviour(card: ClinicCard): FirstReadBehaviour | null {
  if (!card.hasReport) return { kind: "not-computed" };
  const f = card.finding;
  if (f && f.verb !== "imperative" && f.grade !== "insufficient" && f.headline !== "—") {
    return { kind: "finding", label: f.label, grade: f.grade, headline: f.headline, provenanceLine: f.provenanceLine };
  }
  const t = card.teaser;
  if (t && t.tradesStillNeeded != null && t.tradesStillNeeded > 0) {
    return { kind: "needs-trades", grade: t.grade, tradesStillNeeded: t.tradesStillNeeded, closedTrades: t.closedTrades };
  }
  return null;
}

/** The add-back sentence, or null when nothing moves the heads off the net. Pure.
 *  v4.9.0 fix wave (audit MB-F6) — the 31-Jan-2018 grandfathering uplift moves
 *  the heads too (it raises a pre-2018 lot's cost), so it is named beside the
 *  add-back, and the line shows when it alone is non-zero. */
export function addBackLine(read: Pick<FirstRead, "addedBack"> & Partial<Pick<FirstRead, "grandfathered">>, inr: (n: number) => string): string | null {
  const gf = read.grandfathered ?? 0;
  if (read.addedBack === 0 && gf === 0) return null;
  const gfPart = `deduct ${inr(gf)} of grandfathering (the 31-Jan-2018 fair market value raises a pre-2018 lot's cost)`;
  if (gf === 0) {
    return `The capital-gains heads add back ${inr(read.addedBack)} of STT, MTF interest and pledge charges — not deductible there — so the heads do not sum to the net.`;
  }
  if (read.addedBack === 0) return `The capital-gains heads ${gfPart}, so the heads do not sum to the net.`;
  return `The capital-gains heads add back ${inr(read.addedBack)} of STT, MTF interest and pledge charges — not deductible there — and ${gfPart}, so the heads do not sum to the net.`;
}
