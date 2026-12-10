import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";
import { planPrune, SNAPSHOT_KEEP, listSnapshots } from "@/lib/queries/snapshots";

/**
 * FE-14 (v4.9.0 W3 B-SNAP) — rolling verified snapshots. The gate list of
 * W3-REVISE "## B-SNAP": a corrupt copy is never final-named; prune keeps
 * exactly 7 daily + 12 monthly; a restore that throws mid-transaction changes
 * nothing; an older-schema snapshot restores forward; a newer one is refused;
 * broker connections survive; backups/pre-migrate-* is never touched.
 * One temp database for the whole file (helpers/temp-db).
 */

let t: TempDb;
let snap: typeof import("@/lib/jobs/snapshots");
let backup: typeof import("@/lib/backup");
let dir: string;

beforeAll(async () => {
  t = await openTempDb("snapshots", { seed: true });
  snap = await import("@/lib/jobs/snapshots");
  backup = await import("@/lib/backup");
  dir = snap.snapshotsDir();
});

afterAll(() => t?.cleanup());

const day = (iso: string) => new Date(`${iso}T06:00:00Z`);

describe("planPrune (pure)", () => {
  it("keeps exactly 7 daily + 12 monthly over a 400-day synthetic clock", () => {
    let names: string[] = [];
    const start = Date.UTC(2026, 0, 1);
    for (let i = 0; i < 400; i++) {
      const iso = new Date(start + i * 86400000).toISOString().slice(0, 10);
      names.push(`daily-${iso}.sqlite`);
      if (!names.includes(`monthly-${iso.slice(0, 7)}.sqlite`)) names.push(`monthly-${iso.slice(0, 7)}.sqlite`);
      const gone = new Set(planPrune(names));
      names = names.filter((n) => !gone.has(n));
    }
    expect(names.filter((n) => n.startsWith("daily-"))).toHaveLength(SNAPSHOT_KEEP.daily);
    expect(names.filter((n) => n.startsWith("monthly-"))).toHaveLength(SNAPSHOT_KEEP.monthly);
    expect(names.filter((n) => n.startsWith("daily-")).sort()[0]).toBe("daily-2027-01-29.sqlite");
  });

  it("never plans a non-final name", () => {
    expect(planPrune(["pre-migrate-2026-01-01.sqlite", ".tmp-daily-2026-01-01.sqlite", "daily-x.sqlite", "notes.txt"])).toEqual([]);
  });
});

// Timeouts: each snapshot is a real sqlite.backup + a worker-thread verify.
// Measured locally 2026-12-09: 2-290 ms per it here, 290-1100 ms in the restore
// block (a restore = pre-restore snapshot + two verifies + dump + restore).
// Windows CI runs SQLite-file work > 15x slower (AGENTS.md Testing).
describe("taking a snapshot", { timeout: 20_000 }, () => {
  it("verifies, sidecars and final-names a good copy; a second run the same IST day is a no-op", async () => {
    const r = await snap.runSnapshotJob({ now: day("2026-12-09") });
    expect(r.ok).toBe(true);
    expect(r.taken).toEqual(["daily-2026-12-09.sqlite", "monthly-2026-12.sqlite"]);
    const cat = listSnapshots(dir);
    const e = cat.entries.find((x) => x.name === "daily-2026-12-09.sqlite")!;
    expect(e.meta?.integrity).toBe("ok");
    expect(e.meta?.migrations).toBeGreaterThan(0);
    expect(e.meta?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.existsSync(path.join(dir, "daily-2026-12-09.sqlite-wal"))).toBe(false);
    const again = await snap.runSnapshotJob({ now: day("2026-12-09") });
    expect(again.ran).toBe(false);
  });

  it("a copy with a corrupted page is never final-named and prunes nothing", async () => {
    const before = fs.readdirSync(dir).sort();
    const r = await snap.runSnapshotJob({
      now: day("2026-12-10"),
      afterCopy: (tmp) => {
        const fd = fs.openSync(tmp, "r+");
        // Overwrite whole interior pages (2..4) — a single random byte can pass the check.
        fs.writeSync(fd, Buffer.alloc(3 * 4096, 0x5a), 0, 3 * 4096, 4096);
        fs.closeSync(fd);
      },
    });
    expect(r.ok).toBe(false);
    expect(fs.existsSync(path.join(dir, "daily-2026-12-10.sqlite"))).toBe(false);
    expect(fs.readdirSync(dir).sort()).toEqual(before);
  });

  it("refuses when free space is under twice the journal", async () => {
    const r = await snap.runSnapshotJob({ now: day("2026-12-11"), freeBytes: () => 1 });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/free disk space/);
    expect(fs.existsSync(path.join(dir, "daily-2026-12-11.sqlite"))).toBe(false);
  });

  it("prunes to exactly 7 + 12 final-named files and leaves pre-migrate and foreign files alone", async () => {
    const backups = path.join(path.dirname(t.dbPath), "backups");
    fs.mkdirSync(backups, { recursive: true });
    const preMigrate = path.join(backups, "pre-migrate-2026-01-01T00-00-00.sqlite");
    fs.writeFileSync(preMigrate, "launch backup bytes");
    fs.writeFileSync(path.join(dir, "foreign.sqlite"), "not ours");
    const start = Date.UTC(2027, 1, 1);
    for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dir, `daily-${new Date(start + i * 86400000).toISOString().slice(0, 10)}.sqlite`), "x");
    for (let m = 0; m < 14; m++) fs.writeFileSync(path.join(dir, `monthly-${new Date(Date.UTC(2025, 11 + m, 1)).toISOString().slice(0, 7)}.sqlite`), "x");
    const r = await snap.runSnapshotJob({ now: day("2027-03-15") });
    expect(r.ok).toBe(true);
    const names = fs.readdirSync(dir);
    expect(names.filter((n) => /^daily-.*\.sqlite$/.test(n))).toHaveLength(7);
    expect(names.filter((n) => /^monthly-.*\.sqlite$/.test(n))).toHaveLength(12);
    expect(names).toContain("daily-2027-03-15.sqlite");
    expect(names).toContain("monthly-2027-03.sqlite");
    expect(names).toContain("foreign.sqlite");
    expect(fs.readFileSync(preMigrate, "utf8")).toBe("launch backup bytes");
  });
});

