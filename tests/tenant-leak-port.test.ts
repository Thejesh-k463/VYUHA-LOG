import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BOOK, openTwoTenants, seedDistinctBooks, tick, type SeededIds, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W1 (lane B-LEAK) — the storage port keeps two tenant books apart (R1 §5.2 "port").
 *
 * Two web-edition tenants in ONE process, BOTH with account id 1, different books
 * (A = TCS / "ALPHA-A" / +1000, B = INFY / "BRAVO-B" / −500). Every case asserts both
 * directions. These are §2 rows 5 (one module connection) and 8 (migrations only at desktop
 * boot) — B-PORT makes them green IN W1, so they are plain `it` (R1 §5.3), never `it.fails`.
 *
 * Every lib module is imported DYNAMICALLY after openTwoTenants() (tests/helpers/two-tenants.ts).
 */

let t: TwoTenants;
let ids: SeededIds;
let stale: TwoTenants["a"]["id"];
const journalLength = () =>
  (JSON.parse(fs.readFileSync(path.resolve("drizzle/meta/_journal.json"), "utf8")) as { entries: unknown[] }).entries.length;

beforeAll(async () => {
  t = await openTwoTenants("port");
  ids = await seedDistinctBooks(t);
  await lib(); // module-load cost in the hook, not a case (≤ 300 ms per it)
  // Row 8: a third tenant provisioned from an EMPTY (never-migrated) file — "a book from an older
  // build". provision() opens it, so the port's migrate hook runs here (a full migration: in the hook,
  // not the case, for the per-it budget).
  const { default: Database } = await import("better-sqlite3");
  const empty = path.join(t.root, "empty-template.sqlite");
  new Database(empty).close();
  stale = t.ctx.asTenantId("s".repeat(26));
  t.port.provision(stale, { template: empty });
});

afterAll(() => t?.cleanup());

const lib = async () => ({
  ...(await import("@/lib/db")),
  ...(await import("@/lib/queries/accounts")),
  ...(await import("@/lib/queries/trades")),
});

describe("§2 row 5 — one connection per tenant, account id 1 in both books (registry: lib/db/index.ts globalThis globalForDb + connection sqlite → B-PORT, green in W1)", () => {
  it("both books select account id 1 — and each id 1 is its OWN account, never the other book's (A→B and B→A)", async () => {
    const { getSelectedAccountId, getSelectedAccount } = await lib();
    const sel = () => ({ id: getSelectedAccountId(), name: getSelectedAccount()?.name });
    const inA = await t.a.run(sel);
    const inB = await t.b.run(sel);
    // One id in both files: that is the premise of every leak case.
    expect([inA.id, inB.id]).toEqual([1, 1]);
    // ...but two different accounts behind it — one shared book would answer one name twice.
    expect(inA.name).toBe(BOOK.a.account);
    expect(inB.name).toBe(BOOK.b.account);
    expect(inA.name).not.toBe(inB.name);
  });

  it("A reads only A's accounts; B reads only B's (A→B and B→A)", async () => {
    const { getAccounts } = await lib();
    const names = (rows: { name: string }[]) => rows.map((r) => r.name);
    const inA = names(await t.a.run(() => getAccounts()));
    const inB = names(await t.b.run(() => getAccounts()));
    expect(inA).toContain(BOOK.a.account);
    expect(inA).not.toContain(BOOK.b.account);
    expect(inB).toContain(BOOK.b.account);
    expect(inB).not.toContain(BOOK.a.account);
  });

  it("each book's trades and realised KPI are its own (same account id, same trade id space)", async () => {
    const { getTrades } = await lib();
    const book = (rows: { symbol: string; notes: string | null; netPnl: number }[]) => ({
      symbols: rows.map((r) => r.symbol),
      notes: rows.map((r) => r.notes),
      net: rows.reduce((s, r) => s + r.netPnl, 0),
    });
    const inA = book(await t.a.run(() => getTrades()));
    const inB = book(await t.b.run(() => getTrades()));
    expect(inA).toEqual({ symbols: [BOOK.a.symbol], notes: [BOOK.a.note], net: BOOK.a.netPnl });
    expect(inB).toEqual({ symbols: [BOOK.b.symbol], notes: [BOOK.b.note], net: BOOK.b.netPnl });
    // Both first trades are id 1 in their own file: an id is never an identity across tenants.
    expect(ids.a.tradeId).toBe(ids.b.tradeId);
  });

  it("`sqlite.name` is each tenant's own file, under its own dir, and the two differ", async () => {
    const { sqlite } = await lib();
    const nameA = await t.a.run(() => sqlite.name);
    const nameB = await t.b.run(() => sqlite.name);
    expect(path.resolve(nameA)).toBe(path.resolve(t.a.dbPath));
    expect(path.resolve(nameB)).toBe(path.resolve(t.b.dbPath));
    expect(path.resolve(path.dirname(nameA))).toBe(path.resolve(t.a.dirs.dir));
    expect(path.resolve(path.dirname(nameB))).toBe(path.resolve(t.b.dirs.dir));
    expect(nameA).not.toBe(nameB);
  });

  it("a write in B never lands in A, and a write in A never lands in B", async () => {
    const { sqlite } = await lib();
    const count = () => (sqlite.prepare("SELECT count(*) AS n FROM ledger_entries WHERE note = ?").get("PORT-W") as { n: number }).n;
    const insert = () => sqlite.prepare("INSERT INTO ledger_entries (account_id, date, type, amount_paise, note) VALUES (1, '2026-11-03', 'deposit', 100, 'PORT-W')").run();
    await t.b.run(insert);
    expect(await t.b.run(count)).toBe(1);
    expect(await t.a.run(count)).toBe(0);
    await t.a.run(insert);
    await t.a.run(insert);
    expect(await t.a.run(count)).toBe(2);
    expect(await t.b.run(count)).toBe(1);
  });
});

