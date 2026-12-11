import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";
// Client components with no database in their import graph: a static import cannot bind lib/db first.
import { AutoMtmRunner } from "@/components/system/auto-mtm-runner";
import { TelegramRunner } from "@/components/system/telegram-runner";
import { AutoPullRunner } from "@/components/system/auto-pull-runner";
import { SnapshotRunner } from "@/components/system/snapshot-runner";
import { TelegramAlertRunner } from "@/components/system/telegram-alert-runner";

/**
 * v5.0 W3a (lane D-SCHED, R2 §4.1; §8 D-SCHED row) — the scheduler port by edition, and the runner mount gate.
 *
 * Desktop: kind "client-runners" (start/stop no-ops) and BOTH server components render the five runners exactly as in
 * v4.x — the dashboard page (AutoMtm / Telegram / AutoPull) and the (app) layout (Snapshot, TelegramAlert when both
 * Telegram switches are on). Web: kind "server-tick" and the runners are NOT mounted (the tick runs the jobs; auto-pull
 * never — D48). `instrumentation.ts` starts the tick on web + nodejs only. ONE temp database (desktop) per file.
 */

// The layout imports app/fonts/fonts.ts, whose next/font/local calls are compile-time macros that do not exist under
// vitest (tests/seams-v47-c5.test.ts records the layout as un-importable for that reason); a stub face is enough to
// render the element tree, which is all this file reads.
vi.mock("next/font/local", () => ({ default: () => ({ className: "", variable: "", style: { fontFamily: "x" } }) }));

let t: TempDb;
type Page = () => Promise<unknown>;

// By NAME, not identity: vi.resetModules() (between cases) gives the page a fresh instance of each runner module.
function findByType(node: unknown, type: { name: string }): boolean {
  if (Array.isArray(node)) return node.some((n) => findByType(n, type));
  if (!node || typeof node !== "object") return false;
  const el = node as { type?: unknown; props?: Record<string, unknown> };
  if (typeof el.type === "function" && el.type.name === type.name) return true;
  return el.props ? findByType(el.props.children, type) : false;
}
const runnersIn = (tree: unknown) =>
  [AutoMtmRunner, TelegramRunner, AutoPullRunner, SnapshotRunner, TelegramAlertRunner].filter((c) => findByType(tree, c)).map((c) => c.name);

async function renderBoth(): Promise<string[]> {
  const page = (await import("@/app/(app)/page")).default as unknown as Page;
  const layout = (await import("@/app/(app)/layout")).default as unknown as (p: { children: unknown }) => Promise<unknown>;
  return [...runnersIn(await page()), ...runnersIn(await layout({ children: null }))];
}

const WEB_ENV = ["VYUHA_EDITION", "VYUHA_TENANT_ROOT", "VYUHA_TENANT_HEADER_KEY", "NEXT_RUNTIME"] as const;
const saved = new Map<string, string | undefined>();

beforeAll(async () => {
  for (const k of WEB_ENV) saved.set(k, process.env[k]);
  t = await openTempDb("scheduler-desktop", { seed: true });
  t.db.update(t.schema.settings).set({ telegramEnabled: true, telegramAlertsEnabled: true }).run();
  // Warm the two server components' module graphs once (transform cost, measured below), so each it stays small.
  await import("@/app/(app)/page");
  await import("@/app/(app)/layout");
}, 30_000);
afterAll(() => t?.cleanup());
afterEach(async () => {
  for (const [k, v] of saved) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.doUnmock("@/lib/platform/scheduler/port");
  vi.resetModules();
  const { __resetEditionForTests } = await import("@/lib/platform/edition");
  __resetEditionForTests();
  const { __resetSchedulerPortForTests } = await import("@/lib/platform/scheduler/port");
  __resetSchedulerPortForTests();
});

