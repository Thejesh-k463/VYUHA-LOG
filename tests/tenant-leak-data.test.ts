import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
 * the W2 behaviour (each tenant's file under its own `dirs`).
 *
 * W2 (C-DATA, 2026-12-11): every importer reads `tenantDirs()` at call time (trash, backup, wallpaper,
 * data-quality, the attachments route), snapshots key their exclusive chain by tenant and copy under
 * the port's lease, revocation takes its path from `machineFiles()`. The 8 RECORDED-W2 cases are
 * plain `it` now ([FIXED-W2]); the §5.2 cases B-LEAK left open (data-quality, the route, a leased
 * backup while the other book reads, snapshot restore) are added in both directions.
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
  await Promise.all([import("@/lib/trash"), import("@/lib/backup"), import("@/lib/queries/wallpaper"), import("@/lib/revocation"), import("@/lib/jobs/snapshots"), import("@/lib/queries/data-quality"), import("@/app/api/trades/attachments/route")]);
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

  it("§2 row 4 A→B — trash.ts trashDir: A's deleted-trade snapshot lands under A's own trash dir and B's Trash never lists it [FIXED-W2 C-DATA]", async () => {
    const { listTrashSnapshots } = await import("@/lib/trash");
    const a = await snapshotOf(t.a, BOOK.a.symbol)();
    const inB = await t.b.run(() => listTrashSnapshots().map((s) => s.id));
    expect({ listedInA: a.listed.includes(a.id), underA: fs.existsSync(path.join(t.a.dirs.trash, a.id)), listedInB: inB.includes(a.id) }).toEqual({
      listedInA: true,
      underA: true,
      listedInB: false,
    });
  });

  it("§2 row 4 B→A — trash.ts trashDir: B's deleted-trade snapshot lands under B's own trash dir and A's Trash never lists it [FIXED-W2 C-DATA]", async () => {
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

  it("§2 row 4 A→B — backup.ts attachmentsDir: A's backup carries a.png from A's dir and never b.png [FIXED-W2 C-DATA]", async () => {
    expect(await dumped(t.a)).toEqual([BOOK.a.attachment]);
  });

  it("§2 row 4 B→A — backup.ts attachmentsDir: B's backup carries b.png from B's dir and never a.png [FIXED-W2 C-DATA]", async () => {
    expect(await dumped(t.b)).toEqual([BOOK.b.attachment]);
  });
});

describe("§2 row 4 — wallpaper (lib/queries/wallpaper.ts:5 imports attachmentsDir → C-DATA)", () => {
  it("§2 row 4 A→B — wallpaper.ts: A's wallpaper dir is under A's tenant dir, B's under B's, never one shared dir [FIXED-W2 C-DATA]", async () => {
    const { wallpaperDir } = await import("@/lib/queries/wallpaper");
    const da = await t.a.run(() => wallpaperDir());
    const db = await t.b.run(() => wallpaperDir());
    expect({ aOwn: inside(t.a.dirs.dir, da), bOwn: inside(t.b.dirs.dir, db) }).toEqual({ aOwn: true, bOwn: true });
  });

  it("§2 row 4 B→A — wallpaper.ts: B's stored wallpaper path resolves under B's dir, never A's [FIXED-W2 C-DATA]", async () => {
    const { wallpaperPathFor } = await import("@/lib/queries/wallpaper");
    const pb = await t.b.run(() => wallpaperPathFor("wp-b.png"));
    const pa = await t.a.run(() => wallpaperPathFor("wp-b.png"));
    expect({ bOwn: inside(t.b.dirs.dir, pb), aOwn: inside(t.a.dirs.dir, pa) }).toEqual({ bOwn: true, aOwn: true });
  });
});

describe("§2 row 4 — data quality (lib/queries/data-quality.ts:4 imported attachmentsDir → C-DATA)", () => {
  const missing = (book: TwoTenants["a"]) =>
    book.run(async () => {
      const { getDataQualityReport } = await import("@/lib/queries/data-quality");
      return getDataQualityReport().issues.find((i) => i.code === "missing_attachment")?.count ?? 0;
    });

  /** Hide `book`'s own attachment file: only `book` reports it missing; the other book (same account id 1) reads 0. */
  const hideOwn = async (book: TwoTenants["a"], other: TwoTenants["a"], name: string) => {
    const file = path.join(book.dirs.attachments, name);
    const before = { own: await missing(book), other: await missing(other) };
    const aside = `${file}.aside`;
    fs.renameSync(file, aside);
    try {
      return { before, after: { own: await missing(book), other: await missing(other) } };
    } finally {
      fs.renameSync(aside, file);
    }
  };

  it("A→B — A's missing screenshot is A's DQ line only; B (account id 1 too) never reports it", async () => {
    expect(await hideOwn(t.a, t.b, BOOK.a.attachment)).toEqual({ before: { own: 0, other: 0 }, after: { own: 1, other: 0 } });
  });

  it("B→A — B's missing screenshot is B's DQ line only; A never reports it", async () => {
    expect(await hideOwn(t.b, t.a, BOOK.b.attachment)).toEqual({ before: { own: 0, other: 0 }, after: { own: 1, other: 0 } });
  });
});

describe("§2 row 4 — attachments route (app/api/trades/attachments/route.ts:5 imported attachmentsDir → C-DATA)", () => {
  const route = () => import("@/app/api/trades/attachments/route");
  const firstId = (book: TwoTenants["a"]) =>
    book.run(async () => {
      const { db, schema } = await import("@/lib/db");
      return db.select({ id: schema.tradeAttachments.id }).from(schema.tradeAttachments).all()[0].id;
    });
  const serve = async (book: TwoTenants["a"], id: number) =>
    book.run(async () => {
      const res = await (await route()).GET(new Request(`http://localhost/api/trades/attachments?id=${id}`));
      return { status: res.status, body: res.status === 200 ? Buffer.from(await res.arrayBuffer()).toString() : null };
    });

  it("GET A→B / B→A — the same attachment id serves each book's OWN bytes from its own dir", async () => {
    const [ia, ib] = [await firstId(t.a), await firstId(t.b)];
    expect(await serve(t.a, ia)).toEqual({ status: 200, body: `png-bytes-${BOOK.a.attachment}` });
    expect(await serve(t.b, ib)).toEqual({ status: 200, body: `png-bytes-${BOOK.b.attachment}` });
  });

  /** Upload through the real POST in `book`: the bytes land under `book`'s dir and never under `other`'s. */
  const upload = async (book: TwoTenants["a"], other: TwoTenants["a"], tradeId: number, marker: string) => {
    const { POST } = await route();
    const form = new FormData();
    form.set("tradeId", String(tradeId));
    form.set("file", new File([marker], `${marker}.png`, { type: "image/png" }));
    const res = await book.run(() => POST(new Request("http://localhost/api/trades/attachments", { method: "POST", body: form })));
    const json = (await res.json()) as { ok: boolean; id?: number };
    const { db, schema } = await import("@/lib/db");
    const { eq } = await import("drizzle-orm");
    const row = json.id ? await book.run(() => db.select().from(schema.tradeAttachments).where(eq(schema.tradeAttachments.id, json.id!)).get()) : undefined;
    const ownFile = row ? path.join(book.dirs.attachments, row.storedName) : "";
    const out = {
      ok: json.ok,
      underOwn: !!row && fs.existsSync(ownFile) && fs.readFileSync(ownFile, "utf8") === marker,
      underOther: !!row && fs.existsSync(path.join(other.dirs.attachments, row.storedName)),
      otherRows: await other.run(() => db.select().from(schema.tradeAttachments).all().map((r) => r.fileName)),
    };
    // Leave the books as seeded (the backup cases assert exactly one attachment each).
    if (row) {
      await book.run(() => db.delete(schema.tradeAttachments).where(eq(schema.tradeAttachments.id, row.id)).run());
      fs.rmSync(ownFile, { force: true });
    }
    return out;
  };

  it("POST A→B — an upload in A lands under A's attachments dir only; B's rows and dir never see it", async () => {
    expect(await upload(t.a, t.b, ids.a.tradeId, "UP-A")).toEqual({ ok: true, underOwn: true, underOther: false, otherRows: [BOOK.b.attachment] });
  });

  it("POST B→A — an upload in B lands under B's attachments dir only; A's rows and dir never see it", async () => {
    expect(await upload(t.b, t.a, ids.b.tradeId, "UP-B")).toEqual({ ok: true, underOwn: true, underOther: false, otherRows: [BOOK.a.attachment] });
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

  it("web: the path comes from the port (machineFiles().revocation = null), so NO file is probed in either tenant", async () => {
    const { loadRevocationList, resetRevocationCache, revocationCachePath } = await import("@/lib/revocation");
    const probed: string[] = [];
    const exists = vi.spyOn(fs, "existsSync").mockImplementation(function (this: unknown, p: fs.PathLike) {
      probed.push(String(p));
      return false;
    });
    try {
      for (const book of [t.a, t.b]) {
        resetRevocationCache();
        expect(await book.run(() => loadRevocationList())).toBeNull();
      }
    } finally {
      exists.mockRestore();
      resetRevocationCache();
    }
    expect(probed.filter((p) => p.includes("revocation"))).toEqual([]);
    expect(revocationCachePath()).toBeNull();
  });
});

// ── §2 rows 7e / 9 / 10 — lib/jobs/snapshots.ts ──

describe("§2 rows 7e / 10 — daily snapshots (registry: snapshots.ts busyByTenant, was let busy → C-DATA)", () => {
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

  it("§2 row 7e A→B — snapshots.ts busy: B's snapshot job is not queued behind A's (one exclusive chain per process) [FIXED-W2 C-DATA]", async () => {
    expect(await startedDuring(t.a, t.b)).toBe(true);
  });

  it("§2 row 7e B→A — snapshots.ts busy: A's snapshot job is not queued behind B's [FIXED-W2 C-DATA]", async () => {
    expect(await startedDuring(t.b, t.a)).toBe(true);
  });

  /** `first`'s snapshot holds its lease mid-copy while `second` opens/reads its own book and dumps it. */
  const leasedWhileOtherReads = async (first: TwoTenants["a"], second: TwoTenants["a"], firstNote: string, secondNote: string) => {
    const { runSnapshotJob } = await import("@/lib/jobs/snapshots");
    const { dumpDatabase } = await import("@/lib/backup");
    let leasedMid = -1;
    let secondDump: Promise<{ notes: unknown[]; files: string[] }> | null = null;
    const r = await first.run(() =>
      runSnapshotJob({
        now: NOW,
        force: true,
        afterCopy: () => {
          if (secondDump) return;
          leasedMid = t.port.stats().leased;
          // runWithTenant enters `second`'s scope synchronously: B's reads run while A's lease is held.
          secondDump = second.run(() => {
            const d = dumpDatabase(true);
            return { notes: (d.tables.trades as { notes?: string }[]).map((x) => x.notes), files: (d.attachments ?? []).map((x) => x.storedName) };
          });
        },
      }),
    );
    expect(r.ok, r.message).toBe(true);
    const own = fs.readFileSync(path.join(first.dirs.snapshots, r.taken[0]));
    return { leasedMid, second: await secondDump!, firstHasOwn: own.includes(firstNote), firstHasOther: own.includes(secondNote) };
  };

  it("§5.2 concurrency A→B — a leased snapshot backup in A while B reads and backs up its own book: B sees only B, A's file only A", async () => {
    const r = await leasedWhileOtherReads(t.a, t.b, BOOK.a.note, BOOK.b.note);
    expect(r).toEqual({ leasedMid: expect.any(Number), second: { notes: [BOOK.b.note], files: [BOOK.b.attachment] }, firstHasOwn: true, firstHasOther: false });
    expect(r.leasedMid).toBeGreaterThanOrEqual(1);
  });

  it("§5.2 concurrency B→A — a leased snapshot backup in B while A reads and backs up its own book", async () => {
    const r = await leasedWhileOtherReads(t.b, t.a, BOOK.b.note, BOOK.a.note);
    expect(r).toEqual({ leasedMid: expect.any(Number), second: { notes: [BOOK.a.note], files: [BOOK.a.attachment] }, firstHasOwn: true, firstHasOther: false });
    expect(r.leasedMid).toBeGreaterThanOrEqual(1);
  });

  /** Take a daily in `target`, mutate its note, restore the daily: target's note is back, `other` untouched. */
  const restoreIn = async (target: TwoTenants["a"], other: TwoTenants["a"], targetNote: string, otherNote: string) => {
    const { runSnapshotJob, restoreSnapshot } = await import("@/lib/jobs/snapshots");
    const { db, schema } = await import("@/lib/db");
    const notes = () => db.select({ n: schema.trades.notes }).from(schema.trades).all().map((x) => x.n);
    const otherSnapsBefore = fs.readdirSync(other.dirs.snapshots).sort();
    const taken = await target.run(() => runSnapshotJob({ now: NOW, force: true }));
    expect(taken.ok, taken.message).toBe(true);
    await target.run(() => db.update(schema.trades).set({ notes: "MUTATED" }).run());
    const r = await target.run(() => restoreSnapshot(taken.taken[0], { now: NOW }));
    expect(r.ok, r.message).toBe(true);
    return {
      target: await target.run(notes),
      other: await other.run(notes),
      prerestoreInTarget: fs.readdirSync(target.dirs.snapshots).some((n) => n === r.prerestore),
      otherSnapsUnchanged: JSON.stringify(fs.readdirSync(other.dirs.snapshots).sort()) === JSON.stringify(otherSnapsBefore),
      expectedNotes: [targetNote, otherNote],
    };
  };

  // Each: a daily (two worker verifies), a pre-restore snapshot, a verify of the copy and a full
  // restoreDatabase. Measured 2,340-2,776 ms locally on 2026-12-11 (the 8-file guard run) — far over
  // the 300 ms per-it budget; 30 s covers the Windows runner (> 15× slower, AGENTS "Testing").
  it("§5.2 snapshot restore A→B — restoring A's snapshot in A restores A's book only; B's book and snapshots dir are untouched", { timeout: 30_000 }, async () => {
    const r = await restoreIn(t.a, t.b, BOOK.a.note, BOOK.b.note);
    expect(r.target).toEqual([BOOK.a.note]);
    expect(r.other).toEqual([BOOK.b.note]);
    expect({ pre: r.prerestoreInTarget, otherUnchanged: r.otherSnapsUnchanged }).toEqual({ pre: true, otherUnchanged: true });
  });

  it("§5.2 snapshot restore B→A — restoring B's snapshot in B restores B's book only; A's book and snapshots dir are untouched", { timeout: 30_000 }, async () => {
    const r = await restoreIn(t.b, t.a, BOOK.b.note, BOOK.a.note);
    expect(r.target).toEqual([BOOK.b.note]);
    expect(r.other).toEqual([BOOK.a.note]);
    expect({ pre: r.prerestoreInTarget, otherUnchanged: r.otherSnapsUnchanged }).toEqual({ pre: true, otherUnchanged: true });
  });
});
