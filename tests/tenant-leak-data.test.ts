import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BOOK, openTwoTenants, seedDistinctBooks, type SeededIds, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W1 (lane B-LEAK) — per-tenant FILES and the jobs that write them
 * (R1 §4 rows 4, 7e, 9, 10, 11; §5.2 "attachments / trash / wallpaper", "snapshots", "backup export", "revocation").
 *
 * Two web-edition tenants, BOTH with account id 1, in one process; every case runs once per direction.
 *
 * RECORDED-W2 LIFECYCLE (R1 §5.3): a leak is `it.fails`, its title naming the §2 row, the file and
 * the W2 lane (C-DATA owns this file). Row 7e is the registry entry `lib/jobs/snapshots.ts let busy`;
 * row 4 (the four path consts of lib/db/index.ts and their importers) has no registry shape — the
 * registry header lists it under "NOT representable" — so its cases name the row and the importer.
 *
 * W1 NOTE, stated so nobody misreads a row-4 failure: B-PORT POISONS the four consts on web
 * (`<root>/\0NO-TENANT/<name>`, R1-REVIEW revision 2), so in W1 those importers FAIL CLOSED
 * (an fs error, or `existsSync` silently false) rather than share one directory. The cases assert
 * the W2 behaviour (each tenant's file under its own `dirs`), so they fail now and C-DATA flips them.
 */

let t: TwoTenants;
let ids: SeededIds;

beforeAll(async () => {
  t = await openTwoTenants("data");
  ids = await seedDistinctBooks(t);
  // One attachment per book, on disk under the tenant's OWN attachments dir, and its row.
  const { db, schema } = await import("@/lib/db");
  const attach = (book: TwoTenants["a"], name: string, tradeId: number) => () => {
    fs.mkdirSync(book.dirs.attachments, { recursive: true });
    fs.writeFileSync(path.join(book.dirs.attachments, name), `png-bytes-${name}`);
    db.insert(schema.tradeAttachments).values({ tradeId, fileName: name, storedName: name, mime: "image/png", sizeBytes: 12 }).run();
  };
  await t.a.run(attach(t.a, BOOK.a.attachment, ids.a.tradeId));
  await t.b.run(attach(t.b, BOOK.b.attachment, ids.b.tradeId));
  // Pay the module-load cost here, not inside a case (AGENTS "Testing": ≤ 300 ms per it).
  await Promise.all([import("@/lib/trash"), import("@/lib/backup"), import("@/lib/queries/wallpaper"), import("@/lib/revocation"), import("@/lib/jobs/snapshots")]);
});

afterAll(() => t?.cleanup());

const inside = (dir: string, file: string) => path.resolve(file).startsWith(path.resolve(dir) + path.sep);

// ── §2 row 4 — the path consts and their importers ──

describe("§2 row 4 — trash (lib/trash.ts:6 imports trashDir → C-DATA)", () => {
  const snapshotOf = (book: TwoTenants["a"], symbol: string) => async () => {
    const { writeTrashSnapshot, listTrashSnapshots } = await import("@/lib/trash");
    return book.run(() => {
      const id = writeTrashSnapshot({ trades: [{ id: 99, symbol, accountId: 1 }], legs: [], attachments: [], reason: "leak-test", accountId: 1 });
      return { id, listed: listTrashSnapshots().map((s) => s.id) };
    });
  };

  it.fails("§2 row 4 A→B — trash.ts trashDir: A's deleted-trade snapshot lands under A's own trash dir and B's Trash never lists it [RECORDED-W2 C-DATA]", async () => {
    const { listTrashSnapshots } = await import("@/lib/trash");
    const a = await snapshotOf(t.a, BOOK.a.symbol)();
    const inB = await t.b.run(() => listTrashSnapshots().map((s) => s.id));
    expect({ listedInA: a.listed.includes(a.id), underA: fs.existsSync(path.join(t.a.dirs.trash, a.id)), listedInB: inB.includes(a.id) }).toEqual({
      listedInA: true,
      underA: true,
      listedInB: false,
    });
  });

  it.fails("§2 row 4 B→A — trash.ts trashDir: B's deleted-trade snapshot lands under B's own trash dir and A's Trash never lists it [RECORDED-W2 C-DATA]", async () => {
    const { listTrashSnapshots } = await import("@/lib/trash");
    const b = await snapshotOf(t.b, BOOK.b.symbol)();
    const inA = await t.a.run(() => listTrashSnapshots().map((s) => s.id));
    expect({ listedInB: b.listed.includes(b.id), underB: fs.existsSync(path.join(t.b.dirs.trash, b.id)), listedInA: inA.includes(b.id) }).toEqual({
      listedInB: true,
      underB: true,
      listedInA: false,
    });
  });
});

describe("§2 row 4 — backup export attachments (lib/backup.ts:11 imports attachmentsDir → C-DATA)", () => {
  const dumped = async (book: TwoTenants["a"]) => {
    const { dumpDatabase } = await import("@/lib/backup");
    return book.run(() => (dumpDatabase(true).attachments ?? []).map((x) => x.storedName));
  };

  it.fails("§2 row 4 A→B — backup.ts attachmentsDir: A's backup carries a.png from A's dir and never b.png [RECORDED-W2 C-DATA]", async () => {
    expect(await dumped(t.a)).toEqual([BOOK.a.attachment]);
  });

  it.fails("§2 row 4 B→A — backup.ts attachmentsDir: B's backup carries b.png from B's dir and never a.png [RECORDED-W2 C-DATA]", async () => {
    expect(await dumped(t.b)).toEqual([BOOK.b.attachment]);
  });
});

describe("§2 row 4 — wallpaper (lib/queries/wallpaper.ts:5 imports attachmentsDir → C-DATA)", () => {
  it.fails("§2 row 4 A→B — wallpaper.ts: A's wallpaper dir is under A's tenant dir, B's under B's, never one shared dir [RECORDED-W2 C-DATA]", async () => {
    const { wallpaperDir } = await import("@/lib/queries/wallpaper");
    const da = await t.a.run(() => wallpaperDir());
    const db = await t.b.run(() => wallpaperDir());
    expect({ aOwn: inside(t.a.dirs.dir, da), bOwn: inside(t.b.dirs.dir, db) }).toEqual({ aOwn: true, bOwn: true });
  });

  it.fails("§2 row 4 B→A — wallpaper.ts: B's stored wallpaper path resolves under B's dir, never A's [RECORDED-W2 C-DATA]", async () => {
    const { wallpaperPathFor } = await import("@/lib/queries/wallpaper");
    const pb = await t.b.run(() => wallpaperPathFor("wp-b.png"));
    const pa = await t.a.run(() => wallpaperPathFor("wp-b.png"));
    expect({ bOwn: inside(t.b.dirs.dir, pb), aOwn: inside(t.a.dirs.dir, pa) }).toEqual({ bOwn: true, aOwn: true });
  });
});

// ── backup export rows (no breaker: dumpFrom reads the resolved connection) ──

describe("backup export rows — dumpFrom reads only the scope's own file", () => {
  it("A's dump holds A's trade and note, never B's; B's dump the reverse", async () => {
    const { dumpDatabase } = await import("@/lib/backup");
    const notes = (book: TwoTenants["a"]) => book.run(() => (dumpDatabase(false).tables.trades as { notes?: string }[]).map((r) => r.notes));
    expect(await notes(t.a)).toEqual([BOOK.a.note]);
    expect(await notes(t.b)).toEqual([BOOK.b.note]);
  });
});

// ── §2 row 11 — revocation (BENIGN in the registry: one list per process; web has none) ──

describe("§2 row 11 — revocation list (registry BENIGN; path from the port in W2, C-DATA)", () => {
  it("web: no revocation list in either tenant (web Pro comes from entitlement, W3a)", async () => {
    const { loadRevocationList, resetRevocationCache } = await import("@/lib/revocation");
    resetRevocationCache();
    expect(await t.a.run(() => loadRevocationList())).toBeNull();
    resetRevocationCache();
    expect(await t.b.run(() => loadRevocationList())).toBeNull();
    resetRevocationCache();
  });
});

// ── §2 rows 7e / 9 / 10 — lib/jobs/snapshots.ts ──

describe("§2 rows 7e / 10 — daily snapshots (registry: snapshots.ts let busy → C-DATA)", () => {
  const NOW = new Date("2026-11-04T12:00:00Z");

  // Two real snapshot jobs (each verified in a worker thread): measured 322-343 ms locally on
  // 2026-12-11, a little over AGENTS' 300 ms per-it budget; no timeout is raised.
  it("rows 9/10 data half: each tenant's daily lands in ITS OWN snapshots dir and B's file holds no ALPHA-A (A→B and B→A)", async () => {
    const { runSnapshotJob, snapshotsDir } = await import("@/lib/jobs/snapshots");
    const [ra, rb] = await Promise.all([t.a.run(() => runSnapshotJob({ now: NOW, force: true })), t.b.run(() => runSnapshotJob({ now: NOW, force: true }))]);
    expect(ra.ok, ra.message).toBe(true);
    expect(rb.ok, rb.message).toBe(true);
    const da = await t.a.run(() => snapshotsDir());
    const db = await t.b.run(() => snapshotsDir());
    expect(inside(t.a.dirs.dir, path.join(da, "x"))).toBe(true);
    expect(inside(t.b.dirs.dir, path.join(db, "x"))).toBe(true);
    const fileA = fs.readFileSync(path.join(da, ra.taken[0]));
    const fileB = fs.readFileSync(path.join(db, rb.taken[0]));
    expect(fileA.includes("ALPHA-A")).toBe(true);
    expect(fileA.includes("BRAVO-B")).toBe(false);
    expect(fileB.includes("BRAVO-B")).toBe(true);
    expect(fileB.includes("ALPHA-A")).toBe(false);
  });

  /** `first`'s job is mid-copy (its afterCopy seam fires): has `second`'s job STARTED yet? */
  const startedDuring = async (first: TwoTenants["a"], second: TwoTenants["a"]) => {
    const { runSnapshotJob } = await import("@/lib/jobs/snapshots");
    let secondStarted = false;
    let seenAtFirstCopy: boolean | null = null;
    // `now` is read on the job's first line — a getter is the "job started" probe.
    const secondOpts = {
      force: true,
      get now() {
        secondStarted = true;
        return NOW;
      },
    };
    const r1 = first.run(() =>
      runSnapshotJob({
        now: NOW,
        force: true,
        afterCopy: () => {
          if (seenAtFirstCopy === null) seenAtFirstCopy = secondStarted;
        },
      }),
    );
    const r2 = second.run(() => runSnapshotJob(secondOpts));
    await Promise.all([r1, r2]);
    return seenAtFirstCopy;
  };

  it.fails("§2 row 7e A→B — snapshots.ts busy: B's snapshot job is not queued behind A's (one exclusive chain per process) [RECORDED-W2 C-DATA]", async () => {
    expect(await startedDuring(t.a, t.b)).toBe(true);
  });

  it.fails("§2 row 7e B→A — snapshots.ts busy: A's snapshot job is not queued behind B's [RECORDED-W2 C-DATA]", async () => {
    expect(await startedDuring(t.b, t.a)).toBe(true);
  });
});
