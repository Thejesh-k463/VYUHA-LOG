/**
 * v5.0 F4 (design B′, LIVE-DESK-RESEARCH/29-V500-BUILD/F4-REVIEW.md) — PLATFORM D48 "the web tier never holds
 * broker credentials" enforced at the SOURCE: every `broker_connections` row is deleted from a web book before
 * anything reads or copies the file. Every row, not only credentialed ones: a redacted row is a dead "connected"
 * row and `auth_json` can carry a client identity; and `api_key` is not always the secret (Dhan keeps its client
 * id there and the token in `access_token`, lib/import/api/dhan.ts:923 / :1071).
 *
 * Deleting is not enough on its own: SQLite leaves a deleted cell's bytes in the freed page (secure_delete is off
 * in this better-sqlite3 build) and in the WAL frames of the DELETE. So, ONLY when rows were deleted, VACUUM
 * rewrites every page and `wal_checkpoint(TRUNCATE)` folds the WAL back and truncates it to zero bytes.
 *
 * Call sites (all web, never the desktop): the `brokerPurge` open hook FIRST in WEB_OPEN_HOOKS (before the
 * migrate hook's pre-migrate VACUUM INTO copy), `FilePerTenantStorage.provision()` on the `.provisioning` tmp
 * before the rename, and `scripts/web-migrate-all.mjs` (which cannot import TypeScript, so it carries the same
 * three statements — tests/broker-rows-web.test.ts case c pins that copy).
 *
 * Raw better-sqlite3 connection; never imports `@/lib/db`. A throw propagates: the open fails closed.
 */
import type Database from "better-sqlite3";

export interface BrokerPurgeResult {
  /** rows deleted (0 = the table is absent or empty; nothing was rewritten) */
  deleted: number;
  /** false only when the WAL could not be truncated (another reader held it); the rows are gone regardless */
  walTruncated: boolean;
}

export function purgeBrokerConnections(conn: Database.Database): BrokerPurgeResult {
  const table = conn.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'broker_connections'").get();
  if (!table) return { deleted: 0, walTruncated: true };
  const deleted = conn.prepare("DELETE FROM broker_connections").run().changes;
  if (deleted === 0) return { deleted: 0, walTruncated: true };
  conn.exec("VACUUM");
  const cp = conn.pragma("wal_checkpoint(TRUNCATE)") as { busy: number; log: number; checkpointed: number }[];
  const walTruncated = !cp[0] || cp[0].busy === 0;
  if (!walTruncated) {
    console.warn("[vyuha] broker purge: rows deleted, but the WAL is held by another reader and was not truncated yet.");
  }
  return { deleted, walTruncated };
}
