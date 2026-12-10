// v4.9.0 release-audit fix lane FX-DATA — two restore-transaction rules in
// lib/backup.ts `restoreDatabase` (both restore routes call it: app/api/backup
// and lib/jobs/snapshots.ts restoreSnapshot).
//
//  D6 (SA-F4 / SB2-F1): an envelope that carries `fo_contract_marks` replaces the
//    table, so the machine's `last_fo_marks_date` stamp (the bhavcopy job's
//    once-a-session gate) is cleared; an envelope without the table keeps it.
//  SA-F1 / SB2-F2: an OPEN ticket on an account the restored book does not hold
//    is set aside — cancelled_at stamped, account_id kept, never deleted — the
//    S-B1 clinic-experiments rule.
//
// One temp database for this file (tests/helpers/temp-db.ts).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

let t: TempDb;
let backup: typeof import("@/lib/backup");

beforeAll(async () => {
  t = await openTempDb("fx-data-restore", { seed: true });
  backup = await import("@/lib/backup");
}, 120_000); // temp-db open + migrations; CI is >15x slower
afterAll(() => t?.cleanup());

type Env = ReturnType<typeof import("@/lib/backup").dumpDatabase>;
function without(dump: Env, ...keys: string[]): Env {
  const env = { ...dump, tables: { ...dump.tables } };
  for (const k of keys) delete (env.tables as Record<string, unknown>)[k];
  return env;
}
const stampOf = () => t.db.select({ s: t.schema.settings.lastFoMarksDate }).from(t.schema.settings).get()!.s;

function ticket(accountId: number, extra: Record<string, unknown> = {}): number {
  return t.db
    .insert(t.schema.tradeTickets)
    .values({ accountId, symbol: "INFY", segment: "eq_delivery", side: "long", validThrough: "2026-12-31", thesis: `plan on ${accountId}`, ...extra } as never)
    .returning({ id: t.schema.tradeTickets.id })
    .get().id;
}
const ticketOf = (id: number) => t.db.select().from(t.schema.tradeTickets).where(eq(t.schema.tradeTickets.id, id)).get();
function reset() {
  t.db.delete(t.schema.tradeTickets).run();
  t.db.delete(t.schema.trades).run();
  t.sqlite.prepare("DELETE FROM accounts WHERE id > 1").run();
}

// Every `it` is one full restore (data fixes + rate-card refresh): ~0.6-0.9 s
// locally, over the 300 ms budget by nature, so 30 s like
// tests/restore-orphan-experiments.test.ts.
describe("D6: restore clears last_fo_marks_date when the envelope carries fo_contract_marks", () => {
  it("envelope WITH fo_contract_marks: the stamp is cleared (the job fetches the session again)", () => {
    reset();
    const env = backup.dumpDatabase(false);
    expect(env.tables.fo_contract_marks, "a v4.9 envelope carries the table").toBeDefined();
    t.db.update(t.schema.settings).set({ lastFoMarksDate: "2026-12-09" }).run();
    const r = backup.restoreDatabase(env);
    expect(r.ok, r.message).toBe(true);
    expect(stampOf()).toBeNull();
  }, 30_000);

  it("envelope WITHOUT fo_contract_marks (older build): the table and the stamp both stay", () => {
    reset();
    const env = without(backup.dumpDatabase(false), "fo_contract_marks");
    t.db.update(t.schema.settings).set({ lastFoMarksDate: "2026-12-09" }).run();
    const r = backup.restoreDatabase(env);
    expect(r.ok, r.message).toBe(true);
    expect(stampOf()).toBe("2026-12-09");
  }, 30_000);
});

describe("SA-F1: restore sets aside open tickets on accounts the restored book does not hold", () => {
  it("pre-v4.9 envelope (no trade_tickets): the orphan — even one that WAS linked — is cancelled, account_id kept; own-book and cancelled rows untouched", () => {
    reset();
    const env = without(backup.dumpDatabase(false), "trade_tickets");
    expect((env.tables.accounts as { id: number }[]).map((a) => a.id)).toEqual([1]);
    // This machine, since: a second book with plans on it, and one on Primary.
    t.db.insert(t.schema.accounts).values({ id: 2, name: "Book B", isDefault: false }).run();
    const tradeId = Number(t.db.insert(t.schema.trades).values(tradeRow({ accountId: 2 }) as never).run().lastInsertRowid);
    const orphan = ticket(2);
    const orphanLinked = ticket(2, { symbol: "TCS", matchedTradeId: tradeId, matchSource: "auto", matchedAt: "2026-12-01 10:00:00" });
    const orphanCancelled = ticket(2, { symbol: "HDFCBANK", cancelledAt: "2026-11-01 09:00:00" });
    const own = ticket(1);
    const before = t.db.select().from(t.schema.tradeTickets).all().length;

    const r = backup.restoreDatabase(env);
    expect(r.ok, r.message).toBe(true);

    expect(ticketOf(orphan)!.cancelledAt, "the orphan stays open on a vanished account").not.toBeNull();
    expect(ticketOf(orphan)).toMatchObject({ accountId: 2, thesis: "plan on 2" });
    // The link-clear (trades replaced, no trade_tickets) made it open; then set aside.
    expect(ticketOf(orphanLinked)).toMatchObject({ accountId: 2, matchedTradeId: null });
    expect(ticketOf(orphanLinked)!.cancelledAt).not.toBeNull();
    expect(ticketOf(orphanCancelled)!.cancelledAt, "an already-cancelled stamp is not rewritten").toBe("2026-11-01 09:00:00");
    expect(ticketOf(own)).toMatchObject({ accountId: 1, cancelledAt: null });
    // Set aside, never deleted.
    expect(t.db.select().from(t.schema.tradeTickets).all()).toHaveLength(before);
  }, 30_000);

  it("an envelope that carries the ticket's account changes nothing", () => {
    reset();
    t.db.insert(t.schema.accounts).values({ id: 2, name: "Book B", isDefault: false }).run();
    const env = without(backup.dumpDatabase(false), "trade_tickets");
    const onB = ticket(2);
    const r = backup.restoreDatabase(env);
    expect(r.ok, r.message).toBe(true);
    expect(ticketOf(onB)).toMatchObject({ accountId: 2, cancelledAt: null });
  }, 30_000);
});
