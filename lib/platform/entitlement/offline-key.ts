/**
 * v5.0 W3a (D-CONTROL) — the DESKTOP entitlement source: the body of `getEntitlement` before v5.0, moved
 * verbatim (R2 §2.3). Byte-identical behaviour, still ONE statement per read
 * (tests/load/b2-entitlement-cost.load.ts). `lib/queries/license.ts` keeps the exported `cache(() => …)`.
 */
import { db } from "@/lib/db";
import { settings, trades, ipos } from "@/lib/db/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getMachineId } from "@/lib/machine-id.server";
import { readSecret, sweepPlaintextSecrets } from "@/lib/vault";
import { loadRevocationList } from "@/lib/revocation";
import { revocationStateFor } from "@/lib/revocation-format";
import {
  effectiveToday,
  trialDaysLeft,
  licenseKeyId,
  renewalDaysLeft,
  evaluateEntitlement,
  REVOKED_KEY_IDS,
  LICENSE_PUBLIC_KEY_PEM,
  LICENSE_ENFORCEMENT,
  type Entitlement,
} from "@/lib/license";
import type { EntitlementAnswer, EntitlementSource } from "./port";

/** How far the clock high-water mark may lag `now` before it is rewritten. */
const MARK_WRITE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * v4.9.0 W1 (UX-03, owner E6): START the Pro trial — once, ever (the desktop half of
 * `startTrialIfUnset`, lib/queries/license.ts). The write is GUARDED in SQL
 * (`WHERE trial_started_at IS NULL`), so a second import, a racing pair of
 * commits or a backstop after the seam all keep the FIRST value — "never
 * twice". Returns the stored stamp (the existing one when already set).
 */
export function startDesktopTrialIfUnset(now: Date = new Date()): string | null {
  const row = db.select({ id: settings.id }).from(settings).get();
  if (!row) return null;
  // No early return on a read: the SQL guard alone decides, so it is the one
  // thing that keeps the first stamp (tests/trial-start-db.test.ts racing pair).
  db.update(settings)
    .set({ trialStartedAt: now.toISOString() })
    .where(and(eq(settings.id, row.id), isNull(settings.trialStartedAt)))
    .run();
  return db.select({ t: settings.trialStartedAt }).from(settings).where(eq(settings.id, row.id)).get()?.t ?? null;
}

/**
 * Whether ANY trade or IPO row exists, in ANY account — the trial backstop's
 * question. A DELIBERATE install-wide read (not invariant 8's account scope):
 * the trial belongs to the INSTALL, not to the selected book, so a first trade
 * in account #2 starts it exactly as one in account #1 does. Existence only —
 * it returns no row and no figure.
 */
const anyBookRowExists = sql<number>`(exists(select 1 from ${trades}) or exists(select 1 from ${ipos}))`;

/**
 * Monetization v2 — the app's one entitlement answer (licensed / trial /
 * expired-key / unlicensed). Since v4.9.0 W1 a READ NEVER STARTS THE TRIAL on
 * its own (it used to stamp on the first read of a fresh install): a NULL
 * stamp evaluates as a PENDING trial (full Pro, `trialPending`). The one
 * exception is the BACKSTOP below — a NULL stamp on a book that already holds
 * trades (a backup restored onto a fresh machine, a Trash restore, a seed:
 * paths that create rows without the after-commit seam) is stamped now, so a
 * populated journal can never sit on a pending trial forever.
 */
