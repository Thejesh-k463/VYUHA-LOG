import Database from "better-sqlite3";
import { execFileSync } from "node:child_process";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate as drizzleMigrate } from "drizzle-orm/better-sqlite3/migrator";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import util from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * v5.0 W1 (B-PORT) — the storage port, the tenant context and the `db` / `sqlite` resolvers
 * (LIVE-DESK-RESEARCH/29-V500-BUILD/R1-TENANCY-DESIGN.md §3.4(a), §6; R1-REVIEW.md revisions 1-4, 9).
 *
 * Phase 1 runs lib/db under the DESKTOP edition (real instances, today's paths); phase 2 resets the
 * module registry and runs it under the WEB edition (one file per tenant, resolver Proxies). Every lib
 * import is dynamic, after the env is set (AGENTS "Testing"). Every env var touched is restored in
 * afterAll, so a reused worker never runs a desktop file as web.
 */

const ENV_KEYS = [
  "VYUHA_EDITION",
  "VYUHA_TENANT_ROOT",
  "VYUHA_TENANT_HEADER_KEY",
  "VYUHA_TENANT_HANDLES",
  "VYUHA_TENANT_IDLE_MS",
  "VYUHA_DB_PATH",
  "VYUHA_SEED_TEMPLATE",
  "VYUHA_MIGRATIONS_DIR",
] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const restoreEnv = () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-storage-port-"));
const MIGRATIONS = "./drizzle";
const journal = JSON.parse(fs.readFileSync(path.join(MIGRATIONS, "meta", "_journal.json"), "utf8")) as {
  entries: { tag: string }[];
};
const TOTAL = journal.entries.length;

const A = "a".repeat(26);
const B = "b".repeat(26);
const C = "c".repeat(26);
const U = "u".repeat(26);

const zz = sqliteTable("zz_marks", { v: text("v") });

/** A migrations folder copy: `drop` entries cut from the journal's end, or the last migration's SQL broken. */
function migrationsCopy(name: string, mode: "behind" | "broken"): string {
  const dir = path.join(tmp, name);
  fs.cpSync(MIGRATIONS, dir, { recursive: true });
  const j = JSON.parse(fs.readFileSync(path.join(dir, "meta", "_journal.json"), "utf8"));
  if (mode === "behind") {
    j.entries = j.entries.slice(0, -1);
    fs.writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(j));
  } else {
    fs.writeFileSync(path.join(dir, `${j.entries.at(-1).tag}.sql`), "THIS IS NOT SQL;");
  }
  return dir;
}

function migratedFile(file: string, folder: string): string {
  const s = new Database(file);
  drizzleMigrate(drizzle(s), { migrationsFolder: folder });
  s.close();
  return file;
}

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? `no code: ${(e as Error).message}`;
  }
  return undefined;
};

let template = "";
let behindTemplate = "";
let brokenFolder = "";

beforeAll(() => {
  template = migratedFile(path.join(tmp, "template.sqlite"), MIGRATIONS);
  behindTemplate = migratedFile(path.join(tmp, "template-behind.sqlite"), migrationsCopy("drizzle-behind", "behind"));
  brokenFolder = migrationsCopy("drizzle-broken", "broken");
});

afterAll(() => {
  restoreEnv();
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("vyuha.desktop-server.library-only")];
  vi.resetModules();
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* a Windows handle still closing; the OS temp sweep gets it */
  }
});

// -------------------------------------------------------------------------------------------------
describe("scripts/desktop-server.mjs — the desktop is always the desktop edition (review revision 9)", () => {
  const src = fs.readFileSync(path.join("scripts", "desktop-server.mjs"), "utf8");
  it("deletes both web variables BEFORE setting VYUHA_EDITION=desktop, before the server is imported", () => {
    const delRoot = src.indexOf("delete process.env.VYUHA_TENANT_ROOT;");
    const delKey = src.indexOf("delete process.env.VYUHA_TENANT_HEADER_KEY;");
    const setEd = src.indexOf('process.env.VYUHA_EDITION = "desktop";');
    const server = src.indexOf('path.join(here, "server.js")');
    expect(delRoot).toBeGreaterThan(-1);
    expect(delKey).toBeGreaterThan(-1);
    expect(setEd).toBeGreaterThan(Math.max(delRoot, delKey));
    expect(server).toBeGreaterThan(setEd);
  });
  it("boots unless an importer opts into library mode (the shell never does)", () => {
    expect(src).toMatch(/if \(globalThis\[Symbol\.for\("vyuha\.desktop-server\.library-only"\)\] !== true\) await main\(\);/);
  });
});

