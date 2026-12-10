import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W2 B-TICKET (FE-01) — the ticket LINK through every lifecycle site
 * (W2-A "16 sequences"; no FK, so each site handles the link explicitly):
 *   delete → Trash restore re-links via ticketRefs;
 *   delete → re-import (same hash) → matcher links the NEW id; the Trash restore
 *     is skipped by dedup and the link stays on the new id (counted once);
 *   broker-remove → restore re-links;
 *   account purge snapshots the tickets whole → restore brings them back linked;
 *   merge: a ticket on a dropped duplicate is re-pointed at the survivor, and the
 *     source's other tickets MOVE with the account;
 *   backup restore of a pre-W2 envelope (no trade_tickets) leaves NO ticket
 *     pointing at a replaced trade id (session ruling).
 * ONE temp database for the file.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let t: TempDb;
let tickets: typeof import("@/lib/queries/trade-tickets");
let del: typeof import("@/lib/queries/delete");
let trash: typeof import("@/lib/trash");
let accdel: typeof import("@/lib/queries/account-delete");
let backup: typeof import("@/lib/backup");

beforeAll(async () => {
  t = await openTempDb("ticket-lifecycle", { seed: true });
  tickets = await import("@/lib/queries/trade-tickets");
  del = await import("@/lib/queries/delete");
  trash = await import("@/lib/trash");
  accdel = await import("@/lib/queries/account-delete");
  backup = await import("@/lib/backup");
  for (const [id, name] of [[2, "Purged"], [3, "Merged"], [4, "Target"]] as [number, string][]) {
    t.db.insert(t.schema.accounts).values({ id, name }).run();
  }
  select(1);
}, 30_000); // measured 1.1 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

function select(accountId: number) {
  t.db.update(t.schema.settings).set({ selectedAccountId: accountId }).run();
}

let n = 0;
function addTrade(accountId: number, symbol: string, over: Record<string, unknown> = {}): number {
  return t.db
    .insert(t.schema.trades)
    .values(
      tradeRow({
        accountId, broker: "zerodha", segment: "eq_delivery", symbol, tradingsymbol: symbol, side: "long",
        buyQty: 10, avgBuyPrice: 100, buyValue: 1000, buyDate: "2026-12-08", entryTime: "10:15",
        sellQty: 10, avgSellPrice: 110, sellValue: 1100, sellDate: "2026-12-09",
        grossPnl: 100, netPnl: 100, isOpen: false, dedupHash: `life-${++n}`,
        ...over,
      }),
    )
    .returning({ id: t.schema.trades.id })
    .get()!.id;
}

function addTicket(accountId: number, symbol: string): number {
  select(accountId);
  const res = tickets.createTicket({ symbol, segment: "eq_delivery", side: "long", plannedEntry: 100 });
  if (!res.ok) throw new Error(res.message);
  t.sqlite.prepare("UPDATE trade_tickets SET created_at = '2026-12-08 03:30:00', valid_through = '2026-12-31' WHERE id = ?").run(res.id);
  return res.id;
}

const link = (id: number) => t.db.select().from(t.schema.tradeTickets).all().find((r) => r.id === id) ?? null;

