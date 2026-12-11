import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { openNTenants, type NTenants, type TenantId } from "./helpers/n-tenants";
import { tradeRow } from "./helpers/temp-db";

/**
 * v5.0 W3a (lane D-SCHED, R2 §4.1 + R2-REVIEW; §8 D-SCHED row) — the WEB server tick.
 *
 * Part 1 (fake deps, fake timers, no DB): the interval never overlaps, stop() awaits the running tenant and starts no
 * further one, a throwing tenant / control step does not stop the rest, the day-30 flag (R2-REVIEW open point 4).
 * Part 2 (FOUR real web books, the real per-book jobs, `fetch` stubbed per URL): the shared NSE prefetch downloads the
 * F&O bhavcopy ONCE for every book, a refused body reaches no tenant, each book stores only its own underlyings, and a
 * tenant listActiveTenants does not list (deletion-pending) is never run. The control plane is a fake throughout
 * (lane D-CONTROL builds the real one). Fixture: tests/fixtures/fo/ slice (1,102 rows of NSE's 2026-12-08 file).
 */

let nt: NTenants;
let tick: typeof import("@/lib/platform/scheduler/server-tick");
let jobs: typeof import("@/lib/platform/scheduler/jobs");

const csv = readFileSync("tests/fixtures/fo/BhavCopy_NSE_FO_20261208_slice.csv", "utf8").replace(/\r\n/g, "\n");
function zipOf(name: string, text: string): Buffer {
  const body = deflateRawSync(Buffer.from(text, "utf8"));
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(20, 4);
  h.writeUInt16LE(8, 8);
  h.writeUInt32LE(body.length, 18);
  h.writeUInt32LE(Buffer.byteLength(text), 22);
  h.writeUInt16LE(name.length, 26);
  return Buffer.concat([h, Buffer.from(name), body]);
}
const ZIP = zipOf("BhavCopy_NSE_FO_0_0_0_20261208_F_0000.csv", csv);
// 2026-12-08 15:00 UTC = 20:30 IST, after the F&O publication on a trading day.
const NOW = new Date("2026-12-08T15:00:00Z");
const UNDERLYING = ["NIFTY", "ABCAPITAL", "BANKNIFTY", "NIFTY"] as const; // book 3 is the deletion-pending one
const noSleep = async () => {};

beforeAll(async () => {
  const t0 = performance.now();
  nt = await openNTenants("tick", 4);
  tick = await import("@/lib/platform/scheduler/server-tick");
  jobs = await import("@/lib/platform/scheduler/jobs");
  const { db } = await import("@/lib/db");
  const schema = await import("@/lib/db/schema");
  const { NSE_DATA_DISCLOSURE } = await import("@/lib/domain/nse-data-disclosure");
  const { __setNsePaceMsForTests } = await import("@/lib/jobs/auto-mtm");
  __setNsePaceMsForTests(0);
  for (const [i, b] of nt.books.entries()) {
    await b.run(() => {
      db.insert(schema.trades)
        .values(tradeRow({ id: 800 + i, accountId: 1, bucket: "active", segment: "index_option", instrumentType: "option", symbol: UNDERLYING[i], tradingsymbol: `${UNDERLYING[i]}-X`, isOpen: false, buyQty: 1, sellQty: 1, avgBuyPrice: 1, avgSellPrice: 1 }))
        .run();
      db.update(schema.settings).set({ foMarksEnabled: true, nseDataAckVersion: NSE_DATA_DISCLOSURE.version, lastFoMarksDate: null }).run();
    });
  }
  console.log(`[server-tick] setup ${Math.round(performance.now() - t0)} ms`);
}, 20_000); // one migrated template, 4 provisioned + seeded books and the jobs' module graph: measured locally 2026-12-11
// at 4,364 ms alone and 8,198 ms with three other builders running — over AGENTS' 3 s hook budget, raised for that reason.

afterAll(() => nt?.cleanup());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ---------------------------------------------------------------- part 1: the interval, with fake deps

