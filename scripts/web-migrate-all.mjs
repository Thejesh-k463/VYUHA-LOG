// v5.0 W1 (B-PORT) — migrate EVERY web tenant's book before the web service starts
// (review R1 revision 3). The service unit runs this first; the storage port's open hook
// (lib/platform/storage/file-sqlite.ts, migrateHook) is only the safety net.
//
//   node scripts/web-migrate-all.mjs [--require-production]
//     --require-production  the unit's flag: refuse unless the production posture holds (productionEnvProblems)
//     VYUHA_TENANT_ROOT    required — <root>/t/<id[0..1]>/<id>/vyuha.sqlite per tenant
//     VYUHA_MIGRATIONS_DIR  the drizzle folder (default ./drizzle, relative to the cwd)
//
// The per-file routine is scripts/desktop-server.mjs's own `migrateWithBackup` (the connection's
// async backup() API, pending-only, newest 10 kept), imported in library mode — one routine for
// both editions. Data fixes and the rate-card refresh are NOT run here: they are TypeScript /
// per-process steps the open hooks run on the first open of each tenant. The PLATFORM D48 broker-row purge
// (F4 B′) IS run here, first, because the backup copy would otherwise carry the rows.
//
// Exit code: 0 when every tenant is current, 1 when any tenant failed (each failure is listed;
// the others are still migrated). A tenant that failed here answers 503 TENANT_MIGRATION_FAILED
// from the app until it is fixed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const TENANT_ID = /^[a-z2-7]{26}$/;

/** Every provisioned tenant file under the root, in a stable order. */
export function tenantFiles(root) {
  const base = path.join(root, "t");
  if (!fs.existsSync(base)) return [];
  const out = [];
  for (const shard of fs.readdirSync(base).sort()) {
    const shardDir = path.join(base, shard);
    if (!fs.statSync(shardDir).isDirectory()) continue;
    for (const id of fs.readdirSync(shardDir).sort()) {
      if (!TENANT_ID.test(id) || id.slice(0, 2) !== shard) continue;
      const file = path.join(shardDir, id, "vyuha.sqlite");
      if (fs.existsSync(file)) out.push({ id, file });
    }
  }
  return out;
}

/**
 * v5.0 F4 (B′) — the SAME three statements as lib/platform/storage/broker-purge.ts (this script cannot import
 * TypeScript): delete EVERY broker_connections row; only when rows went, VACUUM (a deleted cell's bytes stay in
 * the freed page otherwise) and truncate the WAL. tests/broker-rows-web.test.ts case c pins this copy.
 */
export function purgeBrokerConnections(sqlite) {
  const table = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'broker_connections'").get();
  if (!table) return 0;
  const deleted = sqlite.prepare("DELETE FROM broker_connections").run().changes;
  if (deleted === 0) return 0;
  sqlite.exec("VACUUM");
  sqlite.pragma("wal_checkpoint(TRUNCATE)");
  return deleted;
}

export async function migrateAllTenants({ root, migrationsDir, log = console.log }) {
  if (!root) throw new Error("VYUHA_TENANT_ROOT is required.");
  // Fail closed: a typo'd or unmounted root must not read as "0 tenants, all current".
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`VYUHA_TENANT_ROOT is not a directory: ${root}`);
  }
  globalThis[Symbol.for("vyuha.desktop-server.library-only")] = true;
  const { migrateWithBackup } = await import(pathToFileURL(path.join(here, "desktop-server.mjs")).href);
  const { default: Database } = await import("better-sqlite3");
  const result = { migrated: 0, current: 0, failed: [] };
  for (const { id, file } of tenantFiles(root)) {
    let sqlite;
    try {
      sqlite = new Database(file, { fileMustExist: true });
      sqlite.pragma("busy_timeout = 10000");
      // F4 B′ — PLATFORM D48: this script bypasses the port's open hooks, so it purges broker rows itself,
      // BEFORE migrateWithBackup's backup() copy, on every tenant (pending or not).
      purgeBrokerConnections(sqlite);
      const { pending } = await migrateWithBackup(sqlite, {
        migrationsDir,
        backupsDir: path.join(path.dirname(file), "backups"),
        msStamp: true,
        log: () => {},
      });
      if (pending) result.migrated++;
      else result.current++;
    } catch (e) {
      result.failed.push({ id, error: e?.message ?? String(e) });
    } finally {
      if (sqlite) sqlite.close();
    }
  }
  log(`[vyuha] web migrate: ${result.migrated} migrated, ${result.current} current, ${result.failed.length} failed`);
  for (const f of result.failed) log(`[vyuha] web migrate FAILED ${f.id}: ${f.error}`);
  return result;
}

