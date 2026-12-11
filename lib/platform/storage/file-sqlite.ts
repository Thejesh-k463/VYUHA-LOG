/**
 * v5.0 W1 (B-PORT) — the two storage adapters, the open hooks and the `storagePort()` registry
 * (design R1 §1.1, review R1 revisions 3 and 4).
 *
 *   SingleFileStorage    desktop: one book at VYUHA_DB_PATH, byte-identical to v4.x lib/db/index.ts.
 *                        Hooks = [dataFixes] only — scripts/desktop-server.mjs migrates and refreshes
 *                        the rate cards at boot, `npm run db:migrate` in dev.
 *   FilePerTenantStorage web: one file per tenant under VYUHA_TENANT_ROOT, a handle LRU
 *                        (./handle-cache.ts). Hooks in order brokerPurge → migrate → rateCards →
 *                        dataFixes (F4 B′ puts the PLATFORM D48 purge first, before the pre-migrate
 *                        copy; the rest is desktop parity). `scripts/web-migrate-all.mjs` migrates every tenant BEFORE the web
 *                        service starts; the migrate hook is the safety net: a failure closes the
 *                        connection and is cached per tenant for 10 minutes (503
 *                        TENANT_MIGRATION_FAILED, no retry loop).
 *
 * Hooks receive the connection and never import `@/lib/db`.
 * No new process.cwd() join: the desktop data-dir join is MOVED here from lib/db/index.ts, and the
 * migrations folder defaults to the same relative "./drizzle" literal lib/db/migrate.ts uses.
 */
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import path from "node:path";
import * as schema from "@/lib/db/schema";
import { runDataFixes } from "@/lib/db/data-fixes";
import { todayIstIso } from "@/lib/domain/trading-day";
import { edition } from "@/lib/platform/edition";
// Static on purpose (review revision 4): the standalone tracer must see it.
import { refreshRateCards } from "../../../scripts/rate-card-refresh.mjs";
import { purgeBrokerConnections } from "./broker-purge";
import { HandleCache } from "./handle-cache";
import {
  DEFAULT_TENANT,
  TenantIdError,
  TenantLeasedError,
  TenantMigrationFailedError,
  TenantNotProvisionedError,
  blobDirsFor,
  isTenantId,
  type BlobDirs,
  type MachineFiles,
  type OpenHook,
  type OpenHookContext,
  type StoragePort,
  type StoragePortStats,
  type TenantHandle,
  type TenantId,
} from "./port";

const dirsOf = (dbFile: string): BlobDirs => blobDirsFor(dbFile, path.join, path.dirname);

/** Open a SQLite file with the app's pragmas. ONE function for both editions, so the order cannot drift. */
export function openSqliteFile(file: string, opts: { mustExist?: boolean } = {}): Database.Database {
  const conn = opts.mustExist ? new Database(file, { fileMustExist: true }) : new Database(file);
  // busy_timeout MUST be set before any pragma that takes a write lock.
  //
  // `next build` collects page data with several worker PROCESSES, and every
  // route that reaches a query opens this file in each of them. Without a
  // timeout the second worker to arrive fails instantly with SQLITE_BUSY
  // rather than waiting the few milliseconds the first one needs — which is
  // exactly how the macOS build broke while Linux passed on timing luck.
  // Setting WAL is itself a locking operation, so ordering matters here.
  //
  // It protects the shipped app too: the desktop sidecar and any second
  // process touching the same journal now queue instead of erroring.
  conn.pragma("busy_timeout = 10000");
  // journal_mode is a property of the FILE, not the connection: once any
  // connection has set WAL it persists in the database header, across other
  // connections and across restarts. So a racing process does not need to set
  // it — and must not die trying.
  //
  // busy_timeout alone does not cover this. Changing the journal mode needs a
  // brief exclusive lock and returns SQLITE_BUSY *immediately* rather than
  // waiting, which is why raising the timeout did not fix the macOS build:
  // `next build` collects page data with several worker processes, each
  // importing lib/db and racing to set WAL on the same fresh file.
  try {
    conn.pragma("journal_mode = WAL");
  } catch {
    /* another connection got there first — the file is already in WAL */
  }
  conn.pragma("foreign_keys = ON");
  return conn;
}

