import "server-only";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { tenantDirs } from "@/lib/db";
import { dumpFrom, restoreDatabase } from "@/lib/backup";
import { storagePort } from "@/lib/platform/storage/file-sqlite";
import { currentTenant } from "@/lib/platform/storage/tenant-context";
import type { TenantHandle, TenantId } from "@/lib/platform/storage/port";
import { BACKUP_TABLES } from "@/lib/backup-format";
import { todayIstIso } from "@/lib/domain/trading-day";
import pkg from "@/package.json";
import {
  dailyName,
  listSnapshots,
  monthlyName,
  planPrune,
  prerestoreName,
  snapshotKind,
  type SnapshotMeta,
} from "@/lib/queries/snapshots";

/**
 * FE-14 — rolling verified snapshots (v4.9.0 W3, B-SNAP; W3-REVISE "## B-SNAP").
 *
 * A snapshot is `sqlite.backup()` of the live journal into
 * `<dirname(dbPath)>/snapshots/.tmp-<final>`, VERIFIED off the request path
 * (integrity_check + migration ledger + sha256 + row counts, in a worker
 * thread), and only then renamed to its final name. Final-named = verified; a
 * prune runs only after a successful rename and only over final-named files of
 * each kind, so a corrupt live database can never prune away the good
 * snapshots before it. `backups/pre-migrate-*` (the desktop launch's own
 * backups) live in another directory and are never read or touched here.
 *
 * Why a worker: measured 2026-12-09 on a copy of data/perf.sqlite (83 MB):
 * `backup()` 376-407 ms (already async, stepped, on the live connection),
 * `PRAGMA integrity_check` 953-994 ms synchronous — a second of blocked event
 * loop on every first open of the day. The brief's line was ~200 ms.
 */

