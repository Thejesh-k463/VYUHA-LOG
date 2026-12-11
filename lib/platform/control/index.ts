import type { TenantId } from "@/lib/platform/storage/port";
import { listActiveTenants as listActive, tenantStatus as statusOf, pruneAccessLog as prune } from "./tenants";
import { purgeDueTenants as purgeDue, type PurgeOutcome as Outcome } from "./deletion";
import { refreshDueEntitlements as refreshDue } from "@/lib/platform/entitlement/store";

/**
 * v5.0 W3a — the control plane's tick-facing contract (R2 §2, as revised by R2-REVIEW). The names and
 * signatures were committed as a stub by the main session so lane D-SCHED's server tick (R2 §4.1) could
 * build against them; lane D-CONTROL's implementations live in ./{db,schema,migrate,tenants,invites,deletion}.ts
 * and lib/platform/entitlement/store.ts. Web only: on desktop every one throws CONTROL_WEB_ONLY (R2 §2.1).
 */
export type TenantStatus = "active" | "deletion-pending" | "purged";

/** "purged" = receipt written; "deferred" = a lease / job was in flight, retried next tick (R2-REVIEW revision 4). */
export type PurgeOutcome = Outcome;

/** Tenants the tick serves: status 'active' AND last_seen_at ≥ now − 30 d (R2 §4.1 step 1). */
export function listActiveTenants(now: Date): TenantId[] {
  return listActive(now);
}

/** A tenant's directory status, or null when unknown. W3b's callback / requestTenant reads it (R2-REVIEW revision 3). */
export function tenantStatus(t: TenantId): TenantStatus | null {
  return statusOf(t);
}

/** Refresh every non-purged tenant whose entitlement next_due_at ≤ now (15-minute cadence); returns how many were attempted. */
export async function refreshDueEntitlements(now: Date): Promise<number> {
  return refreshDue(now);
}

/** Purge every deletion-pending tenant whose purge_after ≤ now, in R2-REVIEW revision 4's order. */
export async function purgeDueTenants(now: Date): Promise<PurgeOutcome[]> {
  return purgeDue(now);
}

/** Delete access_log rows older than 180 days (CERT-In); returns rows removed. */
export function pruneAccessLog(now: Date): number {
  return prune(now);
}