// -------------------------------------------------------------------------------------------------
describe("lib/db/migrate.ts — the build path (scripts/build-desktop.mjs migrates the seed in desktop-dist)", () => {
  // build-desktop.mjs runs `tsx lib/db/migrate.ts` with VYUHA_DB_PATH=desktop-dist/vyuha.seed.sqlite and
  // then REFUSES a bundle carrying any extra entry (bundleContentProblems): the pre-migrate copy must land
  // under <cwd>/data/backups as it always has, never beside the database. Run in a temp cwd so the repo's
  // own data/ is untouched. ~3 s locally (a tsx child process + 89 migrations), hence the timeout.
  it("writes no `backups` entry beside VYUHA_DB_PATH; the copy goes to <cwd>/data/backups", { timeout: 60_000 }, () => {
    const cwd = path.join(tmp, "build-cwd");
    const dist = path.join(cwd, "desktop-dist");
    fs.mkdirSync(dist, { recursive: true });
    fs.cpSync(MIGRATIONS, path.join(cwd, "drizzle"), { recursive: true });
    const seed = path.join(dist, "vyuha.seed.sqlite");
    fs.copyFileSync(path.join(tmp, "template-behind.sqlite"), seed);
    const repo = process.cwd();
    const env: NodeJS.ProcessEnv = { ...process.env, VYUHA_DB_PATH: seed };
    for (const k of ["VYUHA_EDITION", "VYUHA_TENANT_ROOT", "VYUHA_TENANT_HEADER_KEY"]) delete env[k];
    execFileSync(
      process.execPath,
      [path.join(repo, "node_modules", "tsx", "dist", "cli.mjs"), "--tsconfig", path.join(repo, "tsconfig.json"), path.join(repo, "lib", "db", "migrate.ts")],
      { cwd, env, stdio: "pipe" },
    );
    expect(fs.readdirSync(dist).filter((f) => !/^vyuha\.seed\.sqlite(-wal|-shm)?$/.test(f))).toEqual([]);
    expect(fs.readdirSync(path.join(cwd, "data", "backups")).filter((f) => f.startsWith("vyuha-premigrate-"))).toHaveLength(1);
  });
});

