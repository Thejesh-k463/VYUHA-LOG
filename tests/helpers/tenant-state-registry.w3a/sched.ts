import type { TenantStateEntry } from "../tenant-state-registry";

/**
 * v5.0 W3a registry fragment for lane D-SCHED (R2-REVIEW revision 11): each W3a lane owns ONLY its own fragment,
 * so four lanes never edit tests/helpers/tenant-state-registry.ts. Entries are object literals with
 * status "BENIGN" and a reason read from the code (no value import from the registry: circular evaluation).
 */
export const W3A_SCHED: readonly TenantStateEntry[] = [
  {
    file: "lib/platform/scheduler/port.ts",
    kind: "globalThis",
    name: "slot",
    status: "BENIGN",
    reason:
      "__vyuhaSchedulerPort caches the process's ONE scheduler adapter (desktop client-runners / web server-tick), chosen by edition(); it holds functions only, no book data, and every job it starts runs inside its tenant's own runWithTenant scope.",
  },
  {
    file: "lib/platform/scheduler/server-tick.ts",
    kind: "globalThis",
    name: "slot",
    status: "BENIGN",
    reason:
      "__vyuhaServerTick is the web process's ONE interval (R2 §4.1): an interval handle, the running-tick promise and a skip counter — no book data; the fan-out runs each tenant inside its own runWithTenant scope, one at a time.",
  },
];
