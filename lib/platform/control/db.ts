/**
 * v5.0 W3a (D-CONTROL) — the control-plane SQLite handle (R2 §2.1).
 *
 * Web only. Importing this module opens nothing and reads no env: `controlDb()` opens LAZILY on its
 * first call, and on desktop it throws CONTROL_WEB_ONLY (lib/queries/license.ts imports the control
 * modules statically, because `getEntitlement` is a synchronous `cache(() => …)`). The path comes from
 * VYUHA_CONTROL_DB ONLY — never a process.cwd() join (AGENTS "Desktop build": the standalone tracer
 * pulled the whole project into the bundle for one such join).
 *
 * One process handle on globalThis (dev HMR must not open a second writer). Not tenant data: every row
 * is keyed by tenant, and the handle is registered BENIGN in tests/helpers/tenant-state-registry.w3a/control.ts.
 */
import type Database from "better-sqlite3";
import { edition } from "@/lib/platform/edition";
import { openSqliteFile } from "@/lib/platform/storage/file-sqlite";
import { migrateControl } from "./migrate";

export class ControlPlaneError extends Error {
  constructor(
    readonly code: "CONTROL_WEB_ONLY" | "CONTROL_DB_UNSET",
    message: string,
  ) {
    super(message);
  }
}

const slot = globalThis as unknown as { __vyuhaControlDb?: { file: string; conn: Database.Database } };

/** The control-plane connection (migrated). Throws CONTROL_WEB_ONLY on desktop, CONTROL_DB_UNSET when the env is missing. */
export function controlDb(): Database.Database {
  if (edition() !== "web") {
    throw new ControlPlaneError("CONTROL_WEB_ONLY", "The control plane exists only in the web edition.");
  }
  const file = process.env.VYUHA_CONTROL_DB;
  if (!file) throw new ControlPlaneError("CONTROL_DB_UNSET", "VYUHA_CONTROL_DB is not set — the web edition needs its control plane.");
  const cur = slot.__vyuhaControlDb;
  if (cur && cur.file === file && cur.conn.open) return cur.conn;
  const conn = openSqliteFile(file);
  try {
    migrateControl(conn);
  } catch (e) {
    conn.close();
    throw e;
  }
  slot.__vyuhaControlDb = { file, conn };
  return conn;
}

/** ISO instant, the control plane's one time format. */
export const iso = (d: Date): string => d.toISOString();

/** Tests and shutdown: close and forget the process handle. */
export function closeControlDb(): void {
  const cur = slot.__vyuhaControlDb;
  delete slot.__vyuhaControlDb;
  try {
    cur?.conn.close();
  } catch {
    /* already closed */
  }
}
