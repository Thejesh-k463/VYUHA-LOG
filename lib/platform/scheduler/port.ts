import { edition } from "@/lib/platform/edition";
import { clientRunnersPort } from "./client-runners";

/**
 * v5.0 W3a (lane D-SCHED, R2 §4.1) — WHO runs the background jobs.
 *
 * Desktop ("client-runners"): the five `components/system/*-runner.tsx` components POST their routes from the open
 * window, exactly as in v4.x; start/stop are no-ops and `(app)/layout.tsx` + `(app)/page.tsx` mount the runners.
 * Web ("server-tick"): one process-wide interval started from `instrumentation.ts` serves every active tenant, and the
 * runners are NOT mounted (otherwise every job runs twice per open browser, and auto-pull hits a refused route — D48).
 *
 * This module stays tiny on purpose: the layout imports it, so the server tick, the jobs and the control plane are
 * loaded only by a dynamic import inside the web adapter.
 */
export type JobName =
  | "nse-data"
  | "auto-mtm"
  | "snapshot"
  | "telegram-digest"
  | "telegram-alerts"
  | "entitlement-refresh"
  | "deletion-purge"
  | "access-log-prune";

export interface SchedulerPort {
  readonly kind: "client-runners" | "server-tick";
  start(): void;
  stop(): Promise<void>;
}

/** The web adapter: loads the tick lazily so a desktop render never evaluates lib/jobs or the control plane through it. */
function serverTickPort(): SchedulerPort {
  const load = () => import("./server-tick");
  return {
    kind: "server-tick",
    start() {
      void load()
        .then((m) => m.serverTick().start())
        .catch((e) => console.error("[scheduler] the server tick did not start", e));
    },
    async stop() {
      const m = await load();
      await m.serverTick().stop();
    },
  };
}

// One port per process (globalThis survives Next's per-route module instances). BENIGN: it holds an adapter, no book data.
const slot = globalThis as unknown as { __vyuhaSchedulerPort?: SchedulerPort };

export function schedulerPort(): SchedulerPort {
  return (slot.__vyuhaSchedulerPort ??= edition() === "web" ? serverTickPort() : clientRunnersPort);
}

/** True when the open window triggers the jobs (desktop) — the mount gate of the five runner components. */
export function mountsClientRunners(): boolean {
  return schedulerPort().kind === "client-runners";
}

/** Tests only: forget the cached port so the next call re-reads the edition. */
export function __resetSchedulerPortForTests(): void {
  delete slot.__vyuhaSchedulerPort;
}
