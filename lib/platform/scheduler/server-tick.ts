import "server-only";
import type { TenantId } from "@/lib/platform/storage/port";
import type { PurgeOutcome } from "@/lib/platform/control";
import type { DueJobContext, PrefetchVerdict } from "./jobs";

/**
 * v5.0 W3a (D-SCHED, R2 §4.1) — the WEB scheduler: one `setInterval` per process (TICK_MS, `unref()`), never
 * overlapping (a tick still running when the next fires is skipped), started by `instrumentation.ts`.
 *
 * Per tick:
 *   1. control plane (lib/platform/control — lane D-CONTROL): purge due deletions (D101), refresh due entitlements,
 *      prune the access log, then list the ACTIVE tenants (signed in within 30 days; a deletion-pending tenant is not
 *      listed). Each step is caught on its own: a failing step never stops the others or the process. The purge
 *      and the refresh each get ONE deadline (CONTROL_STEP_BUDGET_MS) and see stop(), checked before each tenant.
 *   2. the shared NSE prefetch, ONCE, before any tenant (jobs.ts; an optimisation — every job validates its own copy).
 *   3. the fan-out, SEQUENTIAL: one book at a time inside its own `runWithTenant`; a throwing tenant is logged and the
 *      next one runs. `stop()` lets the running tenant finish, starts no further tenant, and resolves after it.
 *
 * Every dependency is injectable (TickDeps) so the tests never need the real control plane or the network.
 */
export const TICK_MS = 300_000; // 5 minutes

/**
 * One deadline per control step (W3a fix round), checked between tenants inside each step's loop together with
 * stop(). Budgets against the 5-minute tick: purge 120 s (one D101 purge can spend ~90 s in dropFromReplication's
 * reload wait, so 120 s always admits at least one plus the quick ones) + refresh 60 s (≥ 6 tenants even when the
 * store hangs every call to its 10 s timeout; hundreds at a normal round trip) = 180 s, leaving ≥ 2 minutes for the
 * prefetch and the fan-out. A step is never cut mid-tenant: the overrun is at most ONE tenant's own bound (a purge
 * ~90 s, a refresh 10 s) — a tick that still overruns makes the next one skip (ticks never overlap). Tenants left
 * over stay due for the next tick.
 */
export const CONTROL_STEP_BUDGET_MS = { purge: 120_000, refresh: 60_000 } as const;

export interface ControlStepOptions {
  /** True once stop() was called or the step's deadline passed: start no further tenant. */
  shouldStop?: () => boolean;
}

export interface TickDeps {
  now(): Date;
  listActiveTenants(now: Date): TenantId[];
  refreshDueEntitlements(now: Date, opts?: ControlStepOptions): Promise<number>;
  purgeDueTenants(now: Date, opts?: ControlStepOptions): Promise<PurgeOutcome[]>;
  pruneAccessLog(now: Date): number;
  prefetch(now: Date): Promise<PrefetchVerdict>;
  runDueJobs(tenant: TenantId, ctx: DueJobContext): Promise<unknown>;
  runWithTenant<T>(tenant: TenantId, fn: () => T | Promise<T>): Promise<T>;
  log(message: string, error?: unknown): void;
  /** A monotonic-enough clock for the step deadlines, in ms (default Date.now; tests inject a fake). */
  clockMs?(): number;
}

export interface TickReport {
  active: TenantId[];
  prefetch: PrefetchVerdict | null;
  tenants: Array<{ tenant: TenantId; ok: boolean; result?: unknown; error?: string }>;
  /** True when stop() ended the fan-out before every active tenant ran. */
  stopped: boolean;
}

const DAY_MS = 86_400_000;

