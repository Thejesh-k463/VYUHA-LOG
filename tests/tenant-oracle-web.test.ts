import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TempDb } from "./helpers/temp-db";
import { openTwoTenants, type TwoTenants } from "./helpers/two-tenants";
import {
  ORACLE_A1, assertLiveFixture, loadOracleConsumers, readOracle, readOracleView, resetOracleBook, seedOracleBook,
  type OracleBook, type OracleSnapshot,
} from "./helpers/oracle-book";

/**
 * v5.0 W1 (lane B-LEAK) — R1-REVIEW "Guard cases to add": the oracle-counted-once book
 * (tests/helpers/oracle-book.ts, the book tests/oracle-counted-once.test.ts states its
 * literals over) run ONCE under VYUHA_EDITION=web, inside runWithTenant for a PROVISIONED
 * tenant, through the resolver-Proxy `db` / `sqlite`. The desktop suite never exercises the
 * Proxy (R1 §9 open point 3: real instances on desktop) — this file is where the six
 * consumers × four views meet it.
 *
 * Subset of the desktop file: the fixture's own liveness check and "the oracle at rest"
 * (every consumer, every view = `book.expected`), not the fifteen operations.
 *
 * Plus the cross-tenant half: the SAME process holds a second tenant B (seeded, empty of
 * oracle rows); B's six consumers must read none of A's book, before and after A's reads.
 *
 * W1 WORKAROUND, named so C-DATA deletes it: seeding deletes one trade through the real
 * /trades delete, which writes a Trash snapshot via `trashDir` — a const B-PORT poisons on
 * web until C-DATA moves lib/trash.ts to `tenantDirs()` (§2 row 4,
 * tests/tenant-leak-data.test.ts). The mock below gives the three consts that per-tenant
 * meaning NOW, as GETTERS over the original `tenantDirs()` (resolved per access, so each
 * tenant gets its own dir). Remove it when C-DATA's importers stop reading the consts.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/db", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...orig,
    get trashDir() {
      return orig.tenantDirs().trash;
    },
    get attachmentsDir() {
      return orig.tenantDirs().attachments;
    },
    get vaultKeyFile() {
      return orig.tenantDirs().vaultKey;
    },
  };
});

let t: TwoTenants;
let T: TempDb;
let book: OracleBook;
let snapA: OracleSnapshot;

// Measured locally 2026-12-11 (vitest --reporter=verbose, this file alone): this hook 6.96 s —
// OVER AGENTS' 3 s budget; it pays two tenant files, the oracle's twelve dynamic consumer imports
// (app routes, actions, tax) and the real seed with its push action and /trades delete (the split
// was not measured). The desktop oracle file's own hook pays the same imports under a 120 s
// timeout. "at rest" 634-660 ms and the B case 635 ms are over the 300 ms per-it budget too; the
// desktop file's "at rest" is 558 ms. The 60 s timeout below is for the Windows runner (> 15× slower).
beforeAll(async () => {
  t = await openTwoTenants("oracle-web");
  const dbmod = await import("@/lib/db");
  // The oracle helpers take a TempDb; on web its db/sqlite are the resolver Proxies, so every
  // call below resolves to whichever tenant's scope it runs in.
  T = {
    db: dbmod.db,
    sqlite: dbmod.sqlite,
    schema: dbmod.schema,
    get attachmentsDir() {
      return dbmod.tenantDirs().attachments;
    },
    dbPath: t.a.dbPath,
    dir: t.a.dirs.dir,
    cleanup: () => t.cleanup(),
  } as TempDb;
  await loadOracleConsumers();
  await t.a.run(async () => {
    resetOracleBook(T);
    book = await seedOracleBook(T);
  });
}, 60_000);

afterAll(() => t?.cleanup());

const totals = (s: OracleSnapshot) => [s.a1, s.a2, s.a3, s.all].map((v) => [v.capital.totalRealised, v.kpi.count, v.person.itrCount, v.ipoBookNet]);

describe("the oracle book under the web edition (resolver Proxy, one provisioned tenant)", () => {
  it("is live in tenant A: the fixture's own invariants hold through the Proxy", async () => {
    await t.a.run(() => assertLiveFixture(book));
  });

  it("the oracle at rest in tenant A: six consumers, four views, every sale counted exactly once (= the desktop literals)", async () => {
    snapA = await t.a.run(() => readOracle(T));
    expect(snapA).toEqual(book.expected);
  });

  it("tenant B, same process, same account ids 1-3: its consumers count NONE of A's sales (B→A), and A still reads its own after B (A→B)", async () => {
    const snapB = await t.b.run(() => readOracle(T));
    // B's book has no realised sale and no IPO: every consumer in every view reads zero.
    for (const row of totals(snapB)) expect(row).toEqual([0, 0, 0, 0]);
    expect(snapB.a1).not.toEqual(book.expected.a1);
    // And B's reads moved nothing in A (one view re-read, for the per-it budget).
    expect(await t.a.run(() => readOracleView(T, ORACLE_A1))).toEqual(book.expected.a1);
  });

  it("the book lives in A's file only", async () => {
    const { sqlite } = await import("@/lib/db");
    const count = () => (sqlite.prepare("SELECT count(*) AS n FROM trades").get() as { n: number }).n;
    expect(await t.a.run(count)).toBeGreaterThan(0);
    expect(await t.b.run(count)).toBe(0);
    expect(path.resolve(await t.a.run(() => sqlite.name))).toBe(path.resolve(t.a.dbPath));
  });
});