function currentOfflineKey(): EntitlementAnswer {
  // First entitlement read of the process upgrades any pre-vault plaintext
  // secret to ciphertext (v2.99.80). Idempotent and best-effort.
  sweepPlaintextSecrets();
  const row = db
    // ONE statement per read (tests/load/b2-entitlement-cost.load.ts): the backstop's existence question rides on it.
    .select({ id: settings.id, licenseKey: settings.licenseKey, trialStartedAt: settings.trialStartedAt, clockHighWaterMark: settings.clockHighWaterMark, hasBook: anyBookRowExists })
    .from(settings)
    .get();

  let trialStartedAt = row?.trialStartedAt ?? null;
  if (row && trialStartedAt == null && Number(row.hasBook) === 1) {
    trialStartedAt = startDesktopTrialIfUnset();
  }

  // Advance the clock high-water mark. Only ever forwards: a system clock behind
  // the mark is disbelieved for entitlement purposes rather than written down,
  // so a rollback cannot lower the ratchet and then renew anything.
  //
  // Written at DAY granularity. The guard used to be `now > mark`, which is
  // true one millisecond after the previous write — so every Pro render was a
  // SQLite UPDATE, the app's most frequent writer (tests/load/
  // b2-entitlement-cost.load.ts: 200 reads → 200 UPDATEs). The ratchet exists
  // to catch a clock wound back by days (CLOCK_TOLERANCE_DAYS), so a mark up
  // to a day stale defends exactly as well; a null or unparseable mark is
  // still stamped at once.
  const now = new Date();
  const mark = row?.clockHighWaterMark ?? null;
  const markMs = mark == null ? NaN : new Date(mark).getTime();
  if (row && (Number.isNaN(markMs) || now.getTime() - markMs >= MARK_WRITE_INTERVAL_MS)) {
    db.update(settings).set({ clockHighWaterMark: now.toISOString() }).where(eq(settings.id, row.id)).run();
  }

  // Decrypt-at-read (v2.99.80). An unreadable vault means the key is not
  // usable HERE — the entitlement honestly evaluates keyless, and the reason
  // tells the user what to do instead of leaving a silent downgrade.
  const keyRead = readSecret(row?.licenseKey);
  const usableKey = keyRead.ok ? keyRead.value || null : null;

  const base = evaluateEntitlement(
    usableKey,
    trialStartedAt,
    now,
    LICENSE_PUBLIC_KEY_PEM,
    REVOKED_KEY_IDS,
    getMachineId(),
    mark,
  );

  // ── Signed revocation list (v2.99.91) ────────────────────────────────────
  //
  // Applied HERE rather than inside the pure evaluator because it needs the
  // cached file, and lib/license.ts must stay DB-free and fs-free (invariant
  // 2). It runs against the CLOCK-RATCHETED date, so winding the clock back
  // buys no extra grace — the same defence the trial and expiry already have.
  //
  // Grace is deliberately generous in shape: while it lasts, `pro` is
  // untouched and the user only sees a warning. Nothing is taken away until
  // the effective date, which is what makes a mistaken revocation survivable.
  // Renewal countdown for an annual key (v2.99.94). Computed against the same
  // clock-ratcheted date as everything else, and only while the licence is
  // actually valid — an expired one is already the expired-key state.
  let expiry: Partial<Entitlement> = {};
  if (base.state === "licensed" && base.payload) {
    const daysLeft = renewalDaysLeft(base.payload, effectiveToday(now, mark));
    if (daysLeft !== null && base.payload.expires) {
      expiry = { expiryWarning: { daysLeft, expires: base.payload.expires } };
    }
  }

  let revocation: Partial<Entitlement> = {};
  if (base.payload && usableKey) {
    const state = revocationStateFor(licenseKeyId(usableKey), loadRevocationList(), effectiveToday(now, mark));
    if (state.status === "revoked") {
      // Pro locks; the journal does not. Invariant 7 holds under revocation
      // too — a withdrawn licence must never lock someone out of their own
      // record, only out of the analytics they stopped paying for.
      // v4.9.0 W1: deliberately NOT given the pending-trial rule — a revoked
      // key never unlocks Pro, whatever the trial stamp says.
      const days = trialDaysLeft(trialStartedAt, effectiveToday(now, mark));
      revocation = { state: "expired-key", pro: false, trialDaysLeft: days, reason: state.message };
    } else if (state.status === "warning") {
      revocation = { revocationWarning: { daysLeft: state.daysLeft, effectiveFrom: state.effectiveFrom, message: state.message } };
    }
  }

  return {
    ...base,
    ...expiry,
    ...revocation,
    ...(row?.licenseKey && !keyRead.ok
      ? { reason: `Your licence is stored encrypted and ${keyRead.reason} — paste the key from your purchase email to re-activate.` }
      : {}),
    enforcement: LICENSE_ENFORCEMENT,
  };
}

export const offlineKeySource: EntitlementSource = { kind: "offline-key", current: currentOfflineKey };
