/**
 * v5.0 W3a (D-CONTROL, R2-REVIEW revision 3) — the ONE static list of every in-process trace of a tenant's
 * book. `forgetTenant(t)` runs before a D101 purge deletes the directory, and again before a purged sub
 * re-joins under the same deterministic id: a re-joined tenant must get a fresh DEK, empty memos, a fresh
 * handle and a fresh rate-card refresh — never the old book's.
 *
 * Adding per-tenant process state anywhere means adding its forgetter HERE (tests/control-plane.test.ts
 * walks this list). The storage step runs FIRST because it is the one that may refuse (a lease holds the
 * book → TENANT_LEASED, nothing else is forgotten and the purge defers to the next tick).
 */
import type { TenantId } from "@/lib/platform/storage/port";
import { forgetRateCardRefresh, storagePort } from "@/lib/platform/storage/file-sqlite";
import { forgetTenantMemo } from "@/lib/platform/storage/tenant-memo";
import { forgetTenantKek } from "@/lib/platform/primers";

export const FORGET_STEPS: readonly { name: string; run: (t: TenantId) => unknown }[] = [
  { name: "storage handle + migration-failed cache (storagePort().forget)", run: (t) => storagePort().forget(t) },
  { name: "rate-card refreshed set (R1 revision 4)", run: forgetRateCardRefresh },
  { name: "tenant-memo tables: tenantTable / tenantState globals + registered tenantStore tables", run: forgetTenantMemo },
  { name: "KEK / DEK / prime cache (lib/platform/primers.ts forgetTenantKek, lane D-KMS)", run: forgetTenantKek },
];

export function forgetTenant(t: TenantId): void {
  for (const step of FORGET_STEPS) step.run(t);
}
