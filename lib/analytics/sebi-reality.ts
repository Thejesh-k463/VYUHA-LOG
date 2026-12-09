// IND-16 — SEBI reality-check & discipline nudge (PURE, no DB/React).
//
// SEBI's studies on individual traders in the equity-derivatives (F&O) segment
// found the overwhelming majority lose money. This module positions the user's
// OWN realised F&O record against that backdrop — a behavioural guardrail, not
// advice. Facts are static, dated and attributed; treat as informational.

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
