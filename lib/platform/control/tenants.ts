/**
 * v5.0 W3a (D-CONTROL) — the tenant directory (R2 §2.2, R2-REVIEW revision 3).
 *
 * `tenant_id` is DETERMINISTIC: base32(sha256(iss|sub))[0..26], the shape `asTenantId` accepts. So a
 * purged sub that signs in again lands on the SAME id: its row stays ('purged'), it re-joins ONLY with a
 * new invite, and only after `forgetTenant(t)` has dropped every in-process trace of the old book.
 *
 * W3a ships the LIBRARY; the OIDC callback and `requestTenant` enforcement (who may reach what) are
 * W3b D-AUTH's — they read `tenantStatus` / `tenantReach` from here.
 */
import { createHash } from "node:crypto";
import { asTenantId, TenantNotProvisionedError, type TenantId } from "@/lib/platform/storage/port";
import { storagePort } from "@/lib/platform/storage/file-sqlite";
import { forgetTenant } from "@/lib/platform/forget";
import { controlDb, iso } from "./db";
import { redeemInviteIn } from "./invites";
import type { AccessKind, TenantStatus } from "./schema";

const DAY_MS = 86_400_000;
/** The tick serves tenants seen within this many days (R2 §4.1 step 1). */
export const ACTIVE_WINDOW_DAYS = 30;
/** CERT-In: the access log keeps 180 days. */
export const ACCESS_LOG_DAYS = 180;

const B32 = "abcdefghijklmnopqrstuvwxyz234567";

/** RFC 4648 base32 (lower case, no padding). */
function base32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** The ONE tenant id for a store account: base32(sha256(`${iss}|${sub}`))[0..26]. */
export function tenantIdFor(iss: string, sub: string): TenantId {
  if (!iss || !sub) throw new Error("tenantIdFor needs both iss and sub.");
  return asTenantId(base32(createHash("sha256").update(`${iss}|${sub}`).digest()).slice(0, 26));
}

export function tenantStatus(t: TenantId): TenantStatus | null {
  const r = controlDb().prepare("SELECT status FROM tenants WHERE tenant_id = ?").get(t) as { status: TenantStatus } | undefined;
  return r?.status ?? null;
}

/** What a tenant may reach in its state (R2-REVIEW revision 3) — the table D-AUTH enforces in W3b. */
export interface TenantReach {
  journal: boolean;
  /** D100: self-serve full export, any time, any tier — also during the deletion grace. */
  export: boolean;
  cancelDeletion: boolean;
  receipt: boolean;
  /** A purged sub comes back only through a NEW invite. */
  rejoinNeedsInvite: boolean;
}
export function tenantReach(status: TenantStatus | null): TenantReach {
  switch (status) {
    case "active":
      return { journal: true, export: true, cancelDeletion: false, receipt: false, rejoinNeedsInvite: false };
    case "deletion-pending":
      return { journal: false, export: true, cancelDeletion: true, receipt: true, rejoinNeedsInvite: false };
    case "purged":
      return { journal: false, export: false, cancelDeletion: false, receipt: true, rejoinNeedsInvite: true };
    default:
      return { journal: false, export: false, cancelDeletion: false, receipt: false, rejoinNeedsInvite: true };
  }
}

/** Tenants the tick serves: 'active' AND last_seen_at ≥ now − 30 d. */
export function listActiveTenants(now: Date): TenantId[] {
  const since = iso(new Date(now.getTime() - ACTIVE_WINDOW_DAYS * DAY_MS));
  const rows = controlDb()
    .prepare("SELECT tenant_id FROM tenants WHERE status = 'active' AND last_seen_at >= ? ORDER BY tenant_id")
    .all(since) as { tenant_id: string }[];
  return rows.map((r) => asTenantId(r.tenant_id));
}

export type JoinResult =
  | { outcome: "known"; tenant: TenantId }
  | { outcome: "joined"; tenant: TenantId }
  | { outcome: "rejoined"; tenant: TenantId }
  | { outcome: "deletion-pending"; tenant: TenantId }
  | { outcome: "invite-required"; tenant: TenantId };

/**
 * The directory half of a sign-in. Known active → touch last_seen_at. Deletion-pending → no touch, the
 * caller restricts to export / cancel / receipt. Unknown or PURGED → needs an invite: a valid one is
 * redeemed, the old book's in-process traces are forgotten (purged only), the book is provisioned from
 * the seed template, and an entitlement row is due at once. The trial stamp is ONCE per sub and is kept
 * across a purge (owner E6: one trial; a delete-and-rejoin does not mint a second one).
 */
