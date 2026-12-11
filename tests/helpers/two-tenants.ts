import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tradeRow } from "./temp-db";

/**
 * v5.0 W1 (lane B-LEAK) — TWO tenant books in ONE process, both with account id 1.
 *
 * The web edition serves many users from one Node process, one SQLite file per user
 * (R1-TENANCY-DESIGN §1, §5.1). Account ids are per FILE, so two users both own
 * account 1: every cache keyed by account id alone is a cross-user leak. The four
 * `tests/tenant-leak-*.test.ts` files open two such books with this helper and assert
 * that nothing written or computed for A is ever observed by B, and the reverse.
 *
 * RULES (the same as tests/helpers/temp-db.ts, for the same reason):
 *   - `openTwoTenants()` must run BEFORE the first `import("@/lib/db")` anywhere in the
 *     file's module graph: it sets VYUHA_EDITION=web + the tenant root first, and the
 *     edition and port are memoised per process (globalThis) once read. Callers import
 *     every lib module DYNAMICALLY, after this resolves.
 *   - ONE call per file (vitest gives one module registry per file; the port is cached).
 *   - `cleanup()` closes every handle BEFORE deleting the root (Windows will not delete
 *     an open SQLite file) and restores every env var it touched.
 *
 * COST (AGENTS "Testing"): the template is migrated ONCE per file with a raw
 * better-sqlite3 connection (no lib/db), then copied into both tenant files by the
 * port's `provision()`; seeding runs once per tenant inside its own scope.
 *
 * This is the ONLY file that names B-PORT's API, so a rename there is a one-file edit
 * here — the leak files use only `a.run` / `b.run` / `dirs` / `port`.
 */

// B-PORT's final export list (lib/platform/storage/tenant-context.ts header): tenant-context re-exports
// asTenantId / storagePort / the types, so it is the one module this helper names.
type CtxMod = typeof import("@/lib/platform/storage/tenant-context");
export type TenantId = import("@/lib/platform/storage/tenant-context").TenantId;
export type BlobDirs = import("@/lib/platform/storage/tenant-context").BlobDirs;
export type StoragePort = import("@/lib/platform/storage/tenant-context").StoragePort;

export interface TenantBook {
  id: TenantId;
  /** The tenant's own SQLite file, as the port opened it. */
  dbPath: string;
  dirs: BlobDirs;
  /** = runWithTenant(id, fn) — every lib call of a case runs inside one of these. */
  run<T>(fn: () => T | Promise<T>): Promise<T>;
}

export interface TwoTenants {
  a: TenantBook;
  b: TenantBook;
  port: StoragePort;
  /** The tenant-context module, for fail-closed cases (currentTenant outside any scope). */
  ctx: CtxMod;
  root: string;
  cleanup(): void;
}

/** Two valid ids (`^[a-z2-7]{26}$`, the shape asTenantId accepts for web). */
export const TENANT_A_RAW = "a".repeat(26);
export const TENANT_B_RAW = "b".repeat(26);
const ENV_KEYS = [
  "VYUHA_EDITION",
  "VYUHA_TENANT_ROOT",
  "VYUHA_TENANT_HEADER_KEY",
  "VYUHA_SEED_TEMPLATE",
  "VYUHA_MIGRATIONS_DIR",
  "VYUHA_DB_PATH",
  "VYUHA_VAULT_PROVIDER",
] as const;

/**
 * Web edition, one temp root, two PROVISIONED tenant files, both seeded with
 * `seedDatabase()` inside their own scope, so BOTH have account id 1.
 * Must be the first lib/db import in the file and one call per file.
 */
