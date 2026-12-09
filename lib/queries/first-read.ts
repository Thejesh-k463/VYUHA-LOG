import "server-only";
import { db } from "@/lib/db";
import { settings } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getFySummaries } from "./tax-itr";
import { needsPersonChoice, resolveTaxScope, taxScopeHeader } from "./tax-scope";
import { buildFirstRead, firstReadBehaviour, type BehaviourScope, type FirstRead, type FirstReadBehaviour } from "@/lib/domain/first-read";
import { getSelectedAccountId } from "./accounts";
import { getEntitlement } from "./license";
import { getClinicCard } from "./edge-clinic";

/**
 * v4.9.0 W1 B-FIRST (UX-04) — the dashboard's First read, read LIVE from the
 * same query /reports/tax prints (`getFySummaries`), so the two agree to the
 * paisa. Stores no figure. Scope: the TAX PERSON of the current selection
 * (`resolveTaxScope(null)`, the tax surfaces' one deliberate widening of
 * invariant 8); All accounts over two or more persons yields NO figure and a
 * picker link (invariant 6), exactly as the tax page does.
 */
export type FirstReadView =
  /** `behaviour` (v4.9.0 W2 UX-02): the ONE Clinic sentence, PRO — null on the
   *  free wire (owner ruling B4) and when the Clinic has nothing to say. */
  | { kind: "read"; read: FirstRead; scopeLine: string; behaviour: FirstReadBehaviour | null; behaviourScope: BehaviourScope }
  | { kind: "choose-person"; scopeLine: string }
  | { kind: "none" };

/** `pro` defaults to the entitlement; a test passes it to read both sides of the wire. */
export function getFirstRead(pro: boolean = getEntitlement().pro): FirstReadView {
  const scope = resolveTaxScope(null);
  if (needsPersonChoice(scope)) return { kind: "choose-person", scopeLine: taxScopeHeader(scope) };
  const read = buildFirstRead(getFySummaries(null));
  if (!read) return { kind: "none" };
  // The Clinic card is read from its cache (no compute on the page render), in
  // the SELECTED view's scope (invariant 8) — the sentence states that VIEW:
  // one account, or All accounts over this ONE tax person (two persons stopped above).
  const behaviour = pro ? firstReadBehaviour(getClinicCard()) : null;
  const behaviourScope: BehaviourScope = getSelectedAccountId() > 0 ? "account" : "person-all-accounts";
  return { kind: "read", read, scopeLine: taxScopeHeader(scope), behaviour, behaviourScope };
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