export function joinTenant(i: { iss: string; sub: string; inviteCode?: string | null; now?: Date }): JoinResult {
  const now = i.now ?? new Date();
  const t = tenantIdFor(i.iss, i.sub);
  const db = controlDb();
  const row = db.prepare("SELECT status FROM tenants WHERE tenant_id = ?").get(t) as { status: TenantStatus } | undefined;
  if (row?.status === "active") {
    db.prepare("UPDATE tenants SET last_seen_at = ? WHERE tenant_id = ?").run(iso(now), t);
    ensureBook(t); // heals a join whose provision failed after its transaction committed
    return { outcome: "known", tenant: t };
  }
  if (row?.status === "deletion-pending") return { outcome: "deletion-pending", tenant: t };
  if (!i.inviteCode) return { outcome: "invite-required", tenant: t };

  const purged = row?.status === "purged";
  if (purged) forgetTenant(t); // the purge forgot already; again, in case this process never ran it
  const joined = db.transaction(() => {
    if (purged) {
      db.prepare(
        `UPDATE tenants SET status = 'active', last_seen_at = ?, deletion_requested_at = NULL, purge_after = NULL
           WHERE tenant_id = ? AND status = 'purged'`,
      ).run(iso(now), t);
    } else {
      db.prepare(
        "INSERT INTO tenants (tenant_id, iss, sub, status, created_at, last_seen_at) VALUES (?, ?, ?, 'active', ?, ?)",
      ).run(t, i.iss, i.sub, iso(now), iso(now));
    }
    const inviteId = redeemInviteIn(db, i.inviteCode!, t, now);
    if (inviteId === null) throw Object.assign(new Error("invite"), { code: "INVITE_INVALID" });
    db.prepare("UPDATE tenants SET invite_id = ? WHERE tenant_id = ?").run(inviteId, t);
    // A re-join keeps the last store document and its fetched_at (the answer is about the sub, not the book): a
    // refund seen before the purge still turns Pro off (rule 2) until the store says otherwise — due at once.
    db.prepare(
      `INSERT INTO entitlements (tenant_id, next_due_at) VALUES (?, ?)
         ON CONFLICT(tenant_id) DO UPDATE SET attempted_at = NULL, last_error = NULL, next_due_at = excluded.next_due_at`,
    ).run(t, iso(now));
    return true;
  });
  try {
    joined();
  } catch (e) {
    if ((e as { code?: string }).code === "INVITE_INVALID") return { outcome: "invite-required", tenant: t };
    throw e;
  }
  ensureBook(t);
  return { outcome: purged ? "rejoined" : "joined", tenant: t };
}

/**
 * Provision `t`'s book when it has none (W3a fix round). The order stays transaction → provision, so an invalid
 * invite never writes a book to disk; a provision that fails AFTER the commit (no seed template, a full disk)
 * leaves an active tenant with no book, and the NEXT sign-in (the "known" branch above) provisions it here.
 * Probed with resolve(), which never creates a book: only TenantNotProvisionedError means "no book". Any other
 * resolve error (a failed migration, TENANT_MIGRATION_FAILED) means a book EXISTS — not this function's to
 * report; the request's own resolve answers it (tenantRoute → 503).
 */
function ensureBook(t: TenantId): void {
  const port = storagePort();
  try {
    port.resolve(t);
    return;
  } catch (e) {
    if (!(e instanceof TenantNotProvisionedError)) return;
  }
  port.provision(t);
}

/**
 * The web trial stamp (owner E6: the 7-day trial starts at the first import; manual entry counts).
 * Written ONCE per sub, guarded in SQL exactly like the desktop `settings.trial_started_at` write.
 * Returns the stored stamp (the existing one when already set), null for an unknown tenant.
 */
export function startWebTrialIfUnset(t: TenantId, now: Date = new Date()): string | null {
  const db = controlDb();
  db.prepare("UPDATE tenants SET pro_trial_started_at = ? WHERE tenant_id = ? AND pro_trial_started_at IS NULL").run(iso(now), t);
  const r = db.prepare("SELECT pro_trial_started_at AS s FROM tenants WHERE tenant_id = ?").get(t) as { s: string | null } | undefined;
  return r?.s ?? null;
}

export interface EntitlementInputs {
  status: TenantStatus;
  proTrialStartedAt: string | null;
  docJson: string | null;
  fetchedAt: string | null;
  betaProUntil: string | null;
}

/** ONE control-plane statement: the tenant, its cached store answer and its invite's beta grant. */
export function readEntitlementInputs(t: TenantId): EntitlementInputs | null {
  const r = controlDb()
    .prepare(
      `SELECT t.status AS status, t.pro_trial_started_at AS proTrialStartedAt, e.doc_json AS docJson,
              e.fetched_at AS fetchedAt, i.beta_pro_until AS betaProUntil
         FROM tenants t
         LEFT JOIN entitlements e ON e.tenant_id = t.tenant_id
         LEFT JOIN invites i ON i.id = t.invite_id
        WHERE t.tenant_id = ?`,
    )
    .get(t) as EntitlementInputs | undefined;
  return r ?? null;
}

/** Owner 2026-12-11 (R2 Q2): "Yes, full IP for 180 days (Recommended)" — ONLY in the sign-in / export / deletion log. */
const IP_KINDS: ReadonlySet<AccessKind> = new Set(["sign-in", "sign-in-refused", "export", "delete-request", "delete-cancel"]);

export function logAccess(kind: AccessKind, i: { tenant?: TenantId | null; ip?: string | null; detail?: string | null; now?: Date } = {}): void {
  controlDb()
    .prepare("INSERT INTO access_log (at, tenant_id, kind, ip, detail) VALUES (?, ?, ?, ?, ?)")
    .run(iso(i.now ?? new Date()), i.tenant ?? null, kind, IP_KINDS.has(kind) ? (i.ip ?? null) : null, i.detail ?? null);
}

/** Delete access_log rows older than 180 days (CERT-In); returns rows removed. */
export function pruneAccessLog(now: Date): number {
  const cutoff = iso(new Date(now.getTime() - ACCESS_LOG_DAYS * DAY_MS));
  return controlDb().prepare("DELETE FROM access_log WHERE at < ?").run(cutoff).changes;
}
