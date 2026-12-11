import type { TenantStateEntry } from "../tenant-state-registry";

/**
 * v5.0 W3a registry fragment for lane D-CONTROL (R2-REVIEW revision 11): each W3a lane owns ONLY its own fragment,
 * so four lanes never edit tests/helpers/tenant-state-registry.ts. Entries are object literals with
 * status "BENIGN" and a reason read from the code (no value import from the registry: circular evaluation).
 */
export const W3A_CONTROL: readonly TenantStateEntry[] = [];
