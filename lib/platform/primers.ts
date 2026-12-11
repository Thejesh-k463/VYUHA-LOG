import type { TenantId } from "@/lib/platform/storage/port";
import { edition } from "@/lib/platform/edition";
import { storagePort } from "@/lib/platform/storage/file-sqlite";
import { errorCode, forgetPrimed, primeTenantKek } from "@/lib/platform/kek/oci-vault";

/**
 * v5.0 W3a — the per-tenant async PRIMERS (R2 §3.2, R2-REVIEW revisions 5 + 11). The contract stub's two
 * signatures are kept; lane D-KMS filled the bodies.
 *
 * `primeTenant(t, opts)` runs the ONE static list below (no side-effect registration). Today one primer: the
 * OCI Vault KEK — it runs only on the WEB edition with VYUHA_KEK_SOURCE=oci-vault; with `env-dev-standin`
 * (dev / tests) or on desktop it is a no-op. Read-prime only when the tenant's key file exists; mint only
 * when `opts.mint` (the ONE mint path: app/api/telegram/route.ts, the web secret write).
 * It NEVER throws: a failure is logged as `kms-prime-failed` (tenant id + error code, never a key byte) and
 * cached 60 s per tenant by the primer; secrets then fail closed ("unreadable" reads, throwing writes) while
 * the journal stays open (invariant 7's spirit — a KMS outage must not gate a user's own record).
 *
 * Imported statically by lib/platform/storage/tenant-context.ts, so this file (and the KEK adapter it reaches)
 * must never import lib/db, lib/vault, tenant-context or `server-only`.
 *
 * `forgetTenantKek(t)` drops every cached key / prime result for `t` (D101 purge, via lib/platform/forget.ts).
 */

type Primer = { name: string; run: (t: TenantId, opts: { mint?: boolean }) => Promise<unknown> };

const kekPrimer: Primer = {
  name: "kek",
  run: async (t, opts) => {
    if (edition() !== "web" || process.env.VYUHA_KEK_SOURCE !== "oci-vault") return;
    await primeTenantKek(t, storagePort().dirs(t).vaultKey, opts);
  },
};

const PRIMERS: readonly Primer[] = [kekPrimer];

export async function primeTenant(t: TenantId, opts: { mint?: boolean } = {}): Promise<void> {
  for (const p of PRIMERS) {
    try {
      await p.run(t, opts);
    } catch (e) {
      // Never the error message: it can quote a response or a path; the code is enough to act on.
      console.warn(`[vyuha] ${p.name === "kek" ? "kms-prime-failed" : `${p.name}-prime-failed`} tenant=${t} code=${errorCode(e)}`);
    }
  }
}

// lib/vault.ts's DEK cache slot (`globalForVault.__vyuhaVaultDeks`, keyed by tenant) and its swept-tenants set
// (`__vyuhaVaultSwept`). Reached by slot key, not by import: lib/vault imports lib/db, which imports
// tenant-context, which imports this file.
const vaultSlot = globalThis as unknown as { __vyuhaVaultDeks?: Map<TenantId, unknown>; __vyuhaVaultSwept?: Set<TenantId> };

export function forgetTenantKek(t: TenantId): void {
  forgetPrimed(t);
  // The env stand-in (and the desktop adapter) cache the opened DEK in lib/vault.ts; oci-vault never does.
  vaultSlot.__vyuhaVaultDeks?.delete(t);
  // A re-joined tenant's NEW book must be swept for plaintext again (W3a fix round).
  vaultSlot.__vyuhaVaultSwept?.delete(t);
}
