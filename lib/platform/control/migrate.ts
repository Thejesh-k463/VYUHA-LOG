/**
 * v5.0 W3a (D-CONTROL) — migrate the control-plane file (R2 §2.2). The SAME pending rule as the tenant
 * books (`pendingMigrations`, lib/platform/storage/file-sqlite.ts): the journal lists more entries than
 * `__drizzle_migrations` records. Run by scripts/web-migrate-all.mjs before start AND on the first
 * `controlDb()` open of a process (the safety net).
 */
import type Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { pendingMigrations } from "@/lib/platform/storage/file-sqlite";

/** Relative like lib/db/migrate.ts's "./drizzle" — never a process.cwd() join (AGENTS "Desktop build"). */
export const DEFAULT_CONTROL_MIGRATIONS = "./drizzle-control";

export function controlMigrationsFolder(): string {
  return process.env.VYUHA_CONTROL_MIGRATIONS_DIR || DEFAULT_CONTROL_MIGRATIONS;
}

/** Applies every pending control migration; returns how many were pending. */
export function migrateControl(conn: Database.Database, folder: string = controlMigrationsFolder()): number {
  const { applied, total } = pendingMigrations(conn, folder);
  if (total <= applied) return 0;
  migrate(drizzle(conn), { migrationsFolder: folder });
  return total - applied;
}
