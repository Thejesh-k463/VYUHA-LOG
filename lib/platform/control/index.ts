import type { TenantId } from "@/lib/platform/storage/port";

/**
 * v5.0 W3a — CONTRACT STUB committed by the main session before the lanes launch, so lane D-SCHED's server
 * tick (R2 §4.1) can call the control plane that lane D-CONTROL builds (R2 §2, as revised by R2-REVIEW).
 * Lane D-CONTROL OWNS this file: it keeps these names and signatures and re-exports the real
 * implementations from lib/platform/control/{tenants,deletion,…}.ts. Until then every function throws
 * CONTROL_NOT_BUILT, so nothing can ship on the stub by accident. Web only: on desktop the real
 * implementations throw CONTROL_WEB_ONLY (R2 §2.1).
 */
export type TenantStatus = "active" | "deletion-pending" | "purged";

export interface PurgeOutcome {
  tenant: TenantId;
  /** "purged" = receipt written; "deferred" = a lease / job was in flight, retried next tick (R2-REVIEW revision 4). */
  result: "purged" | "deferred" | "error";
}

function notBuilt(): never {
  throw Object.assign(new Error("The control plane is not built yet (v5.0 W3a D-CONTROL)."), { code: "CONTROL_NOT_BUILT" });
}

/** Tenants the tick serves: status 'active' AND last_seen_at ≥ now − 30 d (R2 §4.1 step 1). */
export function listActiveTenants(_now: Date): TenantId[] {
  return notBuilt();
}

/** A tenant's directory status, or null when unknown. W3b's callback / requestTenant reads it (R2-REVIEW revision 3). */
export function tenantStatus(_t: TenantId): TenantStatus | null {
  return notBuilt();
}

/** Refresh every non-purged tenant whose entitlement next_due_at ≤ now (15-minute cadence); returns how many were attempted. */
export async function refreshDueEntitlements(_now: Date): Promise<number> {
  return notBuilt();
}

/** Purge every deletion-pending tenant whose purge_after ≤ now, in R2-REVIEW revision 4's order. */
export async function purgeDueTenants(_now: Date): Promise<PurgeOutcome[]> {
  return notBuilt();
}

/** Delete access_log rows older than 180 days (CERT-In); returns rows removed. */
export function pruneAccessLog(_now: Date): number {
  return notBuilt();
}
