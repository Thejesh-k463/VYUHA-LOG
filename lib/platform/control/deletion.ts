/**
 * v5.0 W3a (D-CONTROL) — D101 deletion grace and purge (R2 §2.4, R2-REVIEW revisions 3 and 4).
 *
 * D101: "30-day grace": deletion request → 30-day restorable grace → hard delete including replicas and
 * backups, with a receipt. D100: "Yes": self-serve full export (SQLite + Parquet + PDF), any time, any
 * tier — so a deletion-pending tenant still reaches export (tenantReach, ./tenants.ts).
 *
 * Purge order (revision 4), every step idempotent so a restart mid-purge simply runs again:
 *   1. replicaPort().dropFromReplication(t)  — the replicator stops copying the book (D-OPS's adapter)
 *   2. forgetTenant(t)                        — REFUSES while a LEASE holds the book (runWithTenant: a
 *                                              route handler via tenantRoute, a server action, a tick
 *                                              job, a worker): the purge is DEFERRED to the next tick.
 *                                              A page render bound by bindRequestTenant takes NO lease,
 *                                              so it does not defer a purge (it re-resolves on its next read)
 *   3. receipt counts (files, bytes) written to the row BEFORE anything is deleted, kept on a rerun
 *   4. delete the tenant directory (journal, attachments, snapshots, pre-migrate backups, vault key)
 *   5. replicaPort().purgeReplicaPrefix(t)    — objects accumulate across reruns
 *   6. status 'purged', the receipt, an access-log row (kept 180 days, CERT-In)
 * The tenants row stays (deterministic id): a returning sub re-joins only by a new invite.
 */
import fs from "node:fs";
import path from "node:path";
import type { TenantId } from "@/lib/platform/storage/port";
import { asTenantId } from "@/lib/platform/storage/port";
import { storagePort } from "@/lib/platform/storage/file-sqlite";
import { forgetTenant } from "@/lib/platform/forget";
import { replicaPort } from "@/lib/platform/replicas/port";
import { controlDb, iso } from "./db";
import { logAccess } from "./tenants";
import type { TenantRow } from "./schema";

export const DELETION_GRACE_DAYS = 30;
const DAY_MS = 86_400_000;

export interface PurgeReceipt {
  v: 1;
  tenant: string;
  requestedAt: string | null;
  purgeAfter: string | null;
  /** Counted before the first delete; a rerun keeps the first count. */
  files: number;
  bytes: number;
  replicaObjects: number;
  replicaBytes: number;
  countedAt: string;
  purgedAt: string | null;
}

export interface PurgeOutcome {
  tenant: TenantId;
  result: "purged" | "deferred" | "error";
}

function row(t: TenantId): TenantRow | undefined {
  return controlDb().prepare("SELECT * FROM tenants WHERE tenant_id = ?").get(t) as TenantRow | undefined;
}

/** Active → deletion-pending, purge after 30 days, every session revoked. Returns the purge date, or null when not active. */
export function requestDeletion(t: TenantId, i: { now?: Date; ip?: string | null } = {}): { purgeAfter: string } | null {
  const now = i.now ?? new Date();
  const db = controlDb();
  const purgeAfter = iso(new Date(now.getTime() + DELETION_GRACE_DAYS * DAY_MS));
  const done = db.transaction(() => {
    const r = db
      .prepare(
        `UPDATE tenants SET status = 'deletion-pending', deletion_requested_at = ?, purge_after = ?
           WHERE tenant_id = ? AND status = 'active'`,
      )
      .run(iso(now), purgeAfter, t);
    if (r.changes !== 1) return false;
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE tenant_id = ? AND revoked_at IS NULL").run(iso(now), t);
    logAccess("delete-request", { tenant: t, ip: i.ip, detail: `purge_after=${purgeAfter}`, now });
    return true;
  })();
  return done ? { purgeAfter } : null;
}

/** Inside the grace: deletion-pending → active. False when not pending or the grace is over. */
export function cancelDeletion(t: TenantId, i: { now?: Date; ip?: string | null } = {}): boolean {
  const now = i.now ?? new Date();
  const db = controlDb();
  return db.transaction(() => {
    const r = db
      .prepare(
        `UPDATE tenants SET status = 'active', deletion_requested_at = NULL, purge_after = NULL, last_seen_at = ?
           WHERE tenant_id = ? AND status = 'deletion-pending' AND purge_after > ?`,
      )
      .run(iso(now), t, iso(now));
    if (r.changes !== 1) return false;
    logAccess("delete-cancel", { tenant: t, ip: i.ip, now });
    return true;
  })();
}

/** The stored receipt (the downloadable JSON), or null. */
export function purgeReceipt(t: TenantId): PurgeReceipt | null {
  const raw = row(t)?.purge_receipt;
  return raw ? (JSON.parse(raw) as PurgeReceipt) : null;
}

function countTree(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(dir)) return { files, bytes };
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const c = countTree(p);
      files += c.files;
      bytes += c.bytes;
    } else {
      files++;
      bytes += fs.statSync(p).size;
    }
  }
  return { files, bytes };
}