describe("§2 row 8 — a web tenant file from an older build is migrated on first open", () => {
  // (A "both books carry every migration" case was removed: A and B come from an already-migrated
  // template, so it held without migrate-on-open. The case below starts from an UN-migrated file.)
  it("a NEVER-migrated tenant file (provisioned from an empty template) is backed up, then migrated, on its first open — and holds neither A's nor B's book", async () => {
    // `stale` was provisioned in beforeAll from an EMPTY template: its first open ran the migrate hook.
    const { sqlite } = await lib();
    const book = await t.ctx.runWithTenant(stale, () => ({
      applied: (sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n,
      trades: (sqlite.prepare("SELECT count(*) AS n FROM trades").get() as { n: number }).n,
      name: sqlite.name,
    }));
    expect(book.applied).toBe(journalLength());
    expect(book.trades).toBe(0);
    expect(path.resolve(book.name)).not.toBe(path.resolve(t.a.dbPath));
    expect(path.resolve(book.name)).not.toBe(path.resolve(t.b.dbPath));
    const backups = fs.readdirSync(t.port.dirs(stale).backups);
    expect(backups.some((f) => f.startsWith("pre-migrate-") && f.endsWith("-from0.sqlite")), backups.join()).toBe(true);
  });
});

describe("concurrency — interleaved scopes never cross", () => {
  it("200 interleavings: each scope reads its own book after every await (setImmediate + Promise.all)", async () => {
    const { db, schema } = await lib();
    const notesNow = () => db.select({ n: schema.trades.notes }).from(schema.trades).all().map((r) => r.n);
    const seen: string[] = [];
    const one = (book: TwoTenants["a"], want: string, i: number) =>
      book.run(async () => {
        const before = notesNow();
        // A random number of macrotask hops, so the two scopes' continuations interleave.
        for (let k = 0; k < (i * 7 + want.length) % 3; k++) await tick();
        const after = notesNow();
        if (before.join() !== want || after.join() !== want) seen.push(`${i}:${want}:${before}|${after}`);
      });
    const rounds: Promise<void>[] = [];
    for (let i = 0; i < 200; i++) rounds.push(one(t.a, BOOK.a.note, i), one(t.b, BOOK.b.note, i));
    await Promise.all(rounds);
    expect(seen, "a scope read the other tenant's book").toEqual([]);
  });

  it("a scope that awaits keeps its tenant while the other tenant runs in between (A→B and B→A)", async () => {
    const { getAccounts } = await lib();
    const order: string[] = [];
    const scoped = (book: TwoTenants["a"], tag: string) =>
      book.run(async () => {
        order.push(`${tag}:${getAccounts()[0]?.name}`);
        await tick();
        await tick();
        order.push(`${tag}:${getAccounts()[0]?.name}`);
      });
    await Promise.all([scoped(t.a, "A"), scoped(t.b, "B")]);
    await Promise.all([scoped(t.b, "B"), scoped(t.a, "A")]);
    for (const entry of order) {
      const [tag, name] = entry.split(":");
      expect(name, entry).toBe(tag === "A" ? BOOK.a.account : BOOK.b.account);
    }
    expect(order).toHaveLength(8);
  });
});

describe("fail closed — no tenant in scope never falls back to a book", () => {
  const code = (fn: () => unknown): string | undefined => {
    try {
      fn();
      return undefined;
    } catch (e) {
      return (e as { code?: string }).code;
    }
  };

  it("currentTenant(), a drizzle read, a raw read and a scoped query all throw TENANT_MISSING outside any scope", async () => {
    const { db, sqlite, schema, getAccounts, getSelectedAccountId } = await lib();
    expect(code(() => t.ctx.currentTenant())).toBe("TENANT_MISSING");
    expect(code(() => db.select().from(schema.accounts).all())).toBe("TENANT_MISSING");
    expect(code(() => sqlite.prepare("SELECT 1").get())).toBe("TENANT_MISSING");
    expect(code(() => getAccounts())).toBe("TENANT_MISSING");
    expect(code(() => getSelectedAccountId())).toBe("TENANT_MISSING");
  });

  it("a scope that has ended does not leak its tenant into the next tick", async () => {
    const { getAccounts } = await lib();
    let inside: string | undefined;
    await t.a.run(async () => {
      await tick();
      inside = getAccounts()[0]?.name;
    });
    await tick();
    expect(inside).toBe(BOOK.a.account);
    expect(code(() => getAccounts())).toBe("TENANT_MISSING");
  });

  it("an unprovisioned tenant is refused, and no file is created for it", async () => {
    const ghost = t.ctx.asTenantId("c".repeat(26));
    const { getAccounts } = await lib();
    await expect(t.ctx.runWithTenant(ghost, () => getAccounts())).rejects.toMatchObject({ code: "TENANT_NOT_PROVISIONED" });
    expect(fs.existsSync(path.join(t.port.dirs(ghost).dir, "vyuha.sqlite"))).toBe(false);
  });

  it("asTenantId refuses a path-shaped or malformed id (the port never joins an unvalidated string)", async () => {
    for (const raw of ["../" + "a".repeat(23), "A".repeat(26), "a".repeat(25), "", "default/../x"]) {
      expect(() => t.ctx.asTenantId(raw), JSON.stringify(raw)).toThrow();
    }
  });
});
