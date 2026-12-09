import fs from "node:fs";
import path from "node:path";

/**
 * FE-14 — the rolling verified snapshot CATALOGUE (v4.9.0 W3, B-SNAP).
 *
 * No table, no migration: the catalogue IS the directory listing
 * `<dirname(dbPath)>/snapshots/` plus a `<name>.json` sidecar per file. A file
 * carries a FINAL name only after `lib/jobs/snapshots.ts` verified it
 * (integrity_check == "ok" and a migration ledger), so "final-named" means
 * "verified" and everything else in the directory (`.tmp-*`, a foreign file,
 * the launch's `backups/pre-migrate-*` which live in a different directory) is
 * invisible here and never pruned.
 *
 * This module reads the filesystem only — no DB import — so the name grammar
 * and the prune planner are unit-testable without a database.
 */

export type SnapshotKind = "daily" | "monthly" | "prerestore";

/** How many final-named files of each kind survive a prune. */
export const SNAPSHOT_KEEP: Readonly<Record<SnapshotKind, number>> = { daily: 7, monthly: 12, prerestore: 3 };

const NAME = /^(daily-\d{4}-\d{2}-\d{2}|monthly-\d{4}-\d{2}|prerestore-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.sqlite$/;

/** The kind of a FINAL-named snapshot file, or null for anything else. */
export function snapshotKind(name: string): SnapshotKind | null {
  if (path.basename(name) !== name || !NAME.test(name)) return null;
  return name.startsWith("daily-") ? "daily" : name.startsWith("monthly-") ? "monthly" : "prerestore";
}

export const dailyName = (istDate: string) => `daily-${istDate}.sqlite`;
export const monthlyName = (istDate: string) => `monthly-${istDate.slice(0, 7)}.sqlite`;
export const prerestoreName = (now: Date) => `prerestore-${now.toISOString().replace(/[:.]/g, "-")}.sqlite`;

/**
 * The final-named files a prune deletes: per kind, everything older than the
 * newest `SNAPSHOT_KEEP[kind]`. Names sort chronologically within a kind (ISO
 * dates), so "newest" is the lexical tail. Anything not final-named is never
 * returned.
 */
export function planPrune(names: readonly string[]): string[] {
  const byKind = new Map<SnapshotKind, string[]>();
  for (const n of names) {
    const k = snapshotKind(n);
    if (k) byKind.set(k, [...(byKind.get(k) ?? []), n]);
  }
  const out: string[] = [];
  for (const [k, list] of byKind) out.push(...[...list].sort().slice(0, Math.max(0, list.length - SNAPSHOT_KEEP[k])));
  return out.sort();
}

/** The sidecar written beside every verified snapshot. */
export interface SnapshotMeta {
  createdAt: string;
  appVersion: string;
  migrations: number;
  counts: Record<string, number | null>;
  sha256: string;
  integrity: string;
}

export interface SnapshotEntry {
  name: string;
  kind: SnapshotKind;
  bytes: number;
  /** Null when the sidecar is missing or unreadable — shown as unknown, never guessed. */
  meta: SnapshotMeta | null;
}

export interface SnapshotCatalogue {
  dir: string;
  entries: SnapshotEntry[];
  totalBytes: number;
}

function readMeta(file: string): SnapshotMeta | null {
  try {
    const m = JSON.parse(fs.readFileSync(file, "utf8")) as SnapshotMeta;
    return typeof m?.sha256 === "string" && typeof m?.createdAt === "string" ? m : null;
  } catch {
    return null;
  }
}

/** Every final-named snapshot in `dir`, newest first. An absent directory is an empty catalogue. */
export function listSnapshots(dir: string): SnapshotCatalogue {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return { dir, entries: [], totalBytes: 0 };
  }
  const entries: SnapshotEntry[] = [];
  for (const name of names) {
    const kind = snapshotKind(name);
    if (!kind) continue;
    let bytes = 0;
    try {
      bytes = fs.statSync(path.join(dir, name)).size;
    } catch {
      continue;
    }
    entries.push({ name, kind, bytes, meta: readMeta(path.join(dir, `${name}.json`)) });
  }
  entries.sort((a, b) => (b.meta?.createdAt ?? "").localeCompare(a.meta?.createdAt ?? "") || b.name.localeCompare(a.name));
  return { dir, entries, totalBytes: entries.reduce((s, e) => s + e.bytes, 0) };
}