// -------------------------------------------------------------------------------------------------
describe("desktop edition — byte-identical to v4.x", () => {
  let dbmod: typeof import("@/lib/db");
  let ctx: typeof import("@/lib/platform/storage/tenant-context");
  const deskDir = path.join(tmp, "desk");
  const deskFile = path.join(deskDir, "vyuha.sqlite");

  beforeAll(async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    fs.mkdirSync(deskDir, { recursive: true });
    fs.copyFileSync(template, deskFile);
    process.env.VYUHA_DB_PATH = deskFile;
    vi.resetModules();
    dbmod = await import("@/lib/db");
    ctx = await import("@/lib/platform/storage/tenant-context");
  });

  afterAll(() => {
    ctx.__resetStoragePortForTests();
    expect((globalThis as { __vyuhaSqlite?: unknown }).__vyuhaSqlite).toBeUndefined();
  });

  it("db and sqlite are the REAL instances, at VYUHA_DB_PATH, with today's pragmas", () => {
    expect(util.types.isProxy(dbmod.db)).toBe(false);
    expect(util.types.isProxy(dbmod.sqlite)).toBe(false);
    expect(dbmod.sqlite).toBeInstanceOf(Database);
    expect(path.resolve(dbmod.sqlite.name)).toBe(path.resolve(deskFile));
    expect((globalThis as { __vyuhaSqlite?: unknown }).__vyuhaSqlite).toBe(dbmod.sqlite);
    expect(dbmod.sqlite.pragma("busy_timeout", { simple: true })).toBe(10000);
    expect(dbmod.sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(dbmod.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    // data fixes ran on open (the ledger 0059 created now holds markers)
    expect((dbmod.sqlite.prepare("SELECT count(*) AS n FROM data_fixes").get() as { n: number }).n).toBeGreaterThan(0);
  });

  it("the four path consts keep today's values", () => {
    expect(dbmod.attachmentsDir).toBe(path.join(deskDir, "attachments"));
    expect(dbmod.trashDir).toBe(path.join(deskDir, "trash"));
    expect(dbmod.vaultKeyFile).toBe(path.join(deskDir, "vault.key"));
    expect(dbmod.revocationFile).toBe(path.join(deskDir, "revocations.json"));
    expect(dbmod.tenantDirs().attachments).toBe(dbmod.attachmentsDir);
  });

  it("every tenant helper is a no-op answering \"default\"", async () => {
    expect(ctx.edition()).toBe("desktop");
    expect(ctx.currentTenant()).toBe("default");
    const h = async () => new Response("x");
    expect(ctx.tenantRoute(h)).toBe(h);
    expect(await ctx.requestTenant()).toBe("default");
    await expect(ctx.bindRequestTenant()).resolves.toBeUndefined();
    expect(await ctx.withRequestTenant(() => 5)).toBe(5);
    expect(await ctx.runWithTenant(ctx.DEFAULT_TENANT, () => dbmod.sqlite.name)).toBe(dbmod.sqlite.name);
    await expect(ctx.runWithTenant(ctx.asTenantId(A), () => 1)).rejects.toThrow(/exactly one book/);
  });

  it("edition(): unset/desktop → desktop; a bad value or a half-configured web refuses", () => {
    const cases: [Record<string, string | undefined>, RegExp | "desktop" | "web"][] = [
      [{ VYUHA_EDITION: undefined }, "desktop"],
      [{ VYUHA_EDITION: "desktop" }, "desktop"],
      [{ VYUHA_EDITION: "web" }, /needs VYUHA_TENANT_ROOT/],
      [{ VYUHA_EDITION: "WEB" }, /must be "desktop" or "web"/],
      [{ VYUHA_EDITION: "" }, /must be "desktop" or "web"/],
      [{ VYUHA_EDITION: undefined, VYUHA_TENANT_ROOT: tmp }, /refusing to run as one shared book/],
      [{ VYUHA_EDITION: "desktop", VYUHA_TENANT_HEADER_KEY: "k" }, /refusing to run as one shared book/],
      [{ VYUHA_EDITION: "web", VYUHA_TENANT_ROOT: tmp, VYUHA_TENANT_HEADER_KEY: "k" }, "web"],
    ];
    try {
      for (const [env, want] of cases) {
        for (const k of ["VYUHA_EDITION", "VYUHA_TENANT_ROOT", "VYUHA_TENANT_HEADER_KEY"]) delete process.env[k];
        for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
        ctx.__resetEditionForTests();
        if (typeof want === "string") expect(ctx.edition(), JSON.stringify(env)).toBe(want);
        else expect(() => ctx.edition(), JSON.stringify(env)).toThrow(want);
      }
    } finally {
      for (const k of ["VYUHA_EDITION", "VYUHA_TENANT_ROOT", "VYUHA_TENANT_HEADER_KEY"]) delete process.env[k];
      ctx.__resetEditionForTests();
    }
    expect(ctx.edition()).toBe("desktop");
  });
});

// -------------------------------------------------------------------------------------------------
describe("web edition — one file per tenant, resolver Proxies", () => {
  let dbmod: typeof import("@/lib/db");
  let ctx: typeof import("@/lib/platform/storage/tenant-context");
  let port: import("@/lib/platform/storage/file-sqlite").FilePerTenantStorage;
  let tA: import("@/lib/platform/storage/port").TenantId;
  let tB: import("@/lib/platform/storage/port").TenantId;
  const root = path.join(tmp, "web-root");
  const seededTemplate = path.join(tmp, "template-seeded.sqlite");
  let templateRates = 0;
  let clock = Date.now();

  const marks = () => dbmod.db.select().from(zz).all().map((r) => r.v);

  beforeAll(async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.VYUHA_EDITION = "web";
    process.env.VYUHA_TENANT_ROOT = root;
    process.env.VYUHA_TENANT_HEADER_KEY = "test-key-0123456789abcdef0123456789";
    process.env.VYUHA_TENANT_HANDLES = "1";
    process.env.VYUHA_SEED_TEMPLATE = template;
    process.env.VYUHA_MIGRATIONS_DIR = MIGRATIONS;
    vi.resetModules();
    dbmod = await import("@/lib/db");
    ctx = await import("@/lib/platform/storage/tenant-context");
    port = ctx.storagePort() as typeof port;
    expect(port.kind).toBe("file-per-tenant");
    port.__setClockForTests(() => clock);
    tA = ctx.asTenantId(A);
    tB = ctx.asTenantId(B);
    const quiet = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      // A SEEDED template (charge_config rows), built by seeding a throwaway tenant THROUGH the proxies,
      // so every tenant provisioned below gets its rate cards from the rateCards hook (invariant 3).
      const tS = ctx.asTenantId("s".repeat(26));
      const hs = port.provision(tS);
      const { seedDatabase } = await import("@/lib/db/seed-core");
      await ctx.runWithTenant(tS, () => seedDatabase());
      hs.sqlite.prepare("VACUUM INTO ?").run(seededTemplate);
      process.env.VYUHA_SEED_TEMPLATE = seededTemplate;
      templateRates = (hs.sqlite.prepare("SELECT count(*) AS n FROM charge_config").get() as { n: number }).n;
      expect(templateRates).toBeGreaterThan(0);
      for (const [t, v] of [
        [tA, "A"],
        [tB, "B"],
      ] as const) {
        // Seeded through the HANDLE, not the proxies, so a proxy defect fails the named case below.
        const h = port.provision(t);
        h.sqlite.exec("CREATE TABLE zz_marks (v TEXT)");
        h.db.insert(zz).values({ v }).run();
      }
    } finally {
      quiet.mockRestore();
    }
  });

  afterAll(() => {
    ctx.__setCellReaderForTests(null);
    ctx.__resetStoragePortForTests();
  });

  it("1 per-call resolution: each scope reads its own book; sqlite.name follows the tenant", async () => {
    expect(util.types.isProxy(dbmod.db)).toBe(true);
    expect(await ctx.runWithTenant(tA, marks)).toEqual(["A"]);
    expect(await ctx.runWithTenant(tB, marks)).toEqual(["B"]);
    const nA = await ctx.runWithTenant(tA, () => dbmod.sqlite.name);
    const nB = await ctx.runWithTenant(tB, () => dbmod.sqlite.name);
    expect(nA).toBe(path.join(root, "t", "aa", A, "vyuha.sqlite"));
    expect(nB).toBe(path.join(root, "t", "bb", B, "vyuha.sqlite"));
    expect(await ctx.runWithTenant(tA, () => dbmod.sqlite instanceof Database)).toBe(true);
    expect(await ctx.runWithTenant(tB, () => dbmod.tenantDirs().attachments)).toBe(path.join(path.dirname(nB), "attachments"));
  });

  it("v5.0 W3a forget(t): refuses while leased (TENANT_LEASED, handle untouched); idle → closed + dropped, reopened fresh; rate-card set dropped", async () => {
    const fsq = await import("@/lib/platform/storage/file-sqlite");
    const before = port.resolve(tA);
    let refused: unknown = null;
    await port.lease(tA, async () => {
      try {
        port.forget(tA);
      } catch (e) {
        refused = e;
      }
    });
    expect((refused as { code?: string } | null)?.code).toBe("TENANT_LEASED");
    expect(before.sqlite.open).toBe(true);
    const rc = (globalThis as { __vyuhaRateCardsRefreshed?: Set<string> }).__vyuhaRateCardsRefreshed;
    expect(rc?.has(tA)).toBe(true);
    port.forget(tA);
    fsq.forgetRateCardRefresh(tA);
    expect(before.sqlite.open).toBe(false);
    expect(rc?.has(tA)).toBe(false);
    port.forget(tA); // absent: a no-op, never a throw (a purge rerun)
    const after = port.resolve(tA);
    expect(after.sqlite).not.toBe(before.sqlite);
    expect(after.db.select().from(zz).all().map((r) => r.v)).toEqual(["A"]);
    expect(rc?.has(tA)).toBe(true); // the reopen refreshed the rate cards again
  });

  it("2b no request: withRequestTenant / tenantRoute inside runWithTenant use that scope; outside every scope they fail closed", async () => {
    // vitest has no Next request, so headers() throws here exactly as in a job or the snapshot worker.
    expect(await ctx.runWithTenant(tA, () => ctx.withRequestTenant(() => ctx.currentTenant()))).toBe(tA);
    expect(await ctx.runWithTenant(tB, () => ctx.withRequestTenant(() => ctx.currentTenant()))).toBe(tB);
    await expect(ctx.withRequestTenant(() => ctx.currentTenant())).rejects.toMatchObject({ code: "TENANT_MISSING" });
    const route = ctx.tenantRoute(async () => Response.json({ t: ctx.currentTenant() }));
    expect(await (await ctx.runWithTenant(tA, () => route())).json()).toEqual({ t: tA });
    const bare = await route();
    expect(bare.status).toBe(500);
    expect(await bare.json()).toEqual({ error: "TENANT_MISSING" });
  });

  it("2 interleaving: two tenants across setImmediate, 200 random orders, each sees its own book", async () => {
    const seen: string[] = [];
    const order: string[] = [];
    const ticks = async () => {
      for (let n = Math.floor(Math.random() * 4); n > 0; n--) await tick();
    };
    const run = (t: typeof tA, want: string) =>
      ctx.runWithTenant(t, async () => {
        await ticks();
        const first = marks()[0];
        await tick();
        await ticks();
        const second = marks()[0];
        seen.push(`${want}:${first}${second}`);
      });
    for (let i = 0; i < 200; i++) {
      // Randomise which tenant STARTS first (the calls, not the result array) and every tick count.
      const starters: [string, () => Promise<void>][] = [
        ["A", () => run(tA, "A")],
        ["B", () => run(tB, "B")],
      ];
      if (Math.random() < 0.5) starters.reverse();
      order.push(starters[0][0]);
      await Promise.all(starters.map(([, s]) => s()));
    }
    expect(new Set(order).size, "both start orders were exercised").toBe(2);
    expect(seen).toHaveLength(400);
    expect(seen.filter((s) => s !== "A:AA" && s !== "B:BB")).toEqual([]);
  });

  it("3 transaction stickiness: the global db inside tx is the same connection, and rolls back with it", async () => {
    await ctx.runWithTenant(tA, () => {
      expect(() =>
        dbmod.db.transaction((tx) => {
          tx.insert(zz).values({ v: "x" }).run();
          dbmod.db.insert(zz).values({ v: "y" }).run();
          expect(dbmod.sqlite.inTransaction).toBe(true);
          throw new Error("roll back");
        }),
      ).toThrow("roll back");
      expect(dbmod.sqlite.inTransaction).toBe(false);
    });
    expect(await ctx.runWithTenant(tA, marks)).toEqual(["A"]);
    expect(await ctx.runWithTenant(tB, marks)).toEqual(["B"]);
  });

  it("4 out of scope: db, sqlite and tenantDirs() throw TENANT_MISSING — never a default book", () => {
    expect(codeOf(() => dbmod.db.select().from(zz).all())).toBe("TENANT_MISSING");
    expect(codeOf(() => dbmod.sqlite.name)).toBe("TENANT_MISSING");
    expect(codeOf(() => dbmod.tenantDirs())).toBe("TENANT_MISSING");
    expect(codeOf(() => ctx.currentTenant())).toBe("TENANT_MISSING");
  });

  it("4b Object.keys / util.inspect / spread through the proxies never throw, in or out of scope", async () => {
    const probe = () => {
      for (const p of [dbmod.db, dbmod.sqlite] as object[]) {
        expect(Object.keys(p)).toEqual([]);
        expect(typeof util.inspect(p)).toBe("string");
        expect({ ...p }).toEqual({});
      }
    };
    await ctx.runWithTenant(tA, probe);
    probe();
  });

  it("4c the path consts are poisoned on web: every fs call throws, existsSync answers false", () => {
    for (const p of [dbmod.attachmentsDir, dbmod.trashDir, dbmod.vaultKeyFile, dbmod.revocationFile]) {
      expect(p).toContain("\0NO-TENANT");
      expect(() => fs.mkdirSync(p, { recursive: true })).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
      expect(() => fs.readFileSync(p)).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
      expect(fs.existsSync(p)).toBe(false);
    }
  });

  it("5 conflict: request cell B with ALS A throws TENANT_CONFLICT; the cell alone answers B", async () => {
    try {
      ctx.__setCellReaderForTests(() => ({ tenant: tB }));
      expect(ctx.currentTenant()).toBe(B);
      await expect(ctx.runWithTenant(tA, () => ctx.currentTenant())).rejects.toMatchObject({ code: "TENANT_CONFLICT" });
    } finally {
      ctx.__setCellReaderForTests(null);
    }
  });

  it("6 eviction safety (cap 1): a leased handle survives a backup across awaits; idle past the grace, it is evicted", async () => {
    // Settle first: let every idle handle from earlier cases (the seed tenant, …) go, so the counts below
    // are this case's alone.
    clock += 60_000;
    await ctx.runWithTenant(tB, marks);
    const before = port.stats().evicted;
    const backupFile = path.join(tmp, "a-backup.sqlite");
    let leased: import("@/lib/platform/storage/port").TenantHandle | undefined;
    await ctx.runWithTenant(tA, () =>
      port.lease(tA, async (h) => {
        leased = h;
        const p = h.sqlite.backup(backupFile);
        expect(await ctx.runWithTenant(tB, marks)).toEqual(["B"]);
        clock += 60_000; // far past the idle grace — but A is leased
        expect(await ctx.runWithTenant(tB, marks)).toEqual(["B"]);
        expect(h.sqlite.open).toBe(true);
        await p;
      }),
    );
    expect(fs.existsSync(backupFile)).toBe(true);
    expect(port.stats().evicted).toBe(before);
    clock += 60_000;
    expect(await ctx.runWithTenant(tB, marks)).toEqual(["B"]);
    expect(port.stats().evicted).toBe(before + 1);
    expect(leased!.sqlite.open).toBe(false);
    // and A reopens on demand, its book intact — without a second rate-card refresh (review revision 4)
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await ctx.runWithTenant(tA, marks)).toEqual(["A"]);
      expect(port.stats().opened).toBeGreaterThan(2);
      expect(logs.mock.calls.filter((c) => String(c[0]).includes("rate cards"))).toEqual([]);
    } finally {
      logs.mockRestore();
    }
  });

  it("7 first open migrates: one pre-migrate copy, every migration applied, data fixes and rate cards ran", () => {
    const tC = ctx.asTenantId(C);
    const quiet = vi.spyOn(console, "log").mockImplementation(() => {});
    let h;
    try {
      h = port.provision(tC, { template: behindTemplate });
    } finally {
      quiet.mockRestore();
    }
    const applied = (h.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n;
    expect(applied).toBe(TOTAL);
    const backups = fs.readdirSync(h.dirs.backups);
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(new RegExp(`^pre-migrate-\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z-from${TOTAL - 1}\\.sqlite$`));
    expect((h.sqlite.prepare("SELECT count(*) AS n FROM data_fixes").get() as { n: number }).n).toBeGreaterThan(0);
    expect((globalThis as { __vyuhaRateCardsRefreshed?: Set<string> }).__vyuhaRateCardsRefreshed?.has(C)).toBe(true);
    // the refresh RAN: the behind template carries no rate rows, the tenant now has the seeded template's
    const rates = (h.sqlite.prepare("SELECT count(*) AS n FROM charge_config WHERE user_edited = 0").get() as { n: number }).n;
    expect(rates).toBe(templateRates);
  });

  it("7b web open hooks run in the order brokerPurge → migrate → rateCards → dataFixes (F4 B′: the purge precedes the pre-migrate copy)", async () => {
    const { WEB_OPEN_HOOKS } = await import("@/lib/platform/storage/file-sqlite");
    expect(WEB_OPEN_HOOKS.map((h) => h.name)).toEqual(["brokerPurge", "migrate", "rateCards", "dataFixes"]);
  });

  it("8 no implicit create: an unprovisioned id throws and leaves no file", () => {
    const tU = ctx.asTenantId(U);
    expect(codeOf(() => port.resolve(tU))).toBe("TENANT_NOT_PROVISIONED");
    expect(fs.existsSync(path.join(root, "t", "uu"))).toBe(false);
  });

  it("9 id validation: traversal, the default tenant on web and junk are refused", () => {
    for (const bad of ["../x", "..", "AAAAAAAAAAAAAAAAAAAAAAAAAA", "a".repeat(25), "a".repeat(26) + "/", ""]) {
      expect(codeOf(() => ctx.asTenantId(bad)), bad).toBe("TENANT_ID_INVALID");
    }
    expect(codeOf(() => port.resolve(ctx.DEFAULT_TENANT))).toBe("TENANT_ID_INVALID");
    expect(codeOf(() => port.dirs(ctx.DEFAULT_TENANT))).toBe("TENANT_ID_INVALID");
  });

  it("10 drizzle's migrator and runDataFixes accept the proxies; sqlite.close is refused", async () => {
    const { runDataFixes } = await import("@/lib/db/data-fixes");
    await ctx.runWithTenant(tA, () => {
      drizzleMigrate(dbmod.db, { migrationsFolder: MIGRATIONS });
      expect(Array.isArray(runDataFixes(dbmod.sqlite))).toBe(true);
      expect(() => dbmod.sqlite.close()).toThrow(/refused/);
      expect(dbmod.sqlite.open).toBe(true);
    });
  });

  it("11 cost: 100k resolutions of db.select inside a scope", async () => {
    const ms = await ctx.runWithTenant(tA, () => {
      const t0 = performance.now();
      for (let i = 0; i < 100_000; i++) void dbmod.db.select;
      return performance.now() - t0;
    });
    console.info(`[storage-port] 100k db.select resolutions: ${ms.toFixed(1)} ms`);
    // Design budget 150 ms locally; the assertion is 10x that so a slow CI runner never flakes on it.
    expect(ms).toBeLessThan(1500);
  });

  it("12 a failed migration closes the file, answers 503 from a cache for 10 minutes, then retries once", async () => {
    const { FilePerTenantStorage, WEB_OPEN_HOOKS } = await import("@/lib/platform/storage/file-sqlite");
    let now = 1_000_000;
    // Captures every connection the port opens, so "closed on failure" is proven on any platform.
    const opened: Database.Database[] = [];
    const capture = { name: "capture", run: (c: Database.Database) => void opened.push(c) };
    const failing = new FilePerTenantStorage({
      root: path.join(tmp, "fail-root"),
      migrationsFolder: brokenFolder,
      now: () => now,
      hooks: [capture, ...WEB_OPEN_HOOKS],
    });
    const tD = ctx.asTenantId("d".repeat(26));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const first = (() => {
        try {
          failing.provision(tD, { template: behindTemplate });
        } catch (e) {
          return e as InstanceType<typeof ctx.TenantMigrationFailedError>;
        }
      })();
      expect(first?.code).toBe("TENANT_MIGRATION_FAILED");
      expect(first?.status).toBe(503);
      expect(opened).toHaveLength(1);
      expect(opened[0].open, "the connection of a failed open must be closed").toBe(false);

      now += 5 * 60_000;
      let again: { code?: string; failedAt?: number } = {};
      try {
        failing.resolve(tD);
      } catch (e) {
        again = e as typeof again;
      }
      expect(again.code).toBe("TENANT_MIGRATION_FAILED");
      expect(again.failedAt, "retried inside the 10-minute window").toBe(first!.failedAt);

      now += 6 * 60_000;
      let retried: { code?: string; failedAt?: number } = {};
      try {
        failing.resolve(tD);
      } catch (e) {
        retried = e as typeof retried;
      }
      expect(retried.code).toBe("TENANT_MIGRATION_FAILED");
      expect(retried.failedAt).toBe(now);
      // one pre-migrate copy per starting version, however many retries
      expect(fs.readdirSync(failing.dirs(tD).backups)).toHaveLength(1);
      const r = ctx.tenantErrorResponse(first);
      expect(r?.status).toBe(503);
      expect(await r?.json()).toEqual({ error: "TENANT_MIGRATION_FAILED" });
    } finally {
      quiet.mockRestore();
      failing.closeAll();
    }
  });

  it("13 tenant header: HMAC over the minute bucket ±1, constant-time; anything else is no tenant", () => {
    const key = "k".repeat(32);
    const now = 1_765_000_000_000;
    const h = ctx.signTenantHeader(tA, key, now);
    expect(ctx.verifyTenantHeader(h, key, now)).toBe(A);
    expect(ctx.verifyTenantHeader(h, key, now + 60_000)).toBe(A);
    expect(ctx.verifyTenantHeader(h, key, now + 3 * 60_000)).toBeNull();
    expect(ctx.verifyTenantHeader(h, "other-key", now)).toBeNull();
    expect(ctx.verifyTenantHeader(`${B}.${h.split(".")[1]}`, key, now)).toBeNull();
    expect(ctx.verifyTenantHeader(A, key, now)).toBeNull();
    expect(ctx.verifyTenantHeader(null, key, now)).toBeNull();
    expect(ctx.verifyTenantHeader(`default.${h.split(".")[1]}`, key, now)).toBeNull();
  });

  it("14 scripts/web-migrate-all.mjs migrates every tenant with the launcher's own routine", async () => {
    const wmRoot = path.join(tmp, "wm-root");
    const { FilePerTenantStorage } = await import("@/lib/platform/storage/file-sqlite");
    const raw = new FilePerTenantStorage({ root: wmRoot, hooks: [] });
    const tE = ctx.asTenantId("e".repeat(26));
    raw.provision(tE, { template: behindTemplate });
    raw.closeAll();
    const { migrateAllTenants } = await import("../scripts/web-migrate-all.mjs");
    const log = vi.fn();
    const r1 = await migrateAllTenants({ root: wmRoot, migrationsDir: MIGRATIONS, log });
    expect(r1).toEqual({ migrated: 1, current: 0, failed: [] });
    const file = raw.fileOf(tE);
    const s = new Database(file, { readonly: true });
    expect((s.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n).toBe(TOTAL);
    s.close();
    expect(fs.readdirSync(path.join(path.dirname(file), "backups")).filter((f) => f.startsWith("pre-migrate-"))).toHaveLength(1);
    const r2 = await migrateAllTenants({ root: wmRoot, migrationsDir: MIGRATIONS, log });
    expect(r2).toEqual({ migrated: 0, current: 1, failed: [] });
  });

  it("14b web-migrate-all fails closed on a missing or non-directory root (never \"0 migrated\")", async () => {
    const { migrateAllTenants } = await import("../scripts/web-migrate-all.mjs");
    const log = vi.fn();
    await expect(migrateAllTenants({ root: path.join(tmp, "no-such-root"), migrationsDir: MIGRATIONS, log })).rejects.toThrow(
      /not a directory/,
    );
    const asFile = path.join(tmp, "root-is-a-file");
    fs.writeFileSync(asFile, "");
    await expect(migrateAllTenants({ root: asFile, migrationsDir: MIGRATIONS, log })).rejects.toThrow(/not a directory/);
  });

  it("15 web without VYUHA_SEED_TEMPLATE: the open fails closed (503 cache) and the tenant is NOT marked refreshed", async () => {
    const { FilePerTenantStorage } = await import("@/lib/platform/storage/file-sqlite");
    const noTpl = new FilePerTenantStorage({ root: path.join(tmp, "notpl-root"), migrationsFolder: MIGRATIONS });
    const tG = ctx.asTenantId("g".repeat(26));
    const saved = process.env.VYUHA_SEED_TEMPLATE;
    delete process.env.VYUHA_SEED_TEMPLATE;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(codeOf(() => noTpl.provision(tG, { template }))).toBe("TENANT_MIGRATION_FAILED");
      expect(codeOf(() => noTpl.resolve(tG))).toBe("TENANT_MIGRATION_FAILED");
      expect((globalThis as { __vyuhaRateCardsRefreshed?: Set<string> }).__vyuhaRateCardsRefreshed?.has(tG)).toBe(false);
      expect(noTpl.stats().open).toBe(0);
    } finally {
      process.env.VYUHA_SEED_TEMPLATE = saved;
      quiet.mockRestore();
      noTpl.closeAll();
    }
  });
});