function writeReceipt(t: TenantId, r: PurgeReceipt): void {
  controlDb().prepare("UPDATE tenants SET purge_receipt = ? WHERE tenant_id = ?").run(JSON.stringify(r), t);
}

const isLeased = (e: unknown): boolean => (e as { code?: string } | null)?.code === "TENANT_LEASED";

/** One tenant, revision 4's order. Only a deletion-pending tenant whose purge_after has passed is purged. */
export async function purgeTenant(t: TenantId, now: Date = new Date()): Promise<PurgeOutcome> {
  const r = row(t);
  if (!r || r.status !== "deletion-pending" || !r.purge_after || r.purge_after > iso(now)) return { tenant: t, result: "error" };
  const replicas = replicaPort();
  await replicas.dropFromReplication(t);
  try {
    forgetTenant(t);
  } catch (e) {
    if (isLeased(e)) return { tenant: t, result: "deferred" };
    throw e;
  }
  const dir = storagePort().dirs(t).dir;
  // Reuse a stored receipt ONLY when it belongs to THIS deletion and is unfinished (a rerun after a crash). A purged
  // sub that re-joined keeps its old, finished receipt on the row; its next purge counts the NEW book afresh.
  const prior = purgeReceipt(t);
  let receipt = prior && prior.purgedAt == null && prior.requestedAt === r.deletion_requested_at ? prior : null;
  if (!receipt) {
    const c = countTree(dir);
    receipt = {
      v: 1,
      tenant: t,
      requestedAt: r.deletion_requested_at,
      purgeAfter: r.purge_after,
      files: c.files,
      bytes: c.bytes,
      replicaObjects: 0,
      replicaBytes: 0,
      countedAt: iso(now),
      purgedAt: null,
    };
    writeReceipt(t, receipt); // BEFORE deleting: a rerun after a crash keeps these counts
  }
  fs.rmSync(dir, { recursive: true, force: true });
  let gone: { objects: number; bytes: number };
  try {
    gone = await replicas.purgeReplicaPrefix(t);
  } catch (e) {
    // A run that crashed mid-delete reports what it DID delete on the error (scripts/web-purge-replicas.mjs
    // purgePrefix → `deletedSoFar`); those objects are gone, so the D101 receipt states them before the retry.
    const so = (e as { deletedSoFar?: { objects?: unknown; bytes?: unknown } } | null)?.deletedSoFar;
    const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
    if (so && (n(so.objects) > 0 || n(so.bytes) > 0)) {
      writeReceipt(t, { ...receipt, replicaObjects: receipt.replicaObjects + n(so.objects), replicaBytes: receipt.replicaBytes + n(so.bytes) });
    }
    throw e;
  }
  receipt = { ...receipt, replicaObjects: receipt.replicaObjects + gone.objects, replicaBytes: receipt.replicaBytes + gone.bytes };
  writeReceipt(t, receipt);
  const final: PurgeReceipt = { ...receipt, purgedAt: iso(now) };
  const db = controlDb();
  db.transaction(() => {
    db.prepare("UPDATE tenants SET status = 'purged', purged_at = ?, purge_receipt = ? WHERE tenant_id = ?").run(
      iso(now),
      JSON.stringify(final),
      t,
    );
    // The entitlements row is NOT deleted: the store's answer is about the SUB, not the book (sign-in ruling "A store
    // refund turns web Pro off."), so a revoked document still wins (rule 2) after a re-join with a beta invite. Nothing
    // in it is book-bound; a purged tenant is never refreshed (store.ts) and a re-join resets its refresh bookkeeping.    db.prepare("DELETE FROM checkout_locks WHERE tenant_id = ?").run(t);
    db.prepare("DELETE FROM ai_trial_ledger WHERE tenant_id = ?").run(t);
    db.prepare("UPDATE sessions SET revoked_at = coalesce(revoked_at, ?) WHERE tenant_id = ?").run(iso(now), t);
    logAccess("purge", { tenant: t, detail: JSON.stringify(final), now });
  })();
  return { tenant: t, result: "purged" };
}

/**
 * Every deletion-pending tenant whose purge_after ≤ now, one at a time; a failure is reported and the next runs.
 * `shouldStop` (the tick's stop() or its step deadline) is checked before EACH tenant; the rest stay due.
 */
export async function purgeDueTenants(now: Date, opts: { shouldStop?: () => boolean } = {}): Promise<PurgeOutcome[]> {
  const due = controlDb()
    .prepare("SELECT tenant_id FROM tenants WHERE status = 'deletion-pending' AND purge_after <= ? ORDER BY tenant_id")
    .all(iso(now)) as { tenant_id: string }[];
  const out: PurgeOutcome[] = [];
  for (const d of due) {
    if (opts.shouldStop?.()) break;
    const t = asTenantId(d.tenant_id);
    try {
      out.push(await purgeTenant(t, now));
    } catch (e) {
      console.error("[vyuha] purge failed (retried next tick):", e instanceof Error ? e.message : e);
      out.push({ tenant: t, result: "error" });
    }
  }
  return out;
}