describe("scheduler port — desktop", () => {
  it('desktop: kind "client-runners", and start/stop do nothing', async () => {
    const { schedulerPort, mountsClientRunners } = await import("@/lib/platform/scheduler/port");
    const p = schedulerPort();
    expect(p.kind).toBe("client-runners");
    expect(mountsClientRunners()).toBe(true);
    p.start();
    await expect(p.stop()).resolves.toBeUndefined();
    expect(schedulerPort()).toBe(p); // cached
  });

  it("desktop: the dashboard page and the (app) layout mount all five runners, as in v4.x", async () => {
    expect((await renderBoth()).sort()).toEqual(["AutoMtmRunner", "AutoPullRunner", "SnapshotRunner", "TelegramAlertRunner", "TelegramRunner"]);
  });

  it("instrumentation: register() starts nothing on desktop, nor in the edge runtime", async () => {
    const start = vi.fn();
    vi.doMock("@/lib/platform/scheduler/port", () => ({ schedulerPort: () => ({ kind: "server-tick", start, stop: async () => {} }) }));
    const { register } = await import("@/instrumentation");
    process.env.NEXT_RUNTIME = "nodejs";
    await register();
    process.env.NEXT_RUNTIME = "edge";
    await register();
    expect(start).not.toHaveBeenCalled();
  });
});

describe("scheduler port — web", () => {
  const asWeb = () => {
    process.env.VYUHA_EDITION = "web";
    process.env.VYUHA_TENANT_ROOT = t.dbPath + ".tenants";
    process.env.VYUHA_TENANT_HEADER_KEY = "k".repeat(64);
  };

  it('web: kind "server-tick", and the client runners are not mounted', async () => {
    asWeb();
    const { schedulerPort, mountsClientRunners, __resetSchedulerPortForTests } = await import("@/lib/platform/scheduler/port");
    const { __resetEditionForTests } = await import("@/lib/platform/edition");
    __resetEditionForTests();
    __resetSchedulerPortForTests();
    expect(schedulerPort().kind).toBe("server-tick");
    expect(mountsClientRunners()).toBe(false);
  });

  it("web: the adapter's start()/stop() reach the process's server tick (loaded lazily)", async () => {
    const start = vi.fn();
    const stop = vi.fn(async () => {});
    vi.doMock("@/lib/platform/scheduler/server-tick", () => ({ serverTick: () => ({ start, stop }) }));
    asWeb();
    const { schedulerPort, __resetSchedulerPortForTests } = await import("@/lib/platform/scheduler/port");
    const { __resetEditionForTests } = await import("@/lib/platform/edition");
    __resetEditionForTests();
    __resetSchedulerPortForTests();
    const p = schedulerPort();
    p.start();
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await p.stop();
    expect(stop).toHaveBeenCalledTimes(1);
    vi.doUnmock("@/lib/platform/scheduler/server-tick");
  });

  it("web: the page and the layout render with NO runner (the mount gate reads the port)", async () => {
    // The book read stays desktop's temp DB; only the port's answer is the web one — this isolates the mount gate.
    vi.doMock("@/lib/platform/scheduler/port", () => ({ mountsClientRunners: () => false, schedulerPort: () => ({ kind: "server-tick" }) }));
    vi.resetModules();
    expect(await renderBoth()).toEqual([]);
  });

  it("instrumentation: register() starts the tick once on web + nodejs", async () => {
    const start = vi.fn();
    vi.doMock("@/lib/platform/scheduler/port", () => ({ schedulerPort: () => ({ kind: "server-tick", start, stop: async () => {} }) }));
    asWeb();
    process.env.NEXT_RUNTIME = "nodejs";
    const { __resetEditionForTests } = await import("@/lib/platform/edition");
    __resetEditionForTests();
    const before = { term: process.listenerCount("SIGTERM"), int: process.listenerCount("SIGINT") };
    const { register } = await import("@/instrumentation");
    await register();
    expect(start).toHaveBeenCalledTimes(1);
    // the shutdown hook is registered; remove it so the test runner's own signals stay untouched
    expect(process.listenerCount("SIGTERM")).toBe(before.term + 1);
    for (const sig of ["SIGTERM", "SIGINT"] as const) {
      const ls = process.listeners(sig);
      process.removeListener(sig, ls[ls.length - 1] as never);
    }
  });
});
