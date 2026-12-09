import "server-only";
import { db } from "@/lib/db";
import { settings } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getFySummaries } from "./tax-itr";
import { needsPersonChoice, resolveTaxScope, taxScopeHeader } from "./tax-scope";
import { buildFirstRead, type FirstRead } from "@/lib/domain/first-read";

/**
 * v4.9.0 W1 B-FIRST (UX-04) — the dashboard's First read, read LIVE from the
 * same query /reports/tax prints (`getFySummaries`), so the two agree to the
 * paisa. Stores no figure. Scope: the TAX PERSON of the current selection
 * (`resolveTaxScope(null)`, the tax surfaces' one deliberate widening of
 * invariant 8); All accounts over two or more persons yields NO figure and a
 * picker link (invariant 6), exactly as the tax page does.
 */
export type FirstReadView =
  | { kind: "read"; read: FirstRead; scopeLine: string }
  | { kind: "choose-person"; scopeLine: string }
  | { kind: "none" };

export function getFirstRead(): FirstReadView {
  const scope = resolveTaxScope(null);
  if (needsPersonChoice(scope)) return { kind: "choose-person", scopeLine: taxScopeHeader(scope) };
  const read = buildFirstRead(getFySummaries(null));
  return read ? { kind: "read", read, scopeLine: taxScopeHeader(scope) } : { kind: "none" };
}

/** Whether the First read has been acknowledged on THIS install (migration 0083). */
export function firstReadSeen(): boolean {
  return db.select({ s: settings.firstReadSeenAt }).from(settings).get()?.s != null;
}

/** "Got it" — stamps once; a second call keeps the first time. Returns the stored stamp.
 *  The caller supplies the clock (the route handler), so this module reads none. */
export function markFirstReadSeen(now: Date): string | null {
  const row = db.select({ id: settings.id, s: settings.firstReadSeenAt }).from(settings).get();
  if (!row) return null;
  if (row.s != null) return row.s;
  db.update(settings).set({ firstReadSeenAt: now.toISOString() }).where(eq(settings.id, row.id)).run();
  return now.toISOString();
}
