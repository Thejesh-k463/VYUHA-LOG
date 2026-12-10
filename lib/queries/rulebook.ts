import "server-only";
import { and, eq, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { trades, tradingSessions } from "@/lib/db/schema";
import { reviewSession } from "@/lib/analytics/session-review";
import { rulebookToday, type RulebookToday } from "@/lib/analytics/rulebook-today";
import { entryDateOf } from "@/lib/domain/side";
import { todayIstIso } from "@/lib/domain/trading-day";
import { getSelectedAccountId } from "./accounts";
import { getAliasMap } from "./aliases";
import { getPortfolioState, resolveRules } from "./limits";

/**
 * Today's rulebook for the SELECTED account (v4.9.0 W3 FE-11; pure maths in
 * lib/analytics/rulebook-today.ts). Invariant 8: every read is scoped through
 * `getSelectedAccountId()`. The All-accounts view (0) gets NO strip — a plan is
 * one account's, and a pooled "today" across books would be a figure nobody set
 * (invariant 9: 0 is a view, not a place). The screen asks for an account.
 *
 * Sources: today's `trading_sessions` row (reviewed through `reviewSession`,
 * exactly as /sessions scores it) and the GLOBAL daily rules from `risk_config`
 * (`resolveRules("", "")`) against `getPortfolioState("", "")` — the figures
 * the pre-trade checker reads.
 */
export type RulebookResult = { kind: "all-view" } | { kind: "account"; rulebook: RulebookToday };

export function getRulebookToday(today: string = todayIstIso()): RulebookResult {
  const accountId = getSelectedAccountId();
  if (!(accountId > 0)) return { kind: "all-view" };

  const plan = db.select().from(tradingSessions)
    .where(and(eq(tradingSessions.accountId, accountId), eq(tradingSessions.sessionDate, today)))
    .get() ?? null;

  let review = null;
  if (plan) {
    const rows = db.select({
      id: trades.id, symbol: trades.symbol, playbookId: trades.playbookId, buyDate: trades.buyDate, sellDate: trades.sellDate,
      buyQty: trades.buyQty, sellQty: trades.sellQty, side: trades.side, importNotes: trades.importNotes,
      entryTime: trades.entryTime, exitTime: trades.exitTime, broker: trades.broker, netPnl: trades.netPnl,
    }).from(trades)
      .where(and(eq(trades.accountId, accountId), or(eq(trades.buyDate, today), eq(trades.sellDate, today))))
      .all();
    review = reviewSession(
      plan,
      rows.map((t) => ({ id: t.id, symbol: t.symbol, playbookId: t.playbookId, entryDate: entryDateOf(t), entryTime: t.entryTime, netPnl: t.netPnl,
        // v4.9.0 FX-PAIR: the guard's inputs, so a refused stamp reads untimed, never a cutoff breach.
        exitTime: t.exitTime, buyDate: t.buyDate, sellDate: t.sellDate, buyQty: t.buyQty, sellQty: t.sellQty, side: t.side, importNotes: t.importNotes, broker: t.broker })),
      getAliasMap(),
    );
  }

  const rules = resolveRules("", "");
  const state = getPortfolioState("", "", today);
  return {
    kind: "account",
    rulebook: rulebookToday({
      today,
      plan,
      review,
      rules: { dailyLossStop: rules.dailyLossStop, maxTradesDay: rules.maxTradesDay, maxOpen: rules.maxOpen },
      state: { tradesToday: state.tradesToday, realisedLossToday: state.realisedLossToday, openCount: state.openCount },
    }),
  };
}