const VERIFY_WORKER = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const crypto = require("node:crypto");
const Database = require(workerData.driver);
let conn = null;
try {
  conn = new Database(workerData.file, { fileMustExist: true });
  // The copy inherits the live file's WAL header; a rollback-journal file is a
  // single self-contained file, so no -wal/-shm ever sits beside a final name.
  conn.pragma("journal_mode = DELETE");
  const rows = conn.pragma("integrity_check");
  const integrity = rows.map((r) => Object.values(r)[0]).join("; ");
  let migrations = 0;
  try { migrations = conn.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get().n; } catch { migrations = 0; }
  const counts = {};
  for (const t of workerData.tables) {
    try { counts[t] = conn.prepare('SELECT count(*) AS n FROM "' + t + '"').get().n; } catch { counts[t] = null; }
  }
  conn.close();
  conn = null;
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(workerData.file)).digest("hex");
  parentPort.postMessage({ ok: true, integrity, migrations, counts, sha256 });
} catch (e) {
  try { if (conn) conn.close(); } catch {}
  parentPort.postMessage({ ok: false, error: String((e && e.message) || e) });
}
`;

interface VerifyResult {
  ok: boolean;
  error?: string;
  integrity?: string;
  migrations?: number;
  counts?: Record<string, number | null>;
  sha256?: string;
}

// Resolves the better-sqlite3 MODULE (code), never data — tenant-neutral (R1 §4 row 9: benign).
function driverPath(): string {
  try {
    return createRequire(path.join(process.cwd(), "package.json")).resolve("better-sqlite3");
  } catch {
    return "better-sqlite3";
  }
}

/** Integrity, ledger, counts and sha256 of `file`, computed in a worker thread. */
export function verifySnapshotFile(file: string): Promise<VerifyResult> {
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = new Worker(VERIFY_WORKER, { eval: true, workerData: { file, driver: driverPath(), tables: [...BACKUP_TABLES] } });
    } catch (e) {
      resolve({ ok: false, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    let done = false;
    w.once("message", (m: VerifyResult) => {
      done = true;
      resolve(m);
    });
    w.once("error", (e) => {
      if (!done) resolve({ ok: false, error: e.message });
      done = true;
    });
    w.once("exit", (code) => {
      if (!done) resolve({ ok: false, error: `verifier exited with code ${code}` });
      done = true;
    });
  });
}

/** `<dir>/snapshots` of the tenant in scope (v5.0 W2, C-DATA, R1 §4 row 10; desktop: beside the journal, as before). */
export function snapshotsDir(): string {
  return tenantDirs().snapshots;
}

export interface SnapshotOptions {
  /** The clock (tests run a synthetic one). */
  now?: Date;
  /** Free bytes on the snapshot volume (tests inject; default `fs.statfsSync`). */
  freeBytes?: () => number;
  /** Test seam: runs on the copied `.tmp-*` file BEFORE it is verified. */
  afterCopy?: (tmpFile: string) => void;
  /** Where the drizzle migrations live (default: the storage port's folder — desktop `./drizzle` = `<cwd>/drizzle`). */
  migrationsFolder?: string;
}

export type TakeResult = { ok: true; name: string; meta: SnapshotMeta } | { ok: false; message: string };

function rmFile(f: string) {
  for (const x of [f, `${f}-wal`, `${f}-shm`, `${f}-journal`]) fs.rmSync(x, { force: true });
}

function liveBytes(live: Database.Database): number {
  let n = 0;
  for (const f of [live.name, `${live.name}-wal`]) {
    try {
      n += fs.statSync(f).size;
    } catch {
      /* absent */
    }
  }
  return n;
}

function defaultFreeBytes(dir: string): number {
  const s = fs.statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
}

/** A leftover `.tmp-*` from a crashed run is swept at the start of the next. */
function sweepTmp(dir: string) {
  for (const n of fs.readdirSync(dir)) if (n.startsWith(".tmp-")) fs.rmSync(path.join(dir, n), { force: true });
}

/**
 * Produce `<dir>/.tmp-<finalName>`, verify it in the worker, write the sidecar,
 * then rename to `finalName`. Anything short of a clean verify deletes the tmp
 * file and leaves every final-named file exactly as it was.
 */
async function writeVerified(
  h: TenantHandle,
  dir: string,
  finalName: string,
  produce: (tmp: string) => Promise<void>,
  opts: SnapshotOptions,
): Promise<TakeResult> {
  const free = (opts.freeBytes ?? (() => defaultFreeBytes(dir)))();
  const need = 2 * liveBytes(h.sqlite);
  if (free < need) {
    return { ok: false, message: `Not enough free disk space for a snapshot (${Math.round(free / 1048576)} MB free; needs twice the journal, ${Math.round(need / 1048576)} MB). Nothing was changed.` };
  }
  const tmp = path.join(dir, `.tmp-${finalName}`);
  rmFile(tmp);
  try {
    await produce(tmp);
    opts.afterCopy?.(tmp);
    const v = await verifySnapshotFile(tmp);
    if (!v.ok || v.integrity !== "ok" || !v.migrations || !v.sha256) {
      rmFile(tmp);
      return { ok: false, message: `Snapshot failed verification (${v.error ?? `integrity: ${v.integrity ?? "unknown"}, migrations: ${v.migrations ?? 0}`}) — it was discarded and no older snapshot was removed.` };
    }
    const meta: SnapshotMeta = {
      createdAt: (opts.now ?? new Date()).toISOString(),
      appVersion: pkg.version,
      migrations: v.migrations,
      counts: v.counts ?? {},
      sha256: v.sha256,
      integrity: v.integrity,
    };
    const final = path.join(dir, finalName);
    fs.writeFileSync(`${tmp}.json`, JSON.stringify(meta, null, 2));
    fs.renameSync(`${tmp}.json`, `${final}.json`);
    fs.renameSync(tmp, final);
    return { ok: true, name: finalName, meta };
  } catch (e) {
    rmFile(tmp);
    fs.rmSync(`${tmp}.json`, { force: true });
    return { ok: false, message: `Snapshot failed — ${e instanceof Error ? e.message : "unknown error"}. No older snapshot was removed.` };
  }
}

function prune(dir: string): string[] {
  const gone = planPrune(fs.readdirSync(dir));
  for (const n of gone) {
    fs.rmSync(path.join(dir, n), { force: true });
    fs.rmSync(path.join(dir, `${n}.json`), { force: true });
  }
  return gone;
}

async function takeInto(h: TenantHandle, dir: string, finalName: string, opts: SnapshotOptions): Promise<TakeResult> {
  return writeVerified(h, dir, finalName, async (tmp) => {
    // The LEASED handle's connection (R1 §4 row 10): pinned across the stepped backup's awaits.
    await h.sqlite.backup(tmp);
  }, opts);
}

// One job at a time PER BOOK: two tabs, or Take now during the daily run, would
// otherwise write the same tmp file. v5.0 W2 (C-DATA, R1 §4 row 7e): keyed by
// tenant — one book's slow snapshot never queues another book's. Holds only the
// chain's tail promise (no rows); an entry is dropped when its chain drains.
const busyByTenant = new Map<TenantId, Promise<unknown>>();
function exclusive<T>(fn: (h: TenantHandle) => Promise<T>): Promise<T> {
  const tenant = currentTenant();
  const job = () => storagePort().lease(tenant, fn);
  const run = (busyByTenant.get(tenant) ?? Promise.resolve()).then(job, job);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  busyByTenant.set(tenant, tail);
  void tail.then(() => {
    if (busyByTenant.get(tenant) === tail) busyByTenant.delete(tenant);
  });
  return run;
}

export interface JobResult {
  ran: boolean;
  ok: boolean;
  message: string;
  taken: string[];
  pruned: string[];
}

/**
 * The daily job (`force` = the card's "Take now", which re-takes today's daily).
 * No-op when today's IST daily already exists. The first daily of a month is
 * also kept as that month's monthly. Prune only after a successful rename.
 */
export function runSnapshotJob(opts: SnapshotOptions & { force?: boolean } = {}): Promise<JobResult> {
  return exclusive(async (h) => {
    const dir = h.dirs.snapshots;
    fs.mkdirSync(dir, { recursive: true });
    sweepTmp(dir);
    const today = todayIstIso(opts.now ?? new Date());
    const daily = dailyName(today);
    if (!opts.force && fs.existsSync(path.join(dir, daily))) {
      return { ran: false, ok: true, message: "Today's snapshot already exists.", taken: [], pruned: [] };
    }
    const d = await takeInto(h, dir, daily, opts);
    if (!d.ok) return { ran: true, ok: false, message: d.message, taken: [], pruned: [] };
    const taken = [daily];
    const monthly = monthlyName(today);
    if (!fs.existsSync(path.join(dir, monthly))) {
      const m = await writeVerified(h, dir, monthly, (tmp) => fs.promises.copyFile(path.join(dir, daily), tmp), opts);
      if (m.ok) taken.push(monthly);
    }
    const pruned = prune(dir);
    return { ran: true, ok: true, message: `Snapshot ${daily} taken and verified.`, taken, pruned };
  });
}

/** The live database's applied-migration count. */
function liveMigrations(live: Database.Database): number {
  return Number((live.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n);
}

/**
 * Restore a verified snapshot (W3-REVISE (6)). Order, each step a refusal
 * point that leaves the journal untouched (invariant 10):
 *   1. a fresh verified PRE-RESTORE snapshot of the live journal (no restore
 *      without a way back);
 *   2. the chosen file copied to `.tmp-restore-*` and verified again (the
 *      sidecar's sha256 must still match, when the sidecar exists);
 *   3. a snapshot NEWER than this build (more migrations) is refused; an
 *      older one is migrated forward on the COPY;
 *   4. its rows read with `dumpFrom(conn, {redactSecrets:false})` — broker
 *      credentials KEPT (the redacted form would drop every connection), the
 *      machine's licence columns blanked and re-applied by restoreDatabase;
 *   5. `restoreDatabase` — one transaction; any throw rolls the lot back.
 * The envelope carries no attachments, so screenshots on disk stay as they are.
 */
export function restoreSnapshot(name: string, opts: SnapshotOptions = {}): Promise<{ ok: boolean; message: string; prerestore?: string; restored?: number; brokerConnectionsDropped?: number }> {
  return exclusive(async (h) => {
    if (!snapshotKind(name)) return { ok: false, message: "Not a snapshot name." };
    const dir = h.dirs.snapshots;
    const chosen = path.join(dir, name);
    if (!fs.existsSync(chosen)) return { ok: false, message: "That snapshot no longer exists." };
    fs.mkdirSync(dir, { recursive: true });
    sweepTmp(dir);

    const pre = await takeInto(h, dir, prerestoreName(opts.now ?? new Date()), opts);
    if (!pre.ok) return { ok: false, message: `Restore refused: the pre-restore snapshot could not be taken — ${pre.message}` };

    const copy = path.join(dir, `.tmp-restore-${Date.now()}.sqlite`);
    let conn: Database.Database | null = null;
    try {
      fs.copyFileSync(chosen, copy);
      const v = await verifySnapshotFile(copy);
      if (!v.ok || v.integrity !== "ok") return { ok: false, message: `Restore refused: the snapshot failed its integrity check (${v.error ?? v.integrity}). Your journal is unchanged.` };
      const sidecar = listSnapshots(dir).entries.find((e) => e.name === name)?.meta;
      // The verifier switched the COPY to a rollback journal, which rewrites
      // header bytes, so compare against the original file's own digest.
      if (sidecar) {
        const { createHash } = await import("node:crypto");
        const sha = createHash("sha256").update(fs.readFileSync(chosen)).digest("hex");
        if (sha !== sidecar.sha256) return { ok: false, message: "Restore refused: the snapshot's bytes no longer match the checksum recorded when it was taken. Your journal is unchanged." };
      }
      const current = liveMigrations(h.sqlite);
      if ((v.migrations ?? 0) > current) {
        return { ok: false, message: `Restore refused: that snapshot was taken by a newer version of VYUHA (${v.migrations} migrations; this build has ${current}). Your journal is unchanged.` };
      }
      conn = new Database(copy);
      if ((v.migrations ?? 0) < current) migrate(drizzle(conn), { migrationsFolder: opts.migrationsFolder ?? path.resolve(storagePort().migrationsFolder) });
      const envelope = dumpFrom(conn, { redactSecrets: false });
      conn.close();
      conn = null;
      const r = restoreDatabase(envelope);
      return { ...r, prerestore: pre.name };
    } catch (e) {
      return { ok: false, message: `Restore failed — ${e instanceof Error ? e.message : "unknown error"}. Your journal is unchanged.`, prerestore: pre.name };
    } finally {
      try {
        conn?.close();
      } catch {
        /* closed */
      }
      rmFile(copy);
      prune(dir);
    }
  });
}
