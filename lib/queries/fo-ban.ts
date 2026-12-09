import "server-only";
import { cache } from "react";
import { count, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { foBanDays, foBanHistory, settings as settingsTable } from "@/lib/db/schema";
import { isTradingDay, previousTradingDay } from "@/lib/domain/market-calendar";
import { todayIstIso } from "@/lib/domain/trading-day";
import type { FoBanDayStatus } from "@/lib/domain/fo-ban-day";

/**
 * v4.9.0 W2 FE-03 — the ban-list state of the CURRENT session (today when it is
 * a session, else the previous one), read from `fo_ban_days`: no row = UNKNOWN.
 * MARKET DATA, no account_id (nothing to scope).
 *
 * Returns null — print nothing — while the user has never used the feature
 * (the switch is off AND no day was ever recorded, by the job or an upload):
 * "unknown" on every page for someone who never asked would be noise.
 * `day` is injectable for tests.
 */
export const getFoBanDayStatus = cache((day?: string): FoBanDayStatus | null => {
  const s = db.select({ on: settingsTable.foBanEnabled }).from(settingsTable).get();
  const any = db.select({ n: count() }).from(foBanDays).get()?.n ?? 0;
  if (!s?.on && any === 0) return null;
  const today = day ?? todayIstIso();
  const session = isTradingDay(today) ? today : previousTradingDay(today);
  const row = db.select({ status: foBanDays.status }).from(foBanDays).where(eq(foBanDays.tradeDate, session)).get();
  if (!row) return { day: session, status: "unknown" };
  if (row.status === "nil") return { day: session, status: "nil" };
  const n = db.select({ n: count() }).from(foBanHistory).where(eq(foBanHistory.tradeDate, session)).get()?.n ?? 0;
  return { day: session, status: "listed", count: n };
});
