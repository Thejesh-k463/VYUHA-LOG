/**
 * v5.0 W3a (D-CONTROL) — the web entitlement, PURE (invariant 2: no DB, no fs, no React, no env).
 * Inputs: the cached store document + when it was last fetched, the invite's beta grant, the control-plane
 * trial stamp, the clock. Output: the same `Entitlement` shape the desktop evaluator returns.
 *
 * Rules (R2 §2.3 as revised by R2-REVIEW revision 2), in precedence order — each a unit case in
 * tests/entitlement-web.test.ts:
 *   1. a `vyuha-web` / `complete` product `active`, unexpired (IST day), from a FRESH document → licensed.
 *   2. a web-capable product `revoked` (a refund: "A store refund turns web Pro off.") → expired-key, pro
 *      false — NEVER the trial or the beta grant, and it holds even when the document has gone stale
 *      (a revoked doc seen last keeps rule 2; no beta back after 7 stale days).
 *   3. beta: the invite's `beta_pro_until` ≥ today (IST) → trial-shaped Pro. An app-held grant, so a stale
 *      document does not cancel it.
 *   4. trial: the CONTROL-PLANE stamp only (owner E6: the 7-day trial starts at the first import; manual
 *      entry counts). The document's `trial` field is ignored. NULL stamp = pending trial (desktop semantics).
 *   5. grace: no successful fetch for > 7 days → the document's PRODUCTS are disbelieved (unlicensed, with
 *      the reason) — rules 2 and 3 still apply as above.
 * Invariant 7: `pro:false` closes only PRO_FEATURES analytics; the journal never reads this.
 */
import { RENEWAL_NOTICE_DAYS, TRIAL_DAYS, trialDaysLeft, type Entitlement } from "@/lib/license";
import { todayIstIso } from "@/lib/domain/trading-day";
import type { StoreEntitlementDoc } from "./port";

/** Owner-ruled session decision (DECISIONS :11113): 7-day offline entitlement grace. */
export const ENTITLEMENT_GRACE_DAYS = 7;
const DAY_MS = 86_400_000;
const WEB_PRODUCTS: ReadonlySet<string> = new Set(["vyuha-web", "complete"]);

export const REFUND_REASON = "Your purchase was refunded, so Pro is off. Your journal stays open.";
export const STALE_REASON = "We could not confirm your plan with vyuhalens.com for 7 days. Your journal stays open.";

export interface WebEntitlementInputs {
  doc: StoreEntitlementDoc | null;
  fetchedAt: string | null;
  betaProUntil: string | null;
  proTrialStartedAt: string | null;
  now: Date;
  graceDays?: number;
}

/** Whole calendar days from IST `today` to `day`, inclusive of `day` (the final day counts). */
function daysThrough(day: string, today: string): number {
  return Math.round((Date.parse(`${day.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS) + 1;
}

export function evaluateWebEntitlement(i: WebEntitlementInputs): Entitlement {
  const graceDays = i.graceDays ?? ENTITLEMENT_GRACE_DAYS;
  const today = todayIstIso(i.now);
  const fetchedMs = i.fetchedAt ? Date.parse(i.fetchedAt) : NaN;
  const fresh = !Number.isNaN(fetchedMs) && i.now.getTime() - fetchedMs <= graceDays * DAY_MS;
  const web = (i.doc?.products ?? []).filter((p) => WEB_PRODUCTS.has(p.product));

  // Rule 1 — a fresh, active, unexpired web product.
  if (fresh) {
    const live = web.filter((p) => p.state === "active" && (p.expiresAt == null || p.expiresAt.slice(0, 10) >= today));
    if (live.length > 0) {
      const ends = live.map((p) => p.expiresAt).filter((e): e is string => e != null);
      const lifetime = ends.length < live.length;
      const base: Entitlement = { state: "licensed", pro: true, payload: null, trialDaysLeft: 0 };
      if (!lifetime) {
        const last = ends.map((e) => e.slice(0, 10)).sort().at(-1)!;
        const left = daysThrough(last, today);
        if (left > 0 && left <= RENEWAL_NOTICE_DAYS) base.expiryWarning = { daysLeft: left, expires: last };
      }
      return base;
    }
  }

  // Rule 2 — a refund. Never falls back to the beta grant or the trial, stale or not.
  if (web.some((p) => p.state === "revoked")) {
    return { state: "expired-key", pro: false, payload: null, trialDaysLeft: 0, reason: REFUND_REASON };
  }

  // Rule 3 — the invite's free-Pro end date (an app-held grant).
  if (i.betaProUntil && i.betaProUntil.slice(0, 10) >= today) {
    return { state: "trial", pro: true, payload: null, trialDaysLeft: daysThrough(i.betaProUntil, today) };
  }

  // Rule 4 — the control-plane trial stamp ONLY.
  if (i.proTrialStartedAt == null) {
    return { state: "trial", pro: true, payload: null, trialDaysLeft: TRIAL_DAYS, trialPending: true };
  }
  const days = trialDaysLeft(i.proTrialStartedAt, i.now);
  if (days > 0) return { state: "trial", pro: true, payload: null, trialDaysLeft: days };

  // Rule 5 — nothing believable left.
  const stale = i.fetchedAt != null && !fresh;
  return { state: "unlicensed", pro: false, payload: null, trialDaysLeft: 0, ...(stale ? { reason: STALE_REASON } : {}) };
}

/** Parse a stored document; anything that is not a v1 document reads as none. */
export function parseStoreDoc(json: string | null): StoreEntitlementDoc | null {
  if (!json) return null;
  try {
    const d = JSON.parse(json) as StoreEntitlementDoc;
    return d && d.v === 1 && Array.isArray(d.products) ? d : null;
  } catch {
    return null;
  }
}