describe("restoring a snapshot", { timeout: 30_000 }, () => {
  it("broker credentials survive a snapshot restore (the redacted dump would drop them)", async () => {
    t.db.insert(t.schema.brokerConnections).values({ accountId: 1, broker: "zerodha", apiKey: "k-snap", accessToken: "tok" }).run();
    t.db.insert(t.schema.trades).values(tradeRow({ symbol: "SNAP", tradingsymbol: "SNAP" })).run();
    const taken = await snap.runSnapshotJob({ now: day("2027-03-16") });
    expect(taken.ok).toBe(true);
    t.db.delete(t.schema.brokerConnections).run();
    t.db.delete(t.schema.trades).run();
    const r = await snap.restoreSnapshot("daily-2027-03-16.sqlite", { now: day("2027-03-16") });
    expect(r.ok).toBe(true);
    expect(r.prerestore).toMatch(/^prerestore-/);
    const rows = t.db.select().from(t.schema.brokerConnections).all();
    expect(rows.map((x) => x.apiKey)).toEqual(["k-snap"]);
    expect(t.db.select().from(t.schema.trades).all().map((x) => x.symbol)).toEqual(["SNAP"]);
  });

  it("a restore that throws mid-transaction leaves every count identical", async () => {
    const before = backup.dbCounts();
    t.sqlite.exec("CREATE TRIGGER zz_snap_fail BEFORE INSERT ON trades BEGIN SELECT RAISE(ABORT, 'snapshot test abort'); END;");
    try {
      const r = await snap.restoreSnapshot("daily-2027-03-16.sqlite", { now: day("2027-03-17") });
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(/rolled back/);
    } finally {
      t.sqlite.exec("DROP TRIGGER zz_snap_fail");
    }
    expect(backup.dbCounts()).toEqual(before);
  });

  it("an older-schema snapshot is migrated forward on the copy and restores", async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-snap-old-"));
    try {
      const mig = path.join(work, "drizzle");
      fs.cpSync(path.resolve("drizzle"), mig, { recursive: true });
      const jf = path.join(mig, "meta", "_journal.json");
      const j = JSON.parse(fs.readFileSync(jf, "utf8"));
      j.entries = j.entries.slice(0, -3);
      fs.writeFileSync(jf, JSON.stringify(j));
      const old = new Database(path.join(dir, "daily-2020-01-01.sqlite"));
      const { drizzle } = await import("drizzle-orm/better-sqlite3");
      const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
      migrate(drizzle(old), { migrationsFolder: mig });
      old.exec("INSERT INTO accounts (id, name, is_default) VALUES (7, 'Old Book', 0)");
      expect((old.prepare("SELECT count(*) n FROM __drizzle_migrations").get() as { n: number }).n).toBe(j.entries.length);
      old.close();
      const r = await snap.restoreSnapshot("daily-2020-01-01.sqlite", { now: day("2027-03-18") });
      expect(r.ok).toBe(true);
      expect(t.db.select().from(t.schema.accounts).all().map((a) => a.name)).toContain("Old Book");
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  it("a snapshot from a NEWER build is refused and the journal is untouched", async () => {
    const src = path.join(dir, "daily-2027-03-16.sqlite");
    const newer = path.join(dir, "daily-2020-01-02.sqlite");
    fs.copyFileSync(src, newer);
    const c = new Database(newer);
    c.exec("INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('from-the-future', 9999999999999)");
    c.close();
    const before = backup.dbCounts();
    const r = await snap.restoreSnapshot("daily-2020-01-02.sqlite", { now: day("2027-03-19") });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/newer version/);
    expect(backup.dbCounts()).toEqual(before);
  });

  it("refuses a name outside the grammar (no path traversal)", async () => {
    const r = await snap.restoreSnapshot("../vyuha-test.sqlite");
    expect(r.ok).toBe(false);
  });
});

describe("/backup mounts the rolling snapshots card (v4.9.0 W1 B-FOLLOW)", () => {
  it("imports SnapshotCard, renders it before the Deleted items card, and stays force-dynamic", () => {
    const p = fs.readFileSync(path.join(process.cwd(), "app", "(app)", "backup", "page.tsx"), "utf8");
    expect(p).toContain('import { SnapshotCard } from "@/components/system/snapshot-card"');
    expect(p).toMatch(/<SnapshotCard \/>[\s\S]*<Card id="deleted-items">/);
    expect(p).toContain('export const dynamic = "force-dynamic"');
  });
});
