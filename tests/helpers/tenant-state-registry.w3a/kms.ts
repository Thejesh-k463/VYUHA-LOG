import type { TenantStateEntry } from "../tenant-state-registry";

/**
 * v5.0 W3a registry fragment for lane D-KMS (R2-REVIEW revision 11): each W3a lane owns ONLY its own fragment,
 * so four lanes never edit tests/helpers/tenant-state-registry.ts. Entries are object literals with
 * status "BENIGN" and a reason read from the code (no value import from the registry: circular evaluation).
 */
export const W3A_KMS: readonly TenantStateEntry[] = [
  {
    file: "lib/platform/kek/oci-vault.ts",
    kind: "globalThis",
    name: "g",
    status: "BENIGN",
    reason:
      "D-KMS (R2 §3.2): three Maps KEYED BY TenantId — the primed DEK (LRU-bounded at PRIME_CACHE_MAX 1,024), the 60 s prime-failure record (same bound) and the in-flight read-prime promise — plus (W3a fix round) the per-tenant forget GENERATION (a process counter and a Map TenantId → number, same bound; numbers only, no key byte) that stops a prime in flight across forgetTenantKek(t) from re-caching; openDek reads only the entry of the tenant it is given, and forgetTenantKek(t) / the re-wrap drop t's entries and bump t's generation (tests/kek-oci-vault.test.ts)",
  },
  {
    file: "lib/platform/primers.ts",
    kind: "globalThis",
    name: "vaultSlot",
    status: "BENIGN",
    reason:
      "D-KMS: an ALIAS of lib/vault.ts's own slots (__vyuhaVaultDeks, a Map keyed by TenantId, and __vyuhaVaultSwept, a Set of TenantId — both registered as globalForVault); primers.ts only DELETES tenant t's entries in forgetTenantKek(t) (D101 purge) — it never reads or writes a DEK",
  },
  {
    file: "lib/platform/kek/oci-sign.ts",
    kind: "globalThis",
    name: "gTok",
    status: "BENIGN",
    reason:
      "D-KMS (R2 §3.3): ONE instance-principal session token per process — it names the VM's own identity (dynamic group), never a tenant or a tenant's data; every tenant's KMS call is authorised by the same VM identity and bound to its tenant by associated data",
  },
];
