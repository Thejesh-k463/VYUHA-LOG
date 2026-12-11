import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * v5.0 W3a (lane D-SCHED) — N tenant books in ONE web process: tests/helpers/two-tenants.ts generalised (that file is
 * not edited). Same rules: call BEFORE the first `import("@/lib/db")` in the file, ONE call per file, import every lib
 * module dynamically afterwards, and `cleanup()` closes every handle before deleting the root and restores the env.
 * Each book is provisioned from one migrated template and seeded (account 1) inside its own scope.
 */
type CtxMod = typeof import("@/lib/platform/storage/tenant-context");
export type TenantId = import("@/lib/platform/storage/tenant-context").TenantId;

export interface NBook {
  id: TenantId;
  dbPath: string;
  run<T>(fn: () => T | Promise<T>): Promise<T>;
}

export interface NTenants {
  books: NBook[];
  ctx: CtxMod;
  root: string;
  cleanup(): void;
}

const ENV_KEYS = [
  "VYUHA_EDITION",
  "VYUHA_TENANT_ROOT",
  "VYUHA_TENANT_HEADER_KEY",
  "VYUHA_SEED_TEMPLATE",
  "VYUHA_MIGRATIONS_DIR",
  "VYUHA_DB_PATH",
  "VYUHA_VAULT_PROVIDER",
] as const;

/** Valid web ids (`^[a-z2-7]{26}$`): "aaa…", "bbb…", "ccc…" … */
export const tenantRaw = (i: number): string => String.fromCharCode(97 + i).repeat(26);

export async function openNTenants(label: string, n: number): Promise<NTenants> {
  if (n < 1 || n > 20) throw new Error("n-tenants: 1..20 books");
  const saved = new Map<string, string | undefined>(ENV_KEYS.map((k) => [k, process.env[k]]));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `vyuha-nt-${label}-`));
  const template = path.join(root, "seed-template.sqlite");
  const migrationsFolder = path.resolve("drizzle");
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
  process.env.VYUHA_EDITION = "web";
  process.env.VYUHA_TENANT_ROOT = path.join(root, "tenants");
  process.env.VYUHA_TENANT_HEADER_KEY = crypto.randomBytes(32).toString("hex");
  process.env.VYUHA_SEED_TEMPLATE = template;
  process.env.VYUHA_MIGRATIONS_DIR = migrationsFolder;
  process.env.VYUHA_VAULT_PROVIDER = "machine";
  delete process.env.VYUHA_DB_PATH;
  fs.mkdirSync(process.env.VYUHA_TENANT_ROOT, { recursive: true });

  const ctx: CtxMod = await import("@/lib/platform/storage/tenant-context");
  const port = ctx.storagePort();
  if (port.kind !== "file-per-tenant") throw new Error(`n-tenants: expected the web port, got ${port.kind}`);
  const books: NBook[] = [];
  for (let i = 0; i < n; i++) {
    const id = ctx.asTenantId(tenantRaw(i));
    const h = port.provision(id);
    books.push({ id, dbPath: h.dbFile, run: <T>(fn: () => T | Promise<T>) => ctx.runWithTenant(id, fn) });
  }
  const { seedDatabase } = await import("@/lib/db/seed-core");
  for (const b of books) await b.run(() => seedDatabase());

  let cleaned = false;
  return {
    books,
    ctx,
    root,
    cleanup() {
      if (cleaned) return;
      cleaned = true;
      try {
        ctx.__resetStoragePortForTests();
        ctx.__resetEditionForTests();
      } catch {
        /* already closed */
      }
      try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      } catch {
        /* the OS temp sweep reclaims it */
      }
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}
