export interface SessionPlanInput {
  sessionDate: string;
  plannedSymbols: string[];
  plannedPlaybookIds: number[];
  maxTrades: number | null;
  maxLoss: number | null;
  cutoffTime: string | null;
}

import { trustedTimes } from "./behaviour-events";

export interface SessionTradeInput {
  id: number;
  symbol: string;
  playbookId: number | null;
  entryDate: string | null;
  entryTime: string | null;
  netPnl: number;
  /**
   * v4.9.0 FX-PAIR: what the behaviour event model's time guard (`trustedTimes`)
   * reads — a short from a side-blind time writer without the times-by-side
   * note, or a same-day entry stamp after its exit, is UNTIMED here (neither
   * compliant nor a breach). Absent: the guard runs on what is given.
   */
  exitTime?: string | null;
  buyDate?: string | null;
  sellDate?: string | null;
  buyQty?: number;
  sellQty?: number;
  side?: string | null;
  importNotes?: string | null;
  broker?: string | null;
}

/** The entry stamp the cutoff check may read (FX-PAIR, design review D8). */
const entryTimeOf = (t: SessionTradeInput): string | null =>
  trustedTimes({ ...t, exitTime: t.exitTime ?? null, buyDate: t.buyDate ?? null, sellDate: t.sellDate ?? null }).entryTime;

export interface SessionReview {
  tradeCount: number;
  netPnl: number;
  offPlanSymbols: string[];
  offPlanPlaybooks: number;
  /** Entries on the session date that breached the cutoff — counted over TIMED trades only. */
  afterCutoff: number;
  /** Trades on the session date with no entry time: neither compliant nor a breach. */
  untimed: number;
  /**
   * Coverage sentence for the cutoff check, or null when every trade is
   * timed (or no cutoff was planned). Also pushed into `findings`, so any
   * consumer that lists findings renders it without further wiring.
   */
  coverage: string | null;
  maxTradesBreached: boolean;
  maxLossBreached: boolean;
  /** null when the plan states nothing measurable (v4.9.0 W0 LB-05) — never a free 100. */
  adherencePct: number | null;
  findings: string[];
}

/**
 * Compare a plan with the recorded day. PURE — the optional `aliasMap`
 * (alias → canonical ticker, both upper) is passed IN by the query layer so
 * this module stays DB-free. Both sides of the watchlist comparison resolve
 * through it: a position stored under a broker's full name must not be
 * convicted as "off-watchlist" when its canonical ticker was planned (that
 * exact false conviction shipped before the map existed).
 */
export function reviewSession(plan: SessionPlanInput, trades: SessionTradeInput[], aliasMap?: Map<string, string>): SessionReview {
  const canon = (s: string): string => {
    const up = s.trim().toUpperCase();
    return aliasMap?.get(up) ?? up;
  };
  const actual = trades.filter((t) => t.entryDate === plan.sessionDate);
  const allowedSymbols = new Set(plan.plannedSymbols.map(canon).filter(Boolean));
  const allowedPlaybooks = new Set(plan.plannedPlaybookIds);
  const offPlanSymbols = [...new Set(actual.filter((t) => allowedSymbols.size > 0 && !allowedSymbols.has(canon(t.symbol))).map((t) => t.symbol))];
  const offPlanPlaybooks = actual.filter((t) => allowedPlaybooks.size > 0 && (t.playbookId == null || !allowedPlaybooks.has(t.playbookId))).length;
  // A null entry time is NOT compliance: it is a trade the cutoff check
  // cannot see. Count it separately so the verdict states its own coverage.
  const untimed = actual.filter((t) => !entryTimeOf(t)).length;
  const afterCutoff = actual.filter((t) => {
    const at = entryTimeOf(t);
    return plan.cutoffTime && at && at > plan.cutoffTime;
  }).length;
  const coverage = plan.cutoffTime && untimed > 0
    ? `${untimed} of ${actual.length} trade${actual.length === 1 ? " has" : "s have"} no entry time — cutoff check covers ${actual.length - untimed}.`
    : null;
  const netPnl = Math.round(actual.reduce((s, t) => s + t.netPnl, 0) * 100) / 100;
  const maxTradesBreached = plan.maxTrades != null && actual.length > plan.maxTrades;
  const maxLossBreached = plan.maxLoss != null && netPnl < -Math.abs(plan.maxLoss);
  const checks = [offPlanSymbols.length === 0, offPlanPlaybooks === 0, afterCutoff === 0, !maxTradesBreached, !maxLossBreached];
  // v4.9.0 W0 LB-05 (L-3/U5): a plan with nothing measurable — no watchlist, no
  // playbook, no cutoff, no trade cap, no loss budget — is not 100 % adherence;
  // there is nothing to adhere to, so the score is null and the screen shows "—".
  const measurable =
    allowedSymbols.size > 0 || allowedPlaybooks.size > 0 || !!plan.cutoffTime || plan.maxTrades != null || plan.maxLoss != null;
  const adherencePct = measurable ? Math.round(checks.filter(Boolean).length / checks.length * 100) : null;
  const findings: string[] = [];
  if (offPlanSymbols.length) findings.push(`${offPlanSymbols.join(", ")} traded outside the watchlist.`);
  if (offPlanPlaybooks) findings.push(`${offPlanPlaybooks} trade${offPlanPlaybooks === 1 ? "" : "s"} used an unplanned or untagged playbook.`);
  if (afterCutoff) findings.push(`${afterCutoff} entr${afterCutoff === 1 ? "y was" : "ies were"} placed after the planned cutoff.`);
  if (coverage) findings.push(coverage);
  if (maxTradesBreached) findings.push(`Trade count exceeded the plan by ${actual.length - plan.maxTrades!}.`);
  if (maxLossBreached) findings.push(`Session net crossed the planned loss budget by ₹${Math.round(Math.abs(netPnl) - Math.abs(plan.maxLoss!)).toLocaleString("en-IN")}.`);
  if (!findings.length) findings.push(actual.length ? "The recorded session stayed inside every measurable part of the plan." : "No entries were recorded for this session.");
  return { tradeCount: actual.length, netPnl, offPlanSymbols, offPlanPlaybooks, afterCutoff, untimed, coverage, maxTradesBreached, maxLossBreached, adherencePct, findings };
}
