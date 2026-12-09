// IND-16 — SEBI reality-check & discipline nudge (PURE, no DB/React).
//
// SEBI's studies on individual traders in the equity-derivatives (F&O) segment
// found the overwhelming majority lose money. This module positions the user's
// OWN realised F&O record against that backdrop — a behavioural guardrail, not
// advice. Facts are static, dated and attributed; treat as informational.

import { normalizeDate } from "@/lib/domain/trading-day";

export interface SebiFacts {
  period: string;
  lossMakingPct: number; // % of individual F&O traders with net losses
  avgNetLoss: number; // ₹ average net loss per loss-making trader
  sourceNote: string;
}

// v4.9.0 W0 LB-03 (owner A10; audit M11): SEBI's Aug 2026 study, FY26, read from
// the PDF (sebi.gov.in …/aug-2026/1787233506209.pdf, pdftotext lines 158-163).
// MATCHED definitions: both figures are about NET loss-makers — 87.7 % of
// individuals were net loss-making, and the average net loss AMONG LOSS-MAKERS
// was ₹1.47 lakh (the ₹1.17 lakh figure is per individual, all traders — a
// different population, so not used here). It was FY2024's 91.1 % / ₹1.2 L.
export const SEBI_FNO_FACTS: SebiFacts = {
  period: "FY2026",
  lossMakingPct: 87.7,
  avgNetLoss: 147000,
  sourceNote: "SEBI, \"Profitability of Individual Traders in the Equity Derivatives Segment (FY25–FY26)\", Aug 2026.",
};

const FNO_SEGMENTS = new Set([
  "stock_option",
  "index_option",
  "future",
  "commodity_future",
  "commodity_option",
]);

export function isFnoSegment(segment: string): boolean {
  return FNO_SEGMENTS.has(segment);
}

export interface FnoTradeInput {
  segment: string;
  netPnl: number;
  grossPnl: number;
  chargesTotal: number;
  isOpen: boolean;
}