/**
 * v5.0 W3a (D-CONTROL, R2 §2.2) — migrate the CONTROL-PLANE file before the service starts (the app's
 * first `controlDb()` open is the safety net). Pending-only by drizzle's own ledger, so a re-run is a no-op.
 *   VYUHA_CONTROL_DB                required on web — the control-plane SQLite file (created when absent)
 *   VYUHA_CONTROL_MIGRATIONS_DIR    default ./drizzle-control, relative to the cwd
 */
export async function migrateControlDb({ file, migrationsDir, log = console.log }) {
  if (!file) throw new Error("VYUHA_CONTROL_DB is required.");
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const sqlite = new Database(file);
  try {
    sqlite.pragma("busy_timeout = 10000");
    try {
      sqlite.pragma("journal_mode = WAL");
    } catch {
      /* already WAL */
    }
    sqlite.pragma("foreign_keys = ON");
    migrate(drizzle(sqlite), { migrationsFolder: migrationsDir });
    const n = sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get().n;
    log(`[vyuha] control plane: ${n} migration(s) applied`);
    return { applied: n };
  } finally {
    sqlite.close();
  }
}

/**
 * v5.0 W3a FIX-B — the production posture the unit sets, re-checked in the process that inherits it. systemd lets an
 * EnvironmentFile= line override Environment= (RUNBOOK step 4), so a web.env carrying NODE_ENV=development +
 * VYUHA_KEK_SOURCE=env-dev-standin would bring the env stand-in key back. With `--require-production` (passed ONLY by
 * deploy/oracle/vyuha-web.service's ExecStartPre) the script refuses before it opens any database, and the failed
 * ExecStartPre keeps the server from starting. Dev and test runs omit the flag and are unaffected.
 */
export const REQUIRED_PRODUCTION_ENV = Object.freeze({
  NODE_ENV: "production",
  VYUHA_EDITION: "web",
  VYUHA_KEK_SOURCE: "oci-vault",
  VYUHA_REPLICAS: "litestream-oci",
  HOSTNAME: "127.0.0.1",
});
export function productionEnvProblems(env) {
  return Object.entries(REQUIRED_PRODUCTION_ENV)
    .filter(([k, want]) => env[k] !== want)
    .map(([k, want]) => `${k} must be ${want} (got ${env[k] === undefined ? "unset" : JSON.stringify(env[k])})`);
}

// Real paths on both sides: Node realpaths the main module, so a symlinked deploy path must not
// make this script exit 0 having migrated nothing.
const realOrNull = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};
const invoked =
  !!process.argv[1] && realOrNull(path.resolve(process.argv[1])) === realOrNull(fileURLToPath(import.meta.url));
const refused = invoked && process.argv.includes("--require-production") ? productionEnvProblems(process.env) : [];
if (refused.length) {
  for (const p of refused) console.log(`[vyuha] web migrate REFUSED (--require-production): ${p}`);
  console.log("[vyuha] web migrate REFUSED: an EnvironmentFile= overrides the unit's production posture; nothing was opened.");
  process.exitCode = 1;
} else if (invoked) {
  let controlFailed = false;
  try {
    await migrateControlDb({
      file: process.env.VYUHA_CONTROL_DB,
      migrationsDir: process.env.VYUHA_CONTROL_MIGRATIONS_DIR || "./drizzle-control",
    });
  } catch (e) {
    controlFailed = true;
    console.log(`[vyuha] control plane migrate FAILED: ${e?.message ?? String(e)}`);
  }
  const r = await migrateAllTenants({
    root: process.env.VYUHA_TENANT_ROOT,
    migrationsDir: process.env.VYUHA_MIGRATIONS_DIR || "./drizzle",
  });
  process.exitCode = r.failed.length || controlFailed ? 1 : 0;
}