describe("ticket links through the lifecycle", () => {
  it("delete → Trash restore: unlinked on delete, re-linked on restore", () => {
    const tr = addTrade(1, "DELREST");
    const k = addTicket(1, "DELREST");
    tickets.runTicketMatcher(1);
    expect(link(k)?.matchedTradeId).toBe(tr);
    const res = del.deleteTradesByIds([tr], "test");
    expect(res.ok).toBe(true);
    expect(link(k)?.matchedTradeId, "no dangling link after the delete").toBeNull();
    const back = trash.restoreTrashSnapshot(res.snapshotId!);
    expect(back.ok).toBe(true);
    expect([link(k)?.matchedTradeId, link(k)?.matchSource]).toEqual([tr, "auto"]);
  });

  it("delete → re-import same hash: the matcher links the NEW id; the restore is skipped, the link stays (once)", () => {
    const tr = addTrade(1, "REIMP", { dedupHash: "life-reimp" });
    const k = addTicket(1, "REIMP");
    tickets.runTicketMatcher(1);
    const res = del.deleteTradesByIds([tr], "test");
    const again = addTrade(1, "REIMP", { dedupHash: "life-reimp" });
    tickets.runTicketMatcher(1);
    expect(link(k)?.matchedTradeId).toBe(again);
    trash.restoreTrashSnapshot(res.snapshotId!);
    expect(link(k)?.matchedTradeId).toBe(again);
    const holders = t.db.select().from(t.schema.tradeTickets).all().filter((r) => r.matchedTradeId === again || r.matchedTradeId === tr);
    expect(holders).toHaveLength(1);
  });

  it("broker-remove → restore re-links", () => {
    select(4);
    const tr = addTrade(4, "BRKREM", { broker: "groww" });
    const k = addTicket(4, "BRKREM");
    tickets.runTicketMatcher(4);
    expect(link(k)?.matchedTradeId).toBe(tr);
    const res = trash.removeBrokerRows({ accountId: 4, broker: "groww" });
    expect(res.removed.trades).toBe(1);
    expect(link(k)?.matchedTradeId).toBeNull();
    trash.restoreTrashSnapshot(res.snapshotId);
    expect(link(k)?.matchedTradeId).toBe(tr);
  });

  it("account purge snapshots the tickets whole; the restore brings them back linked", () => {
    const tr = addTrade(2, "PURGE");
    const k = addTicket(2, "PURGE");
    tickets.runTicketMatcher(2);
    select(1);
    const res = accdel.deleteAccount({ accountId: 2, mode: "purge", connections: "delete" });
    expect(res.ok).toBe(true);
    expect(link(k), "the ticket goes with its account").toBeNull();
    const back = trash.restoreTrashSnapshot(res.snapshotId!);
    expect(back.ok).toBe(true);
    expect([link(k)?.accountId, link(k)?.matchedTradeId]).toEqual([2, tr]);
  });

  it("merge: a ticket on a dropped duplicate is re-pointed at the survivor; the rest move with the account", () => {
    const survivor = addTrade(4, "MERGEDUP", { dedupHash: "life-merge-dup" });
    const dup = addTrade(3, "MERGEDUP", { dedupHash: "life-merge-dup" });
    const other = addTrade(3, "MERGEOWN");
    const kDup = addTicket(3, "MERGEDUP");
    const kOwn = addTicket(3, "MERGEOWN");
    tickets.runTicketMatcher(3);
    expect([link(kDup)?.matchedTradeId, link(kOwn)?.matchedTradeId]).toEqual([dup, other]);
    select(1);
    const res = accdel.deleteAccount({ accountId: 3, mode: "merge", targetId: 4, connections: "delete" });
    expect(res.ok).toBe(true);
    expect([link(kDup)?.accountId, link(kDup)?.matchedTradeId]).toEqual([4, survivor]);
    expect([link(kOwn)?.accountId, link(kOwn)?.matchedTradeId]).toEqual([4, other]);
  });

  it("merge where the survivor already has a ticket: the duplicate's ticket is unlinked, moves, and the un-merge does NOT link it across accounts", () => {
    t.db.insert(t.schema.accounts).values({ id: 5, name: "Merged-2" }).run();
    const survivor = addTrade(4, "MERGEHELD", { dedupHash: "life-merge-held" });
    const kSurv = addTicket(4, "MERGEHELD");
    tickets.runTicketMatcher(4);
    expect(link(kSurv)?.matchedTradeId).toBe(survivor);
    const dup = addTrade(5, "MERGEHELD", { dedupHash: "life-merge-held" });
    const kDup = addTicket(5, "MERGEHELD");
    tickets.runTicketMatcher(5);
    expect(link(kDup)?.matchedTradeId).toBe(dup);
    select(1);
    const res = accdel.deleteAccount({ accountId: 5, mode: "merge", targetId: 4, connections: "delete" });
    expect(res.ok).toBe(true);
    expect([link(kDup)?.accountId, link(kDup)?.matchedTradeId, link(kSurv)?.matchedTradeId]).toEqual([4, null, survivor]);
    const back = trash.restoreTrashSnapshot(res.snapshotId!);
    expect(back.ok).toBe(true);
    const dupBack = t.db.select().from(t.schema.trades).all().find((r) => r.id === dup);
    expect(dupBack?.accountId).toBe(5);
    // L7: the restored duplicate comes back WITHOUT a ticket — never one from another account.
    const k = link(kDup)!;
    expect(k.matchedTradeId == null || k.accountId === dupBack?.accountId).toBe(true);
    expect(k.matchedTradeId).toBeNull();
  });

  it("backup restore of a pre-W2 envelope (no trade_tickets): no ticket names a replaced trade id", () => {
    const linkedBefore = t.db.select().from(t.schema.tradeTickets).all().filter((r) => r.matchedTradeId != null);
    expect(linkedBefore.length).toBeGreaterThan(0);
    const ticketCount = t.db.select().from(t.schema.tradeTickets).all().length;
    const dump = backup.dumpDatabase(false) as unknown as { tables: Record<string, unknown> };
    delete dump.tables.trade_tickets;
    const res = backup.restoreDatabase(dump);
    expect(res.ok, res.message).toBe(true);
    const after = t.db.select().from(t.schema.tradeTickets).all();
    expect(after.length, "the tickets themselves stand").toBe(ticketCount);
    expect(after.filter((r) => r.matchedTradeId != null)).toEqual([]);
  });

  it("backup restore of a v4.9 envelope (carries trade_tickets): the links come back as saved", () => {
    const k = addTicket(1, "BKP49");
    const tr = addTrade(1, "BKP49");
    tickets.runTicketMatcher(1);
    expect(link(k)?.matchedTradeId).toBe(tr);
    const dump = backup.dumpDatabase(false);
    const res = backup.restoreDatabase(dump);
    expect(res.ok, res.message).toBe(true);
    expect(link(k)?.matchedTradeId).toBe(tr);
  });
});