type Deps = import("@/lib/platform/scheduler/server-tick").TickDeps;
const T = (s: string) => s as TenantId;
function fakeDeps(over: Partial<Deps> = {}): Deps & { ran: string[]; logs: string[] } {
  const ran: string[] = [];
  const logs: string[] = [];
  return {
    ran,
    logs,
    now: () => NOW,
    listActiveTenants: () => [T("a"), T("b"), T("c")],
    refreshDueEntitlements: async () => 0,
    purgeDueTenants: async () => [],
    pruneAccessLog: () => 0,
    prefetch: async () => ({ foMarksUrl: "x", banUrls: [], byUrl: new Map(), requested: 0 }),
    runDueJobs: async (t) => void ran.push(t),
    runWithTenant: (_t, fn) => Promise.resolve().then(fn),
    log: (m) => void logs.push(m),
    ...over,
  };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("server tick — the interval (fake timers)", () => {
  it("never overlaps: a tick still running when the interval fires again is skipped", async () => {
    vi.useFakeTimers();
    const gate = deferred();
    let calls = 0;
    const d = fakeDeps({ listActiveTenants: () => [T("a")], runDueJobs: async () => void (calls++, await gate.promise) });
    const s = tick.createServerTick({ deps: () => d, intervalMs: 1000 });
    s.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(3000); // three more firings while the first tick holds tenant a
    expect(calls).toBe(1);
    expect(s.skipped).toBe(3);
    gate.resolve();
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(2);
    await s.stop();
  });

  it("stop() awaits the running tenant, then starts no further tenant", async () => {
    vi.useFakeTimers();
    const gate = deferred();
    const d = fakeDeps({ runDueJobs: async (t) => void (d.ran.push(t), t === "a" ? await gate.promise : undefined) });
    const s = tick.createServerTick({ deps: () => d, intervalMs: 1000 });
    s.start();
    expect(s.started).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(d.ran).toEqual(["a"]);
    let stopped = false;
    const p = s.stop().then(() => (stopped = true));
    await flush();
    expect(stopped).toBe(false); // tenant a is still running
    gate.resolve();
    await p;
    expect(stopped).toBe(true);
    expect(d.ran).toEqual(["a"]); // b and c never started
    expect(s.started).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(d.ran).toEqual(["a"]); // no tick after stop
  });

  it("the interval handle is unref()'d (a web process can still exit)", () => {
    const real = globalThis.setInterval;
    let unrefd = false;
    vi.stubGlobal("setInterval", ((fn: () => void, ms: number) => {
      const h = real(fn, ms);
      const u = h.unref.bind(h);
      h.unref = () => ((unrefd = true), u());
      return h;
    }) as typeof setInterval);
    const s = tick.createServerTick({ deps: () => fakeDeps(), intervalMs: 60_000 });
    s.start();
    expect(unrefd).toBe(true);
    return s.stop();
  });
});

describe("server tick — one tick (fake deps)", () => {
  it("a throwing tenant is logged and skipped; the next tenant runs", async () => {
    const d = fakeDeps({
      runDueJobs: async (t) => {
        d.ran.push(t);
        if (t === "b") throw new Error("book b is broken");
      },
    });
    const r = await tick.runTick(d);
    expect(d.ran).toEqual(["a", "b", "c"]);
    expect(r.tenants.map((x) => `${x.tenant}:${x.ok}`)).toEqual(["a:true", "b:false", "c:true"]);
    expect(d.logs.some((l) => l.includes("book b is broken"))).toBe(true);
  });

  it("a failing control step (the W3a stub throws CONTROL_NOT_BUILT) never stops the others or the fan-out", async () => {
    const boom = () => {
      throw Object.assign(new Error("not built"), { code: "CONTROL_NOT_BUILT" });
    };
    const d = fakeDeps({ purgeDueTenants: boom, refreshDueEntitlements: boom, pruneAccessLog: boom });
    const r = await tick.runTick(d);
    expect(r.active).toEqual(["a", "b", "c"]);
    expect(d.ran).toEqual(["a", "b", "c"]);
    expect(d.logs.length).toBe(3);
    // and listActiveTenants itself throwing ends the tick quietly, with nothing run
    const d2 = fakeDeps({ listActiveTenants: boom });
    await expect(tick.runTick(d2)).resolves.toMatchObject({ active: [], tenants: [] });
    expect(d2.ran).toEqual([]);
  });

  it("the control plane runs BEFORE the prefetch, and the prefetch BEFORE any tenant; nothing is fetched with no active tenant", async () => {
    const order: string[] = [];
    const d = fakeDeps({
      purgeDueTenants: async () => void order.push("purge") as never,
      refreshDueEntitlements: async () => (order.push("refresh"), 0),
      pruneAccessLog: () => (order.push("prune"), 0),
      prefetch: async () => (order.push("prefetch"), { foMarksUrl: "x", banUrls: [], byUrl: new Map(), requested: 1 }),
      runDueJobs: async (t) => void order.push(`tenant:${t}`),
    });
    await tick.runTick(d);
    expect(order).toEqual(["purge", "refresh", "prune", "prefetch", "tenant:a", "tenant:b", "tenant:c"]);
    let fetched = false;
    await tick.runTick(fakeDeps({ listActiveTenants: () => [], prefetch: async () => ((fetched = true), { foMarksUrl: "x", banUrls: [], byUrl: new Map(), requested: 1 }) }));
    expect(fetched).toBe(false);
  });

  it("day 30: a tenant active today but not tomorrow runs with lastActiveDay (the digest says alerts pause)", async () => {
    const seen: Record<string, boolean | undefined> = {};
    const d = fakeDeps({
      listActiveTenants: (now) => (now.getTime() > NOW.getTime() ? [T("a")] : [T("a"), T("b")]),
      runDueJobs: async (t, ctx) => void (seen[t] = ctx.lastActiveDay),
    });
    await tick.runTick(d);
    expect(seen).toEqual({ a: false, b: true });
  });
});

// ---------------------------------------------------------------- part 2: four real web books, the real jobs

const hits = new Map<string, number>();
function stubNse(foBody: () => Response) {
  hits.clear();
  vi.stubGlobal("fetch", (async (url: string | URL) => {
    const u = String(url);
    hits.set(u, (hits.get(u) ?? 0) + 1);
    if (u.includes("/content/fo/BhavCopy_NSE_FO_")) return foBody();
    return new Response("", { status: 404 }); // ban files and the equity bhavcopy: not published (verdict absent)
  }) as typeof fetch);
}

async function realTick() {
  const active = nt.books.slice(0, 3).map((b) => b.id); // book 3 is deletion-pending: not listed
  const order: string[] = [];
  const d: Deps = {
    now: () => NOW,
    listActiveTenants: () => active,
    refreshDueEntitlements: async () => 0,
    purgeDueTenants: async () => [],
    pruneAccessLog: () => 0,
    prefetch: (now) => jobs.prefetchNseFiles(now, { ...jobs.realPrefetchDeps, fetchDeps: { sleep: noSleep } }),
    runDueJobs: (t, ctx) => (order.push(t), jobs.runDueJobs(t, { ...ctx, only: ["nse-data"], fetchDeps: { sleep: noSleep } })),
    runWithTenant: nt.ctx.runWithTenant,
    log: () => {},
  };
  const report = await tick.runTick(d);
  return { report, order };
}

async function marksOf(i: number): Promise<string[]> {
  const { db } = await import("@/lib/db");
  const { foContractMarks } = await import("@/lib/db/schema");
  return nt.books[i].run(() => [...new Set(db.select({ s: foContractMarks.tckrSymb }).from(foContractMarks).all().map((r) => r.s))].sort());
}

const foUrl = () => [...hits.keys()].find((u) => u.includes("/content/fo/"))!;
type Results = { results: Record<string, { ran: boolean; reason: string } | undefined> };
const foOutcome = (r: { result?: unknown }) => (r.result as Results | undefined)?.results["fo-marks"];

describe("server tick — the shared NSE prefetch across real web books", () => {
  it("the prefetch constants mirror the jobs' own (a drift would warm a URL no job asks for)", () => {
    expect(readFileSync("lib/jobs/fo-bhavcopy.ts", "utf8")).toMatch(new RegExp(`const FO_PUBLISH_HOUR_IST = ${jobs.FO_PUBLISH_HOUR_IST};`));
    expect(readFileSync("lib/jobs/fo-ban.ts", "utf8")).toContain(`const BAN_PUBLISH_IST = "${jobs.BAN_PUBLISH_IST}";`);
  });

  it("a REFUSED body reaches no tenant: validated once, dropped, and no book requests it again this tick", async () => {
    stubNse(() => new Response("<html>throttled</html>", { status: 200 }));
    const { report } = await realTick();
    expect(report.tenants.map((t) => foOutcome(t)?.reason)).toEqual([undefined, undefined, undefined]); // no book ran on it
    expect(hits.get(foUrl())).toBe(1); // the prefetch's own download only
    expect(report.prefetch?.byUrl.get(report.prefetch.foMarksUrl)).toBe("refused");
    for (const i of [0, 1, 2, 3]) expect(await marksOf(i)).toEqual([]);
  });

  it("a valid file is downloaded ONCE for every book, BEFORE the first; each book stores only its own underlying; the unlisted book nothing", async () => {
    stubNse(() => new Response(new Uint8Array(ZIP), { status: 200 }));
    const { report, order } = await realTick();
    expect(order).toEqual(nt.books.slice(0, 3).map((b) => b.id));
    expect(report.prefetch?.byUrl.get(report.prefetch.foMarksUrl)).toBe("ok");
    expect(hits.get(foUrl())).toBe(1);
    expect(report.tenants.map((t) => foOutcome(t)?.ran)).toEqual([true, true, true]);
    expect(await marksOf(0)).toEqual(["NIFTY"]);
    expect(await marksOf(1)).toEqual(["ABCAPITAL"]);
    expect(await marksOf(2)).toEqual(["BANKNIFTY"]);
    expect(await marksOf(3)).toEqual([]); // deletion-pending: not listed, never run
    // A later tick the same day downloads nothing again (the prefetch remembers the validated file).
    stubNse(() => new Response(new Uint8Array(ZIP), { status: 200 }));
    const again = await realTick();
    expect(again.report.prefetch?.byUrl.get(again.report.prefetch.foMarksUrl)).toBe("ok");
    expect([...hits.keys()].filter((u) => u.includes("/content/fo/"))).toEqual([]);
  });

  it("ban list: today's file validated once by the prefetch; tomorrow's ABSENT file does not stop each book storing today", async () => {
    const { db } = await import("@/lib/db");
    const schema = await import("@/lib/db/schema");
    for (const b of nt.books) await b.run(() => db.update(schema.settings).set({ foBanEnabled: true }).run());
    const ban = readFileSync("tests/fixtures/fo/fo_secban_08122026.csv", "utf8");
    hits.clear();
    vi.stubGlobal("fetch", (async (url: string | URL) => {
      const u = String(url);
      hits.set(u, (hits.get(u) ?? 0) + 1);
      if (u.includes("fo_secban_08122026")) return new Response(ban, { status: 200 });
      return new Response("", { status: 404 }); // tomorrow's ban file (09-12) and the equity bhavcopy: not posted
    }) as typeof fetch);
    const { report } = await realTick();
    const today = report.prefetch!.banUrls.find((u) => u.includes("08122026"))!;
    expect(report.prefetch!.byUrl.get(today)).toBe("ok");
    expect(report.tenants.map((t) => ((t.result as Results).results["fo-ban"] as { stored?: string[] } | undefined)?.stored)).toEqual([
      ["2026-12-08"],
      ["2026-12-08"],
      ["2026-12-08"],
    ]);
    expect(hits.get(today)).toBe(1);
  });
});

describe("server tick — production wiring and the day-30 note", () => {
  it("realTickDeps() wires every dependency to a function (the control contract's four names included)", async () => {
    const d = await tick.realTickDeps();
    const names = ["now", "listActiveTenants", "refreshDueEntitlements", "purgeDueTenants", "pruneAccessLog", "prefetch", "runDueJobs", "runWithTenant", "log"] as const;
    expect(names.filter((n) => typeof d[n] !== "function")).toEqual([]);
  });

  it("withPauseNote: on a tenant's last active day the digest carries the 'alerts paused' line (never a silent stop)", async () => {
    const sent: string[] = [];
    const send = withPause((_t, _c, html) => (sent.push(html), Promise.resolve({ ok: true } as never)));
    await send("tok", "chat", "<b>EOD digest</b>");
    expect(sent).toEqual([`<b>EOD digest</b>\n\n<i>${jobs.ALERTS_PAUSED_NOTE}</i>`]);
    expect(jobs.ALERTS_PAUSED_NOTE).toMatch(/Alerts paused/);
  });
});
const withPause = (s: Parameters<typeof import("@/lib/platform/scheduler/jobs").withPauseNote>[0]) => jobs.withPauseNote(s);

// ---------------------------------------------------------------- W3a fix round: control-step deadlines, stop(), SIGTERM

describe("server tick — the control steps are bounded (W3a fix round)", () => {
  // A fake control step over N due tenants that consults the tick's shouldStop before each, like the real loops
  // (store.ts refreshDueEntitlements, deletion.ts purgeDueTenants); each tenant costs `costMs` on the fake clock.
  const loop =
    (n: number, costMs: number, clk: { ms: number }, did: string[], tag: string) =>
    async (_now: Date, opts?: { shouldStop?: () => boolean }) => {
      for (let i = 0; i < n; i++) {
        if (opts?.shouldStop?.()) break;
        did.push(`${tag}${i}`);
        clk.ms += costMs;
      }
      return [] as never;
    };

  it("each step stops starting tenants at its own deadline (purge 120 s, refresh 60 s); the fan-out still runs", async () => {
    const clk = { ms: 0 };
    const did: string[] = [];
    const d = fakeDeps({ clockMs: () => clk.ms, purgeDueTenants: loop(9, 50_000, clk, did, "p"), refreshDueEntitlements: loop(9, 25_000, clk, did, "r") });
    await tick.runTick(d);
    expect(tick.CONTROL_STEP_BUDGET_MS).toEqual({ purge: 120_000, refresh: 60_000 });
    // purge starts at 0, 50, 100 s (< 120 s); refresh at 0, 25, 50 s (< 60 s) — each measured from its own step start.
    expect(did).toEqual(["p0", "p1", "p2", "r0", "r1", "r2"]);
    expect(d.ran).toEqual(["a", "b", "c"]);
    expect(d.logs.filter((l) => /deadline/.test(l))).toHaveLength(2);
  });

  it("stop() during the purge step starts no further purge (the running one finishes) and no fan-out", async () => {
    const gate = deferred();
    const did: string[] = [];
    const d = fakeDeps({
      purgeDueTenants: async (_now, opts) => {
        for (const t of ["x", "y", "z"]) {
          if (opts?.shouldStop?.()) break;
          did.push(t);
          if (t === "x") await gate.promise;
        }
        return [];
      },
    });
    const s = tick.createServerTick({ deps: () => d, intervalMs: 60_000 });
    const running = s.tick();
    await flush();
    expect(did).toEqual(["x"]);
    const stopped = s.stop();
    gate.resolve();
    await stopped;
    await running;
    expect({ did, ran: d.ran }).toEqual({ did: ["x"], ran: [] });
  });
});

describe("SIGTERM / SIGINT on web (NEXT_MANUAL_SIG_HANDLE; Next start-server.js:388-391)", () => {
  type Sig = "SIGTERM" | "SIGINT";
  const fakeProc = (env: Record<string, string | undefined>) => {
    const listeners = new Map<Sig, (s: NodeJS.Signals) => void>();
    const exits: number[] = [];
    return { env, exits, listeners, once: (s: Sig, fn: (s: NodeJS.Signals) => void) => void listeners.set(s, fn), exit: (c: number) => void exits.push(c) };
  };

  it("with NEXT_MANUAL_SIG_HANDLE: SIGTERM awaits stop() and THEN exits 0; SIGINT exits 130; installed once", async () => {
    const { installShutdownHandlers } = await import("@/lib/platform/scheduler/shutdown");
    const p = fakeProc({ NEXT_MANUAL_SIG_HANDLE: "1" });
    const gate = deferred();
    let stops = 0;
    const stop = async () => void (stops++, await gate.promise);
    expect(installShutdownHandlers(p, stop)).toBe(true);
    expect(installShutdownHandlers(p, stop)).toBe(false);
    p.listeners.get("SIGTERM")!("SIGTERM");
    await flush();
    expect({ stops, exits: [...p.exits] }).toEqual({ stops: 1, exits: [] }); // the running tenant is still finishing
    gate.resolve();
    await flush();
    expect(p.exits).toEqual([0]);
    const q = fakeProc({ NEXT_MANUAL_SIG_HANDLE: "1" });
    installShutdownHandlers(q, async () => {});
    q.listeners.get("SIGINT")!("SIGINT");
    await flush();
    expect(q.exits).toEqual([130]);
  });

  it("without NEXT_MANUAL_SIG_HANDLE: the tick is asked to stop, but the app never exits (Next's own handler does)", async () => {
    const { installShutdownHandlers } = await import("@/lib/platform/scheduler/shutdown");
    const p = fakeProc({});
    let stops = 0;
    installShutdownHandlers(p, async () => void stops++);
    p.listeners.get("SIGTERM")!("SIGTERM");
    await flush();
    expect({ stops, exits: p.exits }).toEqual({ stops: 1, exits: [] });
  });
});