export async function openTwoTenants(
  label: string,
  opts: {
    handles?: number;
    /**
     * v5.0 W2 (C-SEAM): a working web vault — sets a random 32-byte VYUHA_SERVER_KEK and
     * VYUHA_KEK_SOURCE=env-dev-standin (the PLATFORM D99 gate), both RESTORED by `cleanup()`.
     * Opt-in: tests/tenant-leak-secrets.test.ts sets and re-pins its own KEK, and an unconditional
     * set here would wrap its DEKs under a different key.
     */
    vault?: boolean;
  } = {},
): Promise<TwoTenants> {
  const saved = new Map<string, string | undefined>(ENV_KEYS.map((k) => [k, process.env[k]]));
  if (opts.handles !== undefined) saved.set("VYUHA_TENANT_HANDLES", process.env.VYUHA_TENANT_HANDLES);
  if (opts.vault) {
    saved.set("VYUHA_SERVER_KEK", process.env.VYUHA_SERVER_KEK);
    saved.set("VYUHA_KEK_SOURCE", process.env.VYUHA_KEK_SOURCE);
    process.env.VYUHA_SERVER_KEK = crypto.randomBytes(32).toString("hex");
    process.env.VYUHA_KEK_SOURCE = "env-dev-standin";
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), `vyuha-2t-${label}-`));
  const template = path.join(root, "seed-template.sqlite");
  const migrationsFolder = path.resolve("drizzle");

  // 1. The template: migrated once, by a raw connection — never through lib/db.
  {
    const { default: Database } = await import("better-sqlite3");
    const { drizzle } = await import("drizzle-orm/better-sqlite3");
    const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
    const conn = new Database(template);
    try {
      conn.pragma("journal_mode = DELETE");
      migrate(drizzle(conn), { migrationsFolder });
    } finally {
      conn.close();
    }
  }

  // 2. The web edition's environment, BEFORE any lib import.
  process.env.VYUHA_EDITION = "web";
  process.env.VYUHA_TENANT_ROOT = path.join(root, "tenants");
  process.env.VYUHA_TENANT_HEADER_KEY = crypto.randomBytes(32).toString("hex");
  process.env.VYUHA_SEED_TEMPLATE = template;
  process.env.VYUHA_MIGRATIONS_DIR = migrationsFolder;
  // The vault's KDF wrap on every OS (no PowerShell per call) — the suite's convention.
  process.env.VYUHA_VAULT_PROVIDER = "machine";
  // A web process has no single book path; a stray value must not be what the port reads.
  delete process.env.VYUHA_DB_PATH;
  if (opts.handles !== undefined) process.env.VYUHA_TENANT_HANDLES = String(opts.handles);
  fs.mkdirSync(process.env.VYUHA_TENANT_ROOT, { recursive: true });

  const ctx: CtxMod = await import("@/lib/platform/storage/tenant-context");
  const port = ctx.storagePort();
  if (port.kind !== "file-per-tenant") {
    throw new Error(`two-tenants: expected the web port (file-per-tenant), got ${port.kind} — was lib/platform imported before openTwoTenants()?`);
  }

  const book = (raw: string): TenantBook => {
    const id = ctx.asTenantId(raw);
    const h = port.provision(id);
    return {
      id,
      dbPath: h.dbFile,
      dirs: port.dirs(id),
      run: <T>(fn: () => T | Promise<T>) => ctx.runWithTenant(id, fn),
    };
  };
  const a = book(TENANT_A_RAW);
  const b = book(TENANT_B_RAW);
  if (path.resolve(a.dbPath) === path.resolve(b.dbPath)) throw new Error("two-tenants: both tenants resolved to ONE file");

  // 3. Seed each book in its own scope — the canonical first-run rows (account 1, settings, rates).
  const { seedDatabase } = await import("@/lib/db/seed-core");
  await a.run(() => seedDatabase());
  await b.run(() => seedDatabase());

  let cleaned = false;
  return {
    a,
    b,
    port,
    ctx,
    root,
    cleanup() {
      if (cleaned) return;
      cleaned = true;
      try {
        // Closes every handle AND forgets the process port (globalThis), so nothing points at the root.
        ctx.__resetStoragePortForTests();
        ctx.__resetEditionForTests();
      } catch {
        /* already closed */
      }
      try {
        // Retries: on Windows a just-closed SQLite file or a finished snapshot-verify worker can hold a
        // handle for a few ms (one root of 2026-12-11's runs was left behind without them).
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      } catch {
        /* a handle a failed case left open; the OS temp sweep reclaims it */
      }
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}

/** The canonical distinct books (R1 §5.1). Same account id 1 in both; nothing else alike. */
export const BOOK = {
  a: { account: "Alpha book", symbol: "TCS", note: "ALPHA-A", netPnl: 1000, apiKey: "key-A", attachment: "a.png" },
  b: { account: "Bravo book", symbol: "INFY", note: "BRAVO-B", netPnl: -500, apiKey: "key-B", attachment: "b.png" },
} as const;

export interface SeededIds {
  a: { tradeId: number };
  b: { tradeId: number };
}

/**
 * Writes the two distinct books, each inside its own scope:
 * A = TCS, note "ALPHA-A", realised +1000, OpenAlgo apiKey "key-A";
 * B = INFY, note "BRAVO-B", realised −500, apiKey "key-B". Account 1 is renamed per book.
 * Broker keys are stored PLAINTEXT on purpose (a pre-vault row): the vault sweep case
 * needs plaintext to upgrade, and the live-feed key reads them without a DEK.
 */
export async function seedDistinctBooks(t: TwoTenants): Promise<SeededIds> {
  const { db, schema } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");
  const write = (s: (typeof BOOK)["a"] | (typeof BOOK)["b"]) => () => {
    db.update(schema.accounts).set({ name: s.account }).where(eq(schema.accounts.id, 1)).run();
    const row = db
      .insert(schema.trades)
      .values(
        tradeRow({
          accountId: 1,
          symbol: s.symbol,
          tradingsymbol: s.symbol,
          notes: s.note,
          buyQty: 10,
          avgBuyPrice: 100,
          buyValue: 1000,
          sellQty: 10,
          avgSellPrice: 100 + s.netPnl / 10,
          sellValue: 1000 + s.netPnl,
          buyDate: "2026-11-02",
          sellDate: "2026-11-03",
          grossPnl: s.netPnl,
          netPnl: s.netPnl,
        }) as typeof schema.trades.$inferInsert,
      )
      .returning({ id: schema.trades.id })
      .get();
    db.insert(schema.brokerConnections)
      .values({ accountId: 1, broker: "openalgo", apiKey: s.apiKey, accessToken: "" } as typeof schema.brokerConnections.$inferInsert)
      .run();
    return { tradeId: row.id };
  };
  const a = await t.a.run(write(BOOK.a));
  const b = await t.b.run(write(BOOK.b));
  return { a, b };
}

/** Let every pending macrotask run once — the interleaving point of the concurrency cases. */
export const tick = () => new Promise<void>((r) => setImmediate(r));
