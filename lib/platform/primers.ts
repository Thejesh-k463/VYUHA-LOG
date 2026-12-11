import type { TenantId } from "@/lib/platform/storage/port";

/**
 * v5.0 W3a — CONTRACT STUB committed by the main session before the lanes launch (R2-REVIEW revision 11),
 * so lanes D-CONTROL (lib/platform/forget.ts) and D-KMS can build in parallel. Lane D-KMS OWNS this file
 * and replaces both bodies (R2 §3.2 + R2-REVIEW revision 5); the signatures stay as written here.
 *
 * `primeTenant(t, opts)` — the ONE static list of async per-tenant primers (today: the OCI Vault KEK).
 *   Read-prime only when the tenant's key file exists; mint only when `opts.mint` (the Telegram save route).
 *   Never throws: a failure is logged and cached 60 s per tenant; secrets then fail closed, the journal stays open.
 * `forgetTenantKek(t)` — drop every cached key / prime result for `t` (D101 purge, via lib/platform/forget.ts).
 */
export async function primeTenant(_t: TenantId, _opts: { mint?: boolean } = {}): Promise<void> {
  // stub: no primer exists before D-KMS lands
}

export function forgetTenantKek(_t: TenantId): void {
  // stub: no KEK cache exists before D-KMS lands
}
