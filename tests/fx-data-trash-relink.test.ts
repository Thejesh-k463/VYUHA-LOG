// v4.9.0 release-audit FX-DATA (SA-F3): a Trash restore re-links a ticket by
// the id stored in the envelope's `ticketRefs`. A ticket id is a rowid, so after
// a cross-machine backup restore the same id can name an UNRELATED ticket of the
// same account — and the restore would then "prove" that plan for a trade it
// never described. lib/trash.ts now requires the ticket to name the trade's
// instrument (`sameInstrument`, the matcher's rule, D1 expiry pair included) on
// the trade's side, else the ref is dropped.
// One temp database for this file (tests/helpers/temp-db.ts).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

let t: TempDb;
let del: typeof import("@/lib/queries/delete");
let trash: typeof import("@/lib/trash");

beforeAll(async () => {
  t = await openTempDb("fx-data-trash-relink", { seed: true });
  del = await import("@/lib/queries/delete");
  trash = await import("@/lib/trash");
}, 120_000); // temp-db open + migrations; CI is >15x slower
afterAll(() => t?.cleanup());

let n = 0;
function addTrade(symbol: string, over: Record<string, unknown> = {}): number {
  return t.db
    .insert(t.schema.trades)
    .values(
      tradeRow({
        accountId: 1, broker: "zerodha", segment: "eq_delivery", symbol, tradingsymbol: symbol, side: "long",
        buyQty: 10, avgBuyPrice: 100, buyValue: 1000, buyDate: "2026-12-08", entryTime: "10:15",
        sellQty: 10, avgSellPrice: 110, sellValue: 1100, sellDate: "2026-12-09",
        grossPnl: 100, netPnl: 100, isOpen: false, dedupHash: `fxr-${++n}`,
        ...over,
      }) as never,
    )
    .returning({ id: t.schema.trades.id })
    .get()!.id;
}
/** A ticket already linked to `tradeId` (the matcher's or the user's link). */
function linkedTicket(symbol: string, tradeId: number, over: Record<string, unknown> = {}): number {
  return t.db
    .insert(t.schema.tradeTickets)
    .values({
      accountId: 1, symbol, segment: "eq_delivery", side: "long", validThrough: "2026-12-31",
      createdAt: "2026-12-08 03:30:00", matchedTradeId: tradeId, matchSource: "auto", matchedAt: "2026-12-08 05:00:00",
      ...over,
    } as never)
    .returning({ id: t.schema.tradeTickets.id })
    .get().id;
}
const linkOf = (id: number) => t.db.select().from(t.schema.tradeTickets).all().find((r) => r.id === id)?.matchedTradeId ?? null;

/** delete → (what happened to the ticket row meanwhile) → Trash restore; the ticket's link after. */
function roundTrip(tradeId: number, ticketId: number, meanwhile?: () => void): number | null {
  const res = del.deleteTradesByIds([tradeId], "test");
  expect(res.ok).toBe(true);
  expect(linkOf(ticketId)).toBeNull();
  meanwhile?.();
  const back = trash.restoreTrashSnapshot(res.snapshotId!);
  expect(back.ok, back.message).toBe(true);
  return linkOf(ticketId);
}

describe("Trash restore re-links a ticket only when it still names the trade (SA-F3)", () => {
  it("same machine, same ticket: the link comes back (control)", () => {
    const tr = addTrade("RELINKOK");
    const k = linkedTicket("RELINKOK", tr);
    expect(roundTrip(tr, k)).toBe(tr);
  });

  it("the id now names a ticket for ANOTHER instrument (cross-machine restore): the ref is dropped", () => {
    const tr = addTrade("RELINKA");
    const k = linkedTicket("RELINKA", tr);
    const after = roundTrip(tr, k, () => {
      t.sqlite.prepare("UPDATE trade_tickets SET symbol = 'UNRELATED', thesis = 'someone else''s plan' WHERE id = ?").run(k);
    });
    expect(after, "an unrelated ticket was linked to the restored trade").toBeNull();
  });

  it("the id now names a ticket for the same instrument on the OTHER side: the ref is dropped", () => {
    const tr = addTrade("RELINKS");
    const k = linkedTicket("RELINKS", tr);
    const after = roundTrip(tr, k, () => {
      t.sqlite.prepare("UPDATE trade_tickets SET side = 'short' WHERE id = ?").run(k);
    });
    expect(after, "a short plan was linked to a long trade").toBeNull();
  });

  it("RECORDED COST: a manual link the matcher could never make (an F&O ticket with no contract expiry) is not restored", () => {
    // linkTicket checks no instrument, so the user may link this pair; the
    // restore cannot tell it from an unrelated ticket under a reused id and
    // drops it. The ticket stays; the user re-links. (FX-DATA report.)
    const tr = addTrade("FXBANK", {
      segment: "fo_options", instrumentType: "option", exchange: "NFO", expiry: "2026-12-30", strike: 50000, optionType: "PE", tradingsymbol: "FXBANK50000PE",
    });
    const k = linkedTicket("FXBANK", tr, { segment: "index_option", exchange: "NFO", contractExpiry: null, strike: 50000, optionType: "PE", matchSource: "manual" });
    expect(roundTrip(tr, k)).toBeNull();
  });

  it("a holiday-shifted F&O contract (ticket on the scheduled day, trade on the actual) still re-links via the stored pair", () => {
    t.db
      .insert(t.schema.foContractMarks)
      .values({ tradDt: "2026-12-22", tckrSymb: "FXNIFTY", instr: "IDO", xpryDt: "2026-12-24", actlXpryDt: "2026-12-23", strikePaise: 2400000, optnTp: "CE", clsPric: 10, sourceSha256: "x" } as never)
      .run();
    const tr = addTrade("FXNIFTY", {
      segment: "fo_options", instrumentType: "option", exchange: "NFO", expiry: "2026-12-23", strike: 24000, optionType: "CE", tradingsymbol: "FXNIFTY24000CE",
    });
    const k = linkedTicket("FXNIFTY", tr, { segment: "index_option", exchange: "NFO", contractExpiry: "2026-12-24", strike: 24000, optionType: "CE" });
    expect(roundTrip(tr, k)).toBe(tr);
  });
});