/**
 * One-shot row rewrites SQL cannot express (lib/db/data-fixes.ts), run once per open. Runs on the
 * connection the app actually serves from, so the desktop shell — which migrates from a plain .mjs
 * that cannot import TypeScript — gets them. Idempotent, and a silent no-op until migration 0059 has
 * created the ledger. A failure is logged, not thrown: the marker is written in the fix's own
 * transaction, so a failed fix simply runs again next open, and the journal must still open.
 */
export const dataFixesHook: OpenHook = {
  name: "dataFixes",
  run(conn) {
    try {
      // One line per fix that actually rewrote something, so an upgrade says
      // what it repaired; silent on a clean journal (every count 0) and silent
      // on every open after the first, when the marker exists.
      for (const r of runDataFixes(conn)) {
        if (r.applied && r.rekeyed > 0) console.log(`[vyuha] data fix ${r.name}: ${r.rekeyed} row(s) rewritten`);
      }
    } catch (e) {
      console.warn("[vyuha] data fixes skipped:", e instanceof Error ? e.message : e);
    }
  },
};

/** Pending = the journal lists more migrations than `__drizzle_migrations` records (desktop-server.mjs's rule). */
export function pendingMigrations(conn: Database.Database, migrationsFolder: string): { applied: number; total: number } {
  const journal = JSON.parse(fs.readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as {
    entries: unknown[];
  };
  let applied = 0;
  try {
    applied = (conn.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n;
  } catch {
    applied = 0; // fresh database — everything is pending
  }
  return { applied, total: journal.entries.length };
}

/**
 * Web safety net. When a migration is pending: a pre-migrate copy with VACUUM INTO (sync and WAL-correct;
 * the target is a BOUND parameter, the stamp has milliseconds), then migrate. At most one copy per
 * starting schema version (`-from<applied>`), and never a pruning pass here — a retried failure must not
 * rotate real backups away. Throws on failure; the adapter closes the connection and caches the failure.
 */
export const migrateHook: OpenHook = {
  name: "migrate",
  run(conn, ctx) {
    const { applied, total } = pendingMigrations(conn, ctx.migrationsFolder);
    if (total <= applied) return;
    fs.mkdirSync(ctx.dirs.backups, { recursive: true });
    const suffix = `-from${applied}.sqlite`;
    const have = fs.readdirSync(ctx.dirs.backups).some((f) => f.startsWith("pre-migrate-") && f.endsWith(suffix));
    if (!have) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      conn.prepare("VACUUM INTO ?").run(path.join(ctx.dirs.backups, `pre-migrate-${stamp}${suffix}`));
    }
    migrate(drizzle(conn), { migrationsFolder: ctx.migrationsFolder });
  },
};

const rcg = globalThis as unknown as { __vyuhaRateCardsRefreshed?: Set<TenantId> };

/**
 * Invariant 3: each tenant's charge_config gets the shipped rate cards, once per tenant per process.
 * The "refreshed" set lives on globalThis OUTSIDE the handle cache, so evict + reopen does not refresh
 * again; a tenant enters it only after a refresh that RAN. Template = VYUHA_SEED_TEMPLATE: absent or
 * missing on web is a deployment defect, so the hook THROWS and the open fails closed into the
 * 10-minute failure cache (503) — a book is never served on unrefreshed rates silently. A throw from
 * the refresh itself is logged (desktop parity) and retried on the next open.
 */
export const rateCardsHook: OpenHook = {
  name: "rateCards",
  run(conn, ctx) {
    const done = (rcg.__vyuhaRateCardsRefreshed ??= new Set<TenantId>());
    if (done.has(ctx.tenant)) return;
    const template = process.env.VYUHA_SEED_TEMPLATE;
    if (!template || !fs.existsSync(template)) {
      throw new Error("VYUHA_SEED_TEMPLATE is not set or missing — rate cards cannot be refreshed (invariant 3).");
    }
    try {
      refreshRateCards(conn, template);
      done.add(ctx.tenant);
    } catch (e) {
      console.error("[vyuha] rate-card refresh failed (journal and schema untouched):", e instanceof Error ? e.message : e);
    }
  },
};

/** v5.0 W3a (D101 purge, R2-REVIEW revision 3): drop `t` from the rate-card "refreshed" set, so a re-joined book is refreshed again. */
export function forgetRateCardRefresh(t: TenantId): void {
  rcg.__vyuhaRateCardsRefreshed?.delete(t);
}

/**
 * v5.0 F4 (B′) — PLATFORM D48 "the web tier never holds broker credentials": delete every broker_connections row
 * (./broker-purge.ts) before anything copies the file. FIRST, because the migrate hook's VACUUM INTO would
 * otherwise carry the rows into backups/pre-migrate-*. A throw fails the open closed (503 cache).
 */
export const brokerPurgeHook: OpenHook = {
  name: "brokerPurge",
  run(conn) {
    const { deleted } = purgeBrokerConnections(conn);
    if (deleted > 0) console.warn(`[vyuha] broker purge: ${deleted} broker connection row(s) removed — the web edition holds no broker credentials (PLATFORM D48).`);
  },
};

/**
 * The web open order: brokerPurge FIRST (F4 B′ — deviates from review R1 revision 3, which had migrate first),
 * then desktop parity (desktop-server migrates, then refreshes rate cards, then lib/db runs the fixes).
 */
export const WEB_OPEN_HOOKS: readonly OpenHook[] = [brokerPurgeHook, migrateHook, rateCardsHook, dataFixesHook];

function runHooks(conn: Database.Database, hooks: readonly OpenHook[], ctx: OpenHookContext): void {
  for (const h of hooks) h.run(conn, ctx);
}

// ---------------------------------------------------------------------------------------------
// Desktop

// The desktop connection's ONLY process slot (was lib/db/index.ts `globalForDb`).
const desktopSlot = globalThis as unknown as { __vyuhaSqlite?: Database.Database };

export class SingleFileStorage implements StoragePort {
  readonly kind = "single-file" as const;
  readonly dbFile: string;
  readonly migrationsFolder: string;
  private handle: TenantHandle | undefined;
  private readonly useGlobalCache: boolean;
  private opened = 0;

  constructor(opts: { dbFile?: string } = {}) {
    if (opts.dbFile) {
      this.dbFile = opts.dbFile;
      this.useGlobalCache = false;
    } else {
      // Resolve <project>/data/vyuha.sqlite and ensure the directory exists (moved from lib/db/index.ts).
      const dataDir = path.join(process.cwd(), "data");
      if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
      this.dbFile = process.env.VYUHA_DB_PATH ?? path.join(dataDir, "vyuha.sqlite");
      this.useGlobalCache = true;
    }
    this.migrationsFolder = process.env.VYUHA_MIGRATIONS_DIR ?? "./drizzle";
  }

  private only(t: TenantId): void {
    if (t !== DEFAULT_TENANT) throw new TenantIdError('The desktop edition has exactly one book (tenant "default").');
  }

  resolve(t: TenantId): TenantHandle {
    this.only(t);
    if (this.handle) return this.handle;
    // Cache the connection across Next.js dev hot-reloads to avoid leaking handles. The slot name is
    // pinned: tests delete it, reset modules and re-import lib/db to force a fresh open.
    const g = desktopSlot;
    const cached = this.useGlobalCache ? g.__vyuhaSqlite : undefined;
    const sqlite =
      cached ??
      (() => {
        const conn = openSqliteFile(this.dbFile);
        this.opened++;
        runHooks(conn, [dataFixesHook], { tenant: t, dirs: dirsOf(this.dbFile), migrationsFolder: this.migrationsFolder });
        return conn;
      })();
    if (this.useGlobalCache && process.env.NODE_ENV !== "production") g.__vyuhaSqlite = sqlite;
    this.handle = { tenant: t, dbFile: this.dbFile, sqlite, db: drizzle(sqlite, { schema }), dirs: dirsOf(this.dbFile) };
    return this.handle;
  }

  lease<T>(t: TenantId, fn: (h: TenantHandle) => Promise<T>): Promise<T> {
    try {
      return fn(this.resolve(t));
    } catch (e) {
      return Promise.reject(e);
    }
  }

  dirs(t: TenantId): BlobDirs {
    this.only(t);
    return dirsOf(this.dbFile);
  }

  machineFiles(): MachineFiles {
    // The signed revocation list the desktop shell caches during its launch version check.
    return { revocation: path.join(path.dirname(this.dbFile), "revocations.json") };
  }

  provision(): TenantHandle {
    throw new Error("The desktop edition has exactly one book; nothing to provision.");
  }

  forget(): void {
    throw new Error("The desktop edition has exactly one book; it is never forgotten (D101 is web only).");
  }

  closeAll(): void {
    const h = this.handle;
    this.handle = undefined;
    if (!h) return;
    if (this.useGlobalCache && desktopSlot.__vyuhaSqlite === h.sqlite) delete desktopSlot.__vyuhaSqlite;
    try {
      h.sqlite.close();
    } catch {
      /* already closed */
    }
  }

  stats(): StoragePortStats {
    return { open: this.handle ? 1 : 0, leased: 0, evicted: 0, opened: this.opened };
  }
}

// ---------------------------------------------------------------------------------------------
// Web

export interface FilePerTenantOptions {
  root: string;
  migrationsFolder?: string;
  /** soft cap on open handles (VYUHA_TENANT_HANDLES, default 64 — placeholder until measured) */
  cap?: number;
  /** a handle used within this many ms is never evicted (VYUHA_TENANT_IDLE_MS, default 30 s) */
  idleGraceMs?: number;
  /** how long a failed migration is answered from the cache before one retry (default 10 min) */
  failedRetryMs?: number;
  now?: () => number;
  hooks?: readonly OpenHook[];
  seedTemplate?: string;
}

const FAILED_RETRY_MS = 10 * 60_000;
/** Any open hook can fail the open: the broker-credential purge (F4), the schema upgrade, or the rate cards. */
const OPEN_FAILED_MESSAGE = "This book could not be opened (broker-credential purge, schema upgrade or rate cards); retry later.";

export class FilePerTenantStorage implements StoragePort {
  readonly kind = "file-per-tenant" as const;
  readonly root: string;
  readonly migrationsFolder: string;
  private readonly hooks: readonly OpenHook[];
  private readonly failedRetryMs: number;
  private readonly seedTemplate: string | undefined;
  private now: () => number;
  private readonly cache: HandleCache;
  private readonly failures = new Map<TenantId, { at: number; err: string }>();

  constructor(opts: FilePerTenantOptions) {
    if (!opts.root) throw new Error("FilePerTenantStorage needs a root (VYUHA_TENANT_ROOT).");
    this.root = path.resolve(opts.root);
    this.migrationsFolder = opts.migrationsFolder ?? "./drizzle";
    this.hooks = opts.hooks ?? WEB_OPEN_HOOKS;
    this.failedRetryMs = opts.failedRetryMs ?? FAILED_RETRY_MS;
    this.seedTemplate = opts.seedTemplate;
    this.now = opts.now ?? Date.now;
    this.cache = new HandleCache({
      cap: opts.cap ?? 64,
      idleGraceMs: opts.idleGraceMs ?? 30_000,
      now: () => this.now(),
      close: (h) => h.sqlite.close(),
    });
  }

  /** Tests only: an injected clock for the idle grace and the failure cache. */
  __setClockForTests(now: () => number): void {
    this.now = now;
  }

  /** `<root>/t/<id[0..1]>/<id>/vyuha.sqlite` — only ever for a validated, non-default id. */
  fileOf(t: TenantId): string {
    if (!isTenantId(t) || t === DEFAULT_TENANT) throw new TenantIdError("The web edition has no default tenant; a real tenant id is required.");
    return path.join(this.root, "t", t.slice(0, 2), t, "vyuha.sqlite");
  }

  resolve(t: TenantId): TenantHandle {
    const hit = this.cache.get(t);
    if (hit) {
      this.cache.evictOver(t);
      return hit;
    }
    const failed = this.failures.get(t);
    if (failed) {
      if (this.now() - failed.at < this.failedRetryMs) {
        throw new TenantMigrationFailedError(OPEN_FAILED_MESSAGE, failed.at, failed.err);
      }
      this.failures.delete(t);
    }
    const file = this.fileOf(t);
    if (!fs.existsSync(file)) throw new TenantNotProvisionedError("No book is provisioned for this tenant.");
    const conn = openSqliteFile(file, { mustExist: true });
    const dirs = dirsOf(file);
    try {
      runHooks(conn, this.hooks, { tenant: t, dirs, migrationsFolder: this.migrationsFolder });
    } catch (e) {
      try {
        conn.close();
      } catch {
        /* already closed */
      }
      const at = this.now();
      const err = e instanceof Error ? e.message : String(e);
      this.failures.set(t, { at, err });
      console.error("[vyuha] tenant open failed in an open hook; answering 503 for 10 minutes:", err);
      throw new TenantMigrationFailedError(OPEN_FAILED_MESSAGE, at, err);
    }
    const handle: TenantHandle = { tenant: t, dbFile: file, sqlite: conn, db: drizzle(conn, { schema }), dirs };
    this.cache.add(handle);
    this.cache.evictOver(t);
    return handle;
  }

  async lease<T>(t: TenantId, fn: (h: TenantHandle) => Promise<T>): Promise<T> {
    const h = this.resolve(t);
    this.cache.acquire(t);
    try {
      return await fn(h);
    } finally {
      this.cache.release(t);
    }
  }

  dirs(t: TenantId): BlobDirs {
    return dirsOf(this.fileOf(t));
  }

  machineFiles(): MachineFiles {
    return { revocation: null };
  }

  /** Create the tenant's file from the seed template (control plane, W3a). Refuses an existing book. */
  provision(t: TenantId, opts: { template?: string } = {}): TenantHandle {
    const file = this.fileOf(t);
    if (fs.existsSync(file)) throw new Error("This tenant is already provisioned.");
    const template = opts.template ?? this.seedTemplate ?? process.env.VYUHA_SEED_TEMPLATE;
    if (!template || !fs.existsSync(template)) throw new Error("provision needs a seed template (VYUHA_SEED_TEMPLATE).");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.provisioning`;
    fs.rmSync(tmp, { force: true });
    // VACUUM INTO from a read-only connection: WAL-correct even if the template is open elsewhere.
    const src = new Database(template, { readonly: true, fileMustExist: true });
    try {
      src.prepare("VACUUM INTO ?").run(tmp);
    } finally {
      src.close();
    }
    // The clean template ships a 1970-01-01 sentinel go-live: this book starts today
    // (scripts/desktop-server.mjs's first-run stamp).
    const s = new Database(tmp);
    try {
      const today = todayIstIso();
      const r = s.prepare("UPDATE settings SET go_live_date = ? WHERE go_live_date = '1970-01-01'").run(today);
      if (r.changes > 0) s.prepare("UPDATE capital_snapshots SET as_of_date = ? WHERE as_of_date = '1970-01-01'").run(today);
    } catch {
      /* a template without settings rows: nothing to stamp */
    } finally {
      s.close();
    }
    // F4 B′ — PLATFORM D48: a mis-set template must not land broker rows in a new book. Outside the stamp's
    // try/catch on purpose: a throwing purge fails the provision (the tmp is never renamed), never open.
    const p = new Database(tmp);
    try {
      purgeBrokerConnections(p);
    } finally {
      p.close();
    }
    fs.renameSync(tmp, file);
    return this.resolve(t);
  }

  /** D101 purge: refuse while leased, else close + drop the handle and the migration-failed entry. */
  forget(t: TenantId): void {
    if (this.cache.forget(t) === "leased") {
      throw new TenantLeasedError("This book is in use (a request or a job holds it); retry on the next tick.");
    }
    this.failures.delete(t);
  }

  closeAll(): void {
    this.cache.closeAll();
  }

  stats(): StoragePortStats {
    return this.cache.stats();
  }
}

// ---------------------------------------------------------------------------------------------
// Registry

// Desktop: module-scoped, NOT on globalThis — the connection's only process slot is
// globalThis.__vyuhaSqlite (tests delete it and reset modules to force a fresh open).
let desktopPort: SingleFileStorage | undefined;
const pg = globalThis as unknown as { __vyuhaStoragePort?: FilePerTenantStorage };

function intEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer, got ${JSON.stringify(raw)}`);
  return n;
}

/** The process's storage port, chosen once from edition(). */
export function storagePort(): StoragePort {
  if (edition() === "desktop") return (desktopPort ??= new SingleFileStorage());
  return (pg.__vyuhaStoragePort ??= new FilePerTenantStorage({
    root: process.env.VYUHA_TENANT_ROOT ?? "",
    migrationsFolder: process.env.VYUHA_MIGRATIONS_DIR,
    cap: intEnv("VYUHA_TENANT_HANDLES"),
    idleGraceMs: intEnv("VYUHA_TENANT_IDLE_MS"),
  }));
}

/** Tests only: close and forget the process port (and the rate-card "refreshed" set). */
export function __resetStoragePortForTests(): void {
  pg.__vyuhaStoragePort?.closeAll();
  delete pg.__vyuhaStoragePort;
  desktopPort?.closeAll();
  desktopPort = undefined;
  rcg.__vyuhaRateCardsRefreshed?.clear();
}