export interface FnoReality {
  closed: number; // closed F&O trades counted
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  grossPnl: number;
  chargesTotal: number;
  chargeDragPct: number; // charges as % of |gross F&O P&L|
  avgPerTrade: number; // expectancy (net ÷ trades)
  avgWin: number;
  avgLoss: number; // negative
  profitFactor: number | null; // gross win ÷ |gross loss|
  biggestLoss: number; // most negative single net
  profitable: boolean; // netPnl > 0
  hasData: boolean;
  verdict: string;
  facts: SebiFacts;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function computeFnoReality(
  trades: FnoTradeInput[],
  facts: SebiFacts = SEBI_FNO_FACTS,
): FnoReality {
  const fno = trades.filter((t) => isFnoSegment(t.segment) && !t.isOpen);
  const empty: FnoReality = {
    closed: 0, wins: 0, losses: 0, winRatePct: 0, netPnl: 0, grossPnl: 0,
    chargesTotal: 0, chargeDragPct: 0, avgPerTrade: 0, avgWin: 0, avgLoss: 0,
    profitFactor: null, biggestLoss: 0, profitable: false, hasData: false,
    verdict: "No closed F&O trades yet — when you trade derivatives, this card benchmarks your edge against SEBI's findings.",
    facts,
  };
  if (fno.length === 0) return empty;

  const winners = fno.filter((t) => t.netPnl > 0);
  const losers = fno.filter((t) => t.netPnl < 0);
  const netPnl = fno.reduce((s, t) => s + t.netPnl, 0);
  const grossPnl = fno.reduce((s, t) => s + t.grossPnl, 0);
  const chargesTotal = fno.reduce((s, t) => s + t.chargesTotal, 0);
  const grossWin = winners.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = losers.reduce((s, t) => s + t.netPnl, 0); // negative
  const profitable = netPnl > 0;

  return {
    closed: fno.length,
    wins: winners.length,
    losses: losers.length,
    winRatePct: r2((winners.length / fno.length) * 100),
    netPnl: r2(netPnl),
    grossPnl: r2(grossPnl),
    chargesTotal: r2(chargesTotal),
    chargeDragPct: r2((chargesTotal / Math.max(Math.abs(grossPnl), 1)) * 100),
    avgPerTrade: r2(netPnl / fno.length),
    avgWin: winners.length ? r2(grossWin / winners.length) : 0,
    avgLoss: losers.length ? r2(grossLoss / losers.length) : 0,
    profitFactor: grossLoss < 0 ? r2(grossWin / Math.abs(grossLoss)) : grossWin > 0 ? null : 0,
    biggestLoss: r2(fno.reduce((m, t) => Math.min(m, t.netPnl), 0)),
    profitable,
    hasData: true,
    verdict: profitable
      ? // LB-03 (A10): both verdicts DESCRIBE the record beside the study — no instruction.
        `Your F&O book is net positive — the outcome SEBI found for the minority (~${r2(100 - facts.lossMakingPct)}%) of individual traders in ${facts.period}.`
      : `Your F&O book is net negative — the outcome SEBI found for ~${facts.lossMakingPct}% of individual traders in ${facts.period}.`,
    facts,
  };
}

// ── FE-06 regulator cohort mirror (v4.9.0 W2) ──────────────────────────────────
//
// BINARY PLACEMENT ONLY (owner A9/A10): which of SEBI's two groups — net
// loss-making, or not — one FY's F&O result after charges falls in. Never a
// percentile, never a rank inside the group: SEBI publishes the share, not a
// distribution, and a position inside it would be an invented denominator
// (invariant 6). "Net loss-making" is SEBI's own definition: net < 0 after
// costs; a break-even year is not a loss.
//
// SCOPE: SEBI counts a PERSON across every broker; the journal sees accounts.
// The mirror reads ONE account (the selection) and says so; All accounts over
// ONE tax person reads that person's books; All accounts over more than one
// person has no single figure — "—, pick an account".

/** "2025-26" — the label `currentFy` / the tax pages use, for an ISO day. Null on an unreadable day. */
export function fyOfIso(date: string | null, fyStartMonth = 4): string | null {
  // A 4.2.x-era DD-MM-YYYY day is a day too (the tax reader's `normalizeDate`).
  const iso = normalizeDate(date);
  const m = iso ? /^(\d{4})-(\d{2})-\d{2}/.exec(iso) : null;
  if (!m) return null;
  const y = Number(m[1]);
  const start = Number(m[2]) >= fyStartMonth ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** SEBI's "FY2026" as the tax pages' label "2025-26"; null when the period is not FYyyyy. */
export function studyFyLabel(facts: SebiFacts = SEBI_FNO_FACTS): string | null {
  const m = /^FY(\d{4})$/.exec(facts.period);
  if (!m) return null;
  const end = Number(m[1]);
  return `${end - 1}-${String(end % 100).padStart(2, "0")}`;
}

export interface CohortTrade extends FnoTradeInput {
  /** The ISO day the row is filed under for tax (`fyDateOf`), or null. */
  fyDate: string | null;
}

export interface CohortYear {
  fy: string;
  fnoNet: number;
  closedFno: number;
}

/** Closed F&O net after charges per FY. Undated closed rows are counted, never placed in a year. Pure. */
export function fnoNetByFy(trades: readonly CohortTrade[], fyStartMonth = 4): { years: CohortYear[]; undated: number } {
  const map = new Map<string, CohortYear>();
  let undated = 0;
  for (const t of trades) {
    if (t.isOpen || !isFnoSegment(t.segment)) continue;
    const fy = fyOfIso(t.fyDate, fyStartMonth);
    if (!fy) { undated++; continue; }
    const y = map.get(fy) ?? { fy, fnoNet: 0, closedFno: 0 };
    y.fnoNet = r2(y.fnoNet + t.netPnl);
    y.closedFno++;
    map.set(fy, y);
  }
  return { years: [...map.values()].sort((a, b) => (a.fy < b.fy ? 1 : a.fy > b.fy ? -1 : 0)), undated };
}

/** The study's own FY when the book has F&O rows in it, else the newest FY that has some. */
export function pickCohortYear(years: readonly CohortYear[], facts: SebiFacts = SEBI_FNO_FACTS): CohortYear | null {
  const study = studyFyLabel(facts);
  return years.find((y) => y.fy === study) ?? years[0] ?? null;
}

export type CohortScope =
  | { kind: "account" }
  | { kind: "person-all-accounts" }
  | { kind: "many-persons" };

export type CohortMirror =
  | { kind: "placed"; fy: string; fnoNet: number; closedFno: number; side: "loss-making" | "not-loss-making"; groupPct: number; line: string; scopeLine: string }
  | { kind: "pick-account"; line: string }
  | { kind: "no-fno"; line: string };

export const COHORT_COPY = {
  scopeAccount: "This account only; SEBI counts a person across all their brokers.",
  scopePerson: "Every account of this tax person; SEBI counts a person across all their brokers, some of which may not be here.",
  pickAccount: "—, pick an account: SEBI counts one person, and this view holds more than one.",
  noFno: "No closed F&O trade in any year yet, so there is nothing to place beside SEBI's study.",
} as const;

/** Binary placement of one FY's F&O net after charges beside SEBI's loss-making share. Pure. */
export function cohortMirror(year: CohortYear | null, scope: CohortScope, facts: SebiFacts = SEBI_FNO_FACTS): CohortMirror {
  if (scope.kind === "many-persons") return { kind: "pick-account", line: COHORT_COPY.pickAccount };
  if (!year || year.closedFno === 0) return { kind: "no-fno", line: COHORT_COPY.noFno };
  const loss = year.fnoNet < 0;
  const groupPct = loss ? facts.lossMakingPct : r2(100 - facts.lossMakingPct);
  const line = loss
    ? `FY ${year.fy}: a net loss after charges on F&O — the group SEBI found ${groupPct}% of individual F&O traders in, in ${facts.period}.`
    : `FY ${year.fy}: not a net loss after charges on F&O — the group SEBI found ${groupPct}% of individual F&O traders in, in ${facts.period}.`;
  return {
    kind: "placed",
    fy: year.fy,
    fnoNet: year.fnoNet,
    closedFno: year.closedFno,
    side: loss ? "loss-making" : "not-loss-making",
    groupPct,
    line,
    scopeLine: scope.kind === "account" ? COHORT_COPY.scopeAccount : COHORT_COPY.scopePerson,
  };
}