/** The production wiring: the real control plane, NSE prefetch, jobs and tenant scope, each loaded on first use. */
export async function realTickDeps(): Promise<TickDeps> {
  const [control, jobs, ctx] = await Promise.all([
    import("@/lib/platform/control"),
    import("./jobs"),
    import("@/lib/platform/storage/tenant-context"),
  ]);
  return {
    now: () => new Date(),
    listActiveTenants: control.listActiveTenants,
    refreshDueEntitlements: control.refreshDueEntitlements,
    purgeDueTenants: control.purgeDueTenants,
    pruneAccessLog: control.pruneAccessLog,
    prefetch: (now) => jobs.prefetchNseFiles(now),
    runDueJobs: jobs.runDueJobs,
    runWithTenant: ctx.runWithTenant,
    log: (message, error) => console.error(`[scheduler] ${message}`, error ?? ""),
  };
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One tick. Never throws (an interval callback that rejects would take the process down). */
export async function runTick(deps: TickDeps, shouldStop: () => boolean = () => false): Promise<TickReport> {
  const report: TickReport = { active: [], prefetch: null, tenants: [], stopped: false };
  let now: Date;
  try {
    now = deps.now();
  } catch (e) {
    deps.log("the clock failed", e);
    return report;
  }
  // 1. Control plane, each step on its own.
  const guard = async (what: string, fn: () => unknown) => {
    try {
      await fn();
    } catch (e) {
      deps.log(`${what} failed: ${why(e)}`, e);
    }
  };
  const clock = deps.clockMs ?? Date.now;
  const step = (what: string, budgetMs: number): ControlStepOptions => {
    const end = clock() + budgetMs;
    let logged = false;
    return {
      shouldStop: () => {
        if (shouldStop()) return true;
        if (clock() < end) return false;
        if (!logged) deps.log(`${what} reached its ${budgetMs / 1000} s deadline; the rest stay due for the next tick`);
        logged = true;
        return true;
      },
    };
  };
  await guard("deletion purge", () => deps.purgeDueTenants(now, step("deletion purge", CONTROL_STEP_BUDGET_MS.purge)));
  await guard("entitlement refresh", () => deps.refreshDueEntitlements(now, step("entitlement refresh", CONTROL_STEP_BUDGET_MS.refresh)));
  await guard("access-log prune", () => deps.pruneAccessLog(now));
  try {
    report.active = deps.listActiveTenants(now);
  } catch (e) {
    deps.log(`listing the active tenants failed: ${why(e)}`, e);
    return report;
  }
  if (report.active.length === 0) return report;

  // Day 30 (R2-REVIEW open point 4): active today, not tomorrow → the digest says the alerts pause.
  let tomorrow: Set<TenantId> | null = null;
  try {
    tomorrow = new Set(deps.listActiveTenants(new Date(now.getTime() + DAY_MS)));
  } catch (e) {
    deps.log(`listing tomorrow's tenants failed: ${why(e)}`, e);
  }

  // 2. Shared prefetch, BEFORE any tenant.
  try {
    report.prefetch = await deps.prefetch(now);
  } catch (e) {
    deps.log(`the NSE prefetch failed: ${why(e)}`, e);
  }

  // 3. Sequential fan-out.
  for (const tenant of report.active) {
    if (shouldStop()) {
      report.stopped = true;
      break;
    }
    const ctx: DueJobContext = { now, verdict: report.prefetch ?? undefined, lastActiveDay: tomorrow ? !tomorrow.has(tenant) : false };
    try {
      const result = await deps.runWithTenant(tenant, () => deps.runDueJobs(tenant, ctx));
      report.tenants.push({ tenant, ok: true, result });
    } catch (e) {
      deps.log(`tenant ${tenant} failed: ${why(e)}`, e);
      report.tenants.push({ tenant, ok: false, error: why(e) });
    }
  }
  return report;
}

export interface ServerTick {
  start(): void;
  stop(): Promise<void>;
  /** Run one tick now unless one is running (then resolves with null — ticks never overlap). */
  tick(): Promise<TickReport | null>;
  readonly started: boolean;
  /** Ticks skipped because the previous one was still running. */
  readonly skipped: number;
}

export function createServerTick(opts: { deps?: () => TickDeps | Promise<TickDeps>; intervalMs?: number } = {}): ServerTick {
  const loadDeps = opts.deps ?? realTickDeps;
  const intervalMs = opts.intervalMs ?? TICK_MS;
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<TickReport | null> | null = null;
  let stopping = false;
  let skipped = 0;

  const tick = (): Promise<TickReport | null> => {
    if (running) {
      skipped++;
      return Promise.resolve(null);
    }
    if (stopping) return Promise.resolve(null);
    const p: Promise<TickReport | null> = (async () => {
      try {
        const deps = await loadDeps();
        return await runTick(deps, () => stopping);
      } catch (e) {
        console.error("[scheduler] the tick could not load its dependencies", e);
        return null;
      }
    })().finally(() => {
      if (running === p) running = null;
    });
    running = p;
    return p;
  };

  return {
    start() {
      if (timer) return;
      stopping = false;
      timer = setInterval(() => void tick(), intervalMs);
      timer.unref?.();
      // R2 U4: the deploy log shows this line ONCE per server start (register() runs once per instance).
      console.log(`[scheduler] server tick started (every ${Math.round(intervalMs / 1000)} s)`);
    },
    async stop() {
      stopping = true;
      if (timer) clearInterval(timer);
      timer = null;
      if (running) await running;
    },
    tick,
    get started() {
      return timer !== null;
    },
    get skipped() {
      return skipped;
    },
  };
}

// The process's one tick (globalThis: Next may evaluate this module more than once). BENIGN: an interval handle and
// a promise, no book data; every tenant's work runs inside its own runWithTenant scope.
const slot = globalThis as unknown as { __vyuhaServerTick?: ServerTick };

export function serverTick(): ServerTick {
  return (slot.__vyuhaServerTick ??= createServerTick());
}
