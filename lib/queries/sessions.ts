import "server-only";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { tradingSessions } from "@/lib/db/schema";
import { reviewSession } from "@/lib/analytics/session-review";
import { getAliasMap } from "./aliases";
import { getTrades } from "./trades";
import { getSelectedAccountId } from "./accounts";
import { entryDateOf } from "@/lib/domain/side";

export function getSessionsWithReview() {
  // FX-PAIR: the side / stamp / broker fields the cutoff check's time guard reads.
  const allTrades = getTrades().map((t) => ({
    id: t.id, symbol: t.symbol, playbookId: t.playbookId, entryDate: entryDateOf(t), entryTime: t.entryTime, netPnl: t.netPnl,
    exitTime: t.exitTime, buyDate: t.buyDate, sellDate: t.sellDate, buyQty: t.buyQty, sellQty: t.sellQty, side: t.side, importNotes: t.importNotes, broker: t.broker,
  }));
  const accountId = getSelectedAccountId();
  const q = db.select().from(tradingSessions);
  // Alias map on BOTH review paths — without it an aliased symbol scores as
  // "traded outside the watchlist" (the bug the v3.5.0 canonicalisation fixed;
  // lib/queries/session-plan.ts passes the same map).
  const aliasMap = getAliasMap();
  return (accountId > 0 ? q.where(eq(tradingSessions.accountId, accountId)) : q).orderBy(desc(tradingSessions.sessionDate)).all().map((s) => ({ ...s, review: reviewSession(s, allTrades, aliasMap) }));
}
