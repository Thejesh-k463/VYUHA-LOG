import type { SchedulerPort } from "./port";

/**
 * v5.0 W3a (D-SCHED) — the DESKTOP adapter: nothing to start or stop. The open window's five runner components
 * (`components/system/*-runner.tsx`, unchanged) trigger each job through its route, as in v4.x.
 */
export const clientRunnersPort: SchedulerPort = {
  kind: "client-runners",
  start() {},
  stop: async () => {},
};
