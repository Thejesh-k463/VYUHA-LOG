// v5.0 W1 (B-PORT) — migrate EVERY web tenant's book before the web service starts
// (review R1 revision 3). The service unit runs this first; the storage port's open hook
// (lib/platform/storage/file-sqlite.ts, migrateHook) is only the safety net.
//
//   node scripts/web-migrate-all.mjs
//     VYUHA_TENANT_ROOT     required — <root>/t/<id[0..1]>/<id>/vyuha.sqlite per tenant
//     VYUHA_MIGRATIONS_DIR  the drizzle folder (default ./drizzle, relative to the cwd)
//
// The per-file routine is scripts/desktop-server.mjs's own `migrateWithBackup` (the connection's
// async backup() API, pending-only, newest 10 kept), imported in library mode — one routine for
// both editions. Data fixes and the rate-card refresh are NOT run here: they are TypeScript /
// per-process steps the open hooks run on the first open of each tenant.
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
if (invoked) {
  const r = await migrateAllTenants({
    root: process.env.VYUHA_TENANT_ROOT,
    migrationsDir: process.env.VYUHA_MIGRATIONS_DIR || "./drizzle",
  });
  process.exitCode = r.failed.length ? 1 : 0;
}
