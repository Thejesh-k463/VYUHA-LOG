/**
 * TODAY'S RULEBOOK (v4.9.0 W3 FE-11) — PURE: no DB, no React.
 *
 * One strip, on /sessions and /live, that states the rules the trader set for
 * TODAY and where today stands against each — every line naming its SOURCE:
 *
 *   - "Today's session plan" (the `trading_sessions` row for today, via
 *     `reviewSession`): trade cap, loss budget, entry cutoff, watchlist,
 *     playbooks;
 *   - "Risk limits" (`risk_config`, the global daily rules via `resolveRules`):
 *     daily loss stop, max trades a day, max open positions.
 *
 * Honesty rules:
 *   - an EMPTY plan has no adherence figure (session-review: null, never a free
 *     100 %) — the strip says nothing measurable was planned;
 *   - an unset rule is not a line (no invented limit);
 *   - NO STREAKS (ruling B9): no "days kept", no count-up — today only.
 *   - descriptive status words (within / near / reached), never an instruction.
 */

import type { SessionReview } from "./session-review";

/** The share of a limit at which a line reads "near" — the pre-trade checker's WARN_RATIO (lib/risk/limits.ts). */
export const RULEBOOK_NEAR = 0.8;

export type RulebookStatus = "within" | "near" | "reached" | "set";

export interface RulebookLine {
  source: "plan" | "risk";
  key: string;
  label: string;
  /** The rule as set, in words ("₹5,000", "3 trades", "14:30"). */
  limit: string;
  /** Where today stands, in words; null when the rule has no measure today. */
  now: string | null;
  status: RulebookStatus;
}

export interface RulebookPlan {
  plannedSymbols: string[];
  plannedPlaybookIds: number[];
  maxTrades: number | null;
  maxLoss: number | null;
  cutoffTime: string | null;
}

export interface RulebookInput {
  today: string;
  /** Today's plan row, or null when none was written. */
  plan: RulebookPlan | null;
  /** `reviewSession(plan, …)` for today; null with no plan. */
  review: SessionReview | null;
  rules: { dailyLossStop: number | null; maxTradesDay: number | null; maxOpen: number | null };
  state: { tradesToday: number; realisedLossToday: number; openCount: number };
}

export interface RulebookToday {
  today: string;
  lines: RulebookLine[];
  /** A plan exists for today. */
  hasPlan: boolean;
  /** The plan states something measurable; adherence is null otherwise (never 100 %). */
  planMeasurable: boolean;
  adherencePct: number | null;
  /** Findings from the review, verbatim. */
  findings: string[];
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function countStatus(used: number, cap: number): RulebookStatus {
  if (used >= cap) return "reached";
  if (used >= cap * RULEBOOK_NEAR) return "near";
  return "within";
}

export function rulebookToday(input: RulebookInput): RulebookToday {
  const lines: RulebookLine[] = [];
  const { plan, review, rules, state } = input;

  if (plan && review) {
    if (plan.maxTrades != null) {
      lines.push({ source: "plan", key: "plan-max-trades", label: "Trades planned", limit: `${plan.maxTrades}`, now: `${review.tradeCount} entered`, status: countStatus(review.tradeCount, plan.maxTrades) });
    }
    if (plan.maxLoss != null) {
      const budget = Math.abs(plan.maxLoss);
      const lost = Math.max(0, -review.netPnl);
      lines.push({ source: "plan", key: "plan-max-loss", label: "Loss budget", limit: inr(budget), now: lost > 0 ? `${inr(lost)} down` : "not down today", status: budget > 0 ? countStatus(lost, budget) : "set" });
    }
    if (plan.cutoffTime) {
      lines.push({
        source: "plan", key: "plan-cutoff", label: "Entry cutoff", limit: plan.cutoffTime,
        now: review.afterCutoff > 0 ? `${review.afterCutoff} after it` : review.untimed > 0 ? `${review.untimed} entr${review.untimed === 1 ? "y has" : "ies have"} no time` : null,
        status: review.afterCutoff > 0 ? "reached" : "set",
      });
    }
    if (plan.plannedSymbols.length > 0) {
      const off = review.offPlanSymbols.length;
      lines.push({ source: "plan", key: "plan-watchlist", label: "Watchlist", limit: `${plan.plannedSymbols.length} symbol${plan.plannedSymbols.length === 1 ? "" : "s"}`, now: off ? `${off} traded outside it` : null, status: off ? "reached" : "set" });
    }
    if (plan.plannedPlaybookIds.length > 0) {
      const off = review.offPlanPlaybooks;
      lines.push({ source: "plan", key: "plan-playbooks", label: "Playbooks", limit: `${plan.plannedPlaybookIds.length} planned`, now: off ? `${off} trade${off === 1 ? "" : "s"} outside them` : null, status: off ? "reached" : "set" });
    }
  }

  if (rules.dailyLossStop != null && rules.dailyLossStop > 0) {
    const lost = Math.max(0, state.realisedLossToday);
    lines.push({ source: "risk", key: "risk-daily-loss", label: "Daily loss stop", limit: inr(rules.dailyLossStop), now: lost > 0 ? `${inr(lost)} realised loss` : "no realised loss", status: countStatus(lost, rules.dailyLossStop) });
  }
  if (rules.maxTradesDay != null && rules.maxTradesDay > 0) {
    lines.push({ source: "risk", key: "risk-max-trades", label: "Max trades a day", limit: `${rules.maxTradesDay}`, now: `${state.tradesToday} today`, status: countStatus(state.tradesToday, rules.maxTradesDay) });
  }
  if (rules.maxOpen != null && rules.maxOpen > 0) {
    lines.push({ source: "risk", key: "risk-max-open", label: "Max open positions", limit: `${rules.maxOpen}`, now: `${state.openCount} open`, status: countStatus(state.openCount, rules.maxOpen) });
  }

  return {
    today: input.today,
    lines,
    hasPlan: plan != null,
    planMeasurable: review?.adherencePct != null,
    adherencePct: review?.adherencePct ?? null,
    findings: review?.findings ?? [],
  };
}

/** The names the strip prints for each source. */
export const RULEBOOK_SOURCES = {
  plan: "Today's session plan",
  risk: "Risk limits",
} as const;