// -------------------------------------------------------------------------------------------------
describe("open hooks never import @/lib/db (review revision 3)", () => {
  // Walks the static import graph of every module an open hook lives in or imports, from source:
  // a hook runs DURING the open of lib/db's connection, so reaching lib/db/index.ts would recurse
  // into a half-built module (and on web, into a resolver with no handle yet).
  const repo = process.cwd();
  const resolveSpec = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith("@/")) base = path.join(repo, spec.slice(2));
    else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
    else return null; // a package
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.js`, path.join(base, "index.ts")]) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
    }
    throw new Error(`unresolved import ${spec} in ${from}`);
  };
  const importsOf = (file: string): string[] => {
    const src = fs.readFileSync(file, "utf8");
    const out: string[] = [];
    for (const m of src.matchAll(/^\s*(import|export)\s+(type\s+)?[^;]*?from\s+["']([^"']+)["']/gm)) if (!m[2]) out.push(m[3]);
    for (const m of src.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1]);
    for (const m of src.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]);
    return out;
  };

  it("no module reachable from the hooks (file-sqlite.ts, data-fixes.ts, rate-card-refresh.mjs, …) is lib/db/index.ts", () => {
    const dbIndex = path.join(repo, "lib", "db", "index.ts");
    const starts = [
      path.join(repo, "lib", "platform", "storage", "file-sqlite.ts"),
      path.join(repo, "lib", "db", "data-fixes.ts"),
      path.join(repo, "scripts", "rate-card-refresh.mjs"),
    ];
    const seen = new Map<string, string>(); // file -> who imported it
    const queue: [string, string][] = starts.map((f) => [f, "<start>"]);
    const bad: string[] = [];
    while (queue.length) {
      const [file, via] = queue.shift()!;
      if (seen.has(file)) continue;
      seen.set(file, via);
      for (const spec of importsOf(file)) {
        const to = resolveSpec(file, spec);
        if (!to) continue;
        if (to === dbIndex) bad.push(`${path.relative(repo, file)} imports ${spec}`);
        else queue.push([to, file]);
      }
    }
    expect(seen.size, "the walk reached the hook modules and their imports").toBeGreaterThan(10);
    expect([...seen.keys()].map((f) => path.relative(repo, f).replace(/\\/g, "/"))).toContain("lib/queries/risk-cap.ts");
    expect(bad).toEqual([]);
  });
});

describe("v5.0 W3a — HandleCache.forget and the desktop refusal (D101 purge)", () => {
  it("absent / leased (nothing touched) / closed; the desktop port never forgets its one book", async () => {
    const { HandleCache } = await import("@/lib/platform/storage/handle-cache");
    const closed: string[] = [];
    const c = new HandleCache({ cap: 8, idleGraceMs: 0, now: () => 0, close: (h) => closed.push(h.tenant) });
    const t = "c".repeat(26) as import("@/lib/platform/storage/port").TenantId;
    expect(c.forget(t)).toBe("absent");
    c.add({ tenant: t } as unknown as import("@/lib/platform/storage/port").TenantHandle);
    c.acquire(t);
    expect(c.forget(t)).toBe("leased");
    expect(closed).toEqual([]);
    expect(c.get(t)).toBeDefined();
    c.release(t);
    expect(c.forget(t)).toBe("closed");
    expect(closed).toEqual([t]);
    expect(c.get(t)).toBeUndefined();
    const { SingleFileStorage } = await import("@/lib/platform/storage/file-sqlite");
    expect(() => new SingleFileStorage({ dbFile: path.join(os.tmpdir(), "never-opened.sqlite") }).forget()).toThrow(/never forgotten/);
  });
});
