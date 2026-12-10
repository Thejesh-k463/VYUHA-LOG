import type Database from "better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import path from "node:path";
import * as schema from "./schema";
import { edition } from "@/lib/platform/edition";
import { storagePort } from "@/lib/platform/storage/file-sqlite";
import { DEFAULT_TENANT, type BlobDirs } from "@/lib/platform/storage/port";
import { currentTenant, resolverProxy } from "@/lib/platform/storage/tenant-context";

// v5.0 W1 (B-PORT): the connection lives behind the storage port (lib/platform/storage/).
//
// DESKTOP (VYUHA_EDITION unset or "desktop"): one book at VYUHA_DB_PATH (default
// <project>/data/vyuha.sqlite), opened EAGERLY here at import exactly as before —
// same pragma order (busy_timeout first; see openSqliteFile), data fixes once per
// open, the connection cached on globalThis.__vyuhaSqlite in non-production — and
// `db` / `sqlite` are the REAL instances.
//
// WEB (VYUHA_EDITION=web): one file per tenant; `db` / `sqlite` are resolver
// Proxies that re-resolve the tenant in scope on every property access
// (lib/platform/storage/tenant-context.ts). No tenant in scope → TENANT_MISSING.
// `sqlite.close()` is refused on web: a tenant is closed through the port.
const desktop = edition() === "desktop" ? storagePort().resolve(DEFAULT_TENANT) : undefined;

export const db: BetterSQLite3Database<typeof schema> = desktop
  ? desktop.db
  : resolverProxy(() => storagePort().resolve(currentTenant()).db);

export const sqlite: Database.Database = desktop
  ? desktop.sqlite
  : resolverProxy(() => storagePort().resolve(currentTenant()).sqlite, { refuse: ["close"] });

export { schema };

/** The blob directories of the tenant in scope (desktop: beside VYUHA_DB_PATH). W2 importers move to this. */
export function tenantDirs(): BlobDirs {
  return storagePort().dirs(currentTenant());
}

// The four consts below are DESKTOP-ONLY exports (scripts and tests/helpers/temp-db.ts read
// them). On web their value is a path through a NUL byte: every fs call on it throws
// ERR_INVALID_ARG_VALUE, so a web caller still using one fails closed — but NOT always loud:
// fs.existsSync answers false. W2 moves every web-reachable importer to tenantDirs().
const noTenant = (name: string): string => path.join(process.env.VYUHA_TENANT_ROOT ?? "", "\0NO-TENANT", name);

// Attachments live next to the DB file (project data/ in dev, OS app-data on
// desktop via VYUHA_DB_PATH) so they survive reinstalls with the journal.
export const attachmentsDir = desktop ? desktop.dirs.attachments : noTenant("attachments");

// Deleted-trade snapshots (lib/trash.ts). Beside the database rather than
// inside it, so a snapshot survives a restore of the database it came from and
// never travels inside a backup of it.
export const trashDir = desktop ? desktop.dirs.trash : noTenant("trash");

// The wrapped data-encryption key for secrets at rest (lib/vault.ts). Beside
// the database, never inside it: the whole point is that the .sqlite file
// alone carries nothing usable.
export const vaultKeyFile = desktop ? desktop.dirs.vaultKey : noTenant("vault.key");

// The signed revocation list the desktop shell caches during its launch
// version check (src-tauri/src/lib.rs). Read-only from this side — lib/
// revocation.ts never fetches, it only opens this file.
export const revocationFile = desktop
  ? (storagePort().machineFiles().revocation ?? noTenant("revocations.json"))
  : noTenant("revocations.json");
