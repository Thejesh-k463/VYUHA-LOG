/**
 * v5.0 W1 (B-PORT) — the storage port CONTRACT: types, the tenant id, the errors.
 *
 * Pure: no fs, no better-sqlite3 value import, no env read. The adapters live in
 * `./file-sqlite.ts` (which also holds the `storagePort()` registry, so this file's
 * import graph stays type-only — design R1 §1 put the registry here; it moved so the
 * contract never drags fs into whoever reads a type). `./tenant-context.ts` re-exports
 * everything a caller needs, so most code imports from there.
 */
import type Database from "better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type * as schema from "@/lib/db/schema";

/** Opaque, validated tenant key. Desktop: the literal "default". Web: 26 chars of base32 (a-z, 2-7). */
export type TenantId = string & { readonly __brand: "TenantId" };

export const DEFAULT_TENANT = "default" as TenantId;

const TENANT_ID_RE = /^(?:default|[a-z2-7]{26})$/;

export class TenantIdError extends Error {
  readonly code = "TENANT_ID_INVALID" as const;
}

/** No tenant in scope. Web never falls back to a default tenant. */
export class TenantMissingError extends Error {
  readonly code = "TENANT_MISSING" as const;
}

/** The ALS scope and the server-component cell name two different tenants. */
export class TenantConflictError extends Error {
  readonly code = "TENANT_CONFLICT" as const;
}

/** A valid id whose file was never provisioned (resolve never creates a book). */
export class TenantNotProvisionedError extends Error {
  readonly code = "TENANT_NOT_PROVISIONED" as const;
}

/**
 * The tenant's first-open migration failed (or failed within the last 10 minutes and is
 * not retried yet). Route handlers wrapped by `tenantRoute` answer 503 with this code.
 */
export class TenantMigrationFailedError extends Error {
  readonly code = "TENANT_MIGRATION_FAILED" as const;
  readonly status = 503 as const;
  constructor(
    message: string,
    readonly failedAt: number,
    readonly causeMessage: string,
  ) {
    super(message);
  }
}

/** `forget(tenant)` refused: a lease (a request, a job, a worker) holds the book. The D101 purge defers to the next tick. */
export class TenantLeasedError extends Error {
  readonly code = "TENANT_LEASED" as const;
}

/** The ONLY constructor of a TenantId — the port never path-joins an unvalidated string (no traversal). */
export function asTenantId(raw: string): TenantId {
  if (typeof raw !== "string" || !TENANT_ID_RE.test(raw)) {
    throw new TenantIdError(`Invalid tenant id ${JSON.stringify(String(raw).slice(0, 40))}`);
  }
  return raw as TenantId;
}

export function isTenantId(raw: unknown): raw is TenantId {
  return typeof raw === "string" && TENANT_ID_RE.test(raw);
}

export interface BlobDirs {
  /** dirname(dbFile) */
  dir: string;
  attachments: string;
  trash: string;
  snapshots: string;
  /** desktop: the wrapped DEK; web: the per-tenant wrapped DEK (C-SECRETS) */
  vaultKey: string;
  backups: string;
  /** `<dir>/wallpaper`, sibling of attachments (lib/queries/wallpaper.ts:17-18 today); the adapter owns the path */
  wallpaper: string;
}

export interface MachineFiles {
  /** desktop: <dir>/revocations.json; web: null (entitlement replaces it, W3a) */
  revocation: string | null;
}

export interface TenantHandle {
  readonly tenant: TenantId;
  readonly dbFile: string;
  readonly sqlite: Database.Database;
  readonly db: BetterSQLite3Database<typeof schema>;
  readonly dirs: BlobDirs;
}

export interface OpenHookContext {
  tenant: TenantId;
  dirs: BlobDirs;
  migrationsFolder: string;
}

/** Plug-in point run on every fresh open: SYNC, receives the connection, never imports `@/lib/db`. */
export interface OpenHook {
  name: string;
  run(sqlite: Database.Database, ctx: OpenHookContext): void;
}

export interface StoragePortStats {
  open: number;
  leased: number;
  evicted: number;
  opened: number;
}

export interface StoragePort {
  readonly kind: "single-file" | "file-per-tenant";
  /** Resolve (open on miss) the tenant's handle. Synchronous end to end. */
  resolve(tenant: TenantId): TenantHandle;
  /** Pin a handle across awaits (backup, restore, snapshot, long handlers). Released in finally. */
  lease<T>(tenant: TenantId, fn: (h: TenantHandle) => Promise<T>): Promise<T>;
  /** Pure path derivation, no open. */
  dirs(tenant: TenantId): BlobDirs;
  machineFiles(): MachineFiles;
  readonly migrationsFolder: string;
  /** Web only: create a tenant's file from the seed template. Never implicit in resolve(). */
  provision(tenant: TenantId, opts?: { template?: string }): TenantHandle;
  /**
   * v5.0 W3a (D101 purge): close and drop ONE tenant's handle and its migration-failed entry. Throws
   * TenantLeasedError while the handle is leased (never closes a book in use). Desktop: refuses always.
   */
  forget(tenant: TenantId): void;
  /** Close everything (tests, shutdown). */
  closeAll(): void;
  stats(): StoragePortStats;
}

/** Path layout shared by both editions: every blob path is derived from the db file's directory. */
export function blobDirsFor(dbFile: string, join: (...p: string[]) => string, dirname: (p: string) => string): BlobDirs {
  const dir = dirname(dbFile);
  return {
    dir,
    attachments: join(dir, "attachments"),
    trash: join(dir, "trash"),
    snapshots: join(dir, "snapshots"),
    vaultKey: join(dir, "vault.key"),
    backups: join(dir, "backups"),
    wallpaper: join(dir, "wallpaper"),
  };
}
