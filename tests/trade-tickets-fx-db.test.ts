import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";
import { verdictFor, secondsOfTime } from "@/lib/domain/trade-ticket";

/**
 * v4.9.0 fix lane FX-UI-b — tickets through the real query layer (ONE temp DB):
 *   D9 / MA-F2: the view's fill price AND fill date come from the EARLIEST
 *     kind='entry' leg by (tradeDate, seq) — the fill the ticket planned — not the
 *     parent's weighted average of every tranche; no legs → the parent's average
 *     for the ticket's side (mutant Q1: long AND short).
 *   Q3: the matcher skips a trade another ticket already holds, and the run's
 *     other links survive (the unique index would otherwise abort the batch).
 *   Q4: linkTicket refuses a trade in another account.
 *   Q5: createTicket refuses a validThrough before today.
 *   T1: a ticket written in the same second as the fill reads "after".
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let t: TempDb;
let q: typeof import("@/lib/queries/trade-tickets");

beforeAll(async () => {
  t = await openTempDb("trade-tickets-fx", { seed: true });
  q = await import("@/lib/queries/trade-tickets");
  t.db.insert(t.schema.accounts).values({ id: 2, name: "Second", isDefault: false }).run();
  t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
}, 30_000); // a migrated temp DB; CI is >15x slower than a dev machine on SQLite-file work
afterAll(() => t?.cleanup());

const NOW = new Date("2026-12-07T03:00:00Z"); // 08:30 IST, 7 Dec
const setCreated = (id: number, at: string) =>
  t.sqlite.prepare("UPDATE trade_tickets SET created_at = ?, valid_through = ? WHERE id = ?").run(at, "2026-12-31", id);
const ticketRow = (id: number) => t.db.select().from(t.schema.tradeTickets).all().find((r) => r.id === id)!;
const addTrade = (over: Record<string, unknown>): number =>
  t.db.insert(t.schema.trades).values(tradeRow({ accountId: 1, ...over })).returning({ id: t.schema.trades.id }).get().id;
const addLegs = (tradeId: number, legs: { kind: "entry" | "exit"; seq: number; tradeDate: string; tradeTime?: string; qty: number; price: number }[]) =>
  t.db.insert(t.schema.tradeLegs).values(legs.map((l) => ({ tradeId, ...l }))).run();
function ticket(symbol: string, side: "long" | "short"): number {
  const k = q.createTicket({ symbol, segment: "eq_delivery", side }, NOW);
  if (!k.ok) throw new Error(k.message);
  setCreated(k.id, "2026-12-08 03:30:00"); // 09:00 IST, 8 Dec
  t.sqlite.prepare("UPDATE trade_tickets SET decision_price = 98 WHERE id = ?").run(k.id); // ₹98 (a per-unit price, REAL)
  return k.id;
}
const view = (id: number) => q.listTicketViews("2026-12-10").find((v) => v.id === id)!;

describe("D9 / MA-F2 — the ticket's fill is the FIRST entry tranche", () => {
  it("staged long: price and date of tranche 1, not the parent's weighted average", () => {
    const k = ticket("STGL", "long");
    const tr = addTrade({ symbol: "STGL", tradingsymbol: "STGL", side: "long", staged: true, buyQty: 20, avgBuyPrice: 110, buyDate: "2026-12-08", entryTime: "10:15", isOpen: true });
    addLegs(tr, [
      { kind: "entry", seq: 1, tradeDate: "2026-12-08", tradeTime: "10:15", qty: 10, price: 100 },
      { kind: "entry", seq: 2, tradeDate: "2026-12-09", tradeTime: "11:00", qty: 10, price: 120 },
    ]);
    expect(q.linkTicket(k, tr).ok).toBe(true);
    expect(view(k).trade).toMatchObject({ fillPrice: 100, fillDate: "2026-12-08", verdict: "planned", lead: "1h 15m", gap: { perUnit: 2, pct: 2.04 } });
  });

  it("a tranche whose DATE was edited earlier than seq 1 is the first fill (tradeDate before seq)", () => {
    const k = ticket("STGE", "long");
    const tr = addTrade({ symbol: "STGE", tradingsymbol: "STGE", side: "long", staged: true, buyQty: 20, avgBuyPrice: 110, buyDate: "2026-12-09", entryTime: "11:00", isOpen: true });
    addLegs(tr, [
      { kind: "entry", seq: 1, tradeDate: "2026-12-09", tradeTime: "11:00", qty: 10, price: 120 },
      { kind: "entry", seq: 2, tradeDate: "2026-12-08", tradeTime: "10:15", qty: 10, price: 100 },
    ]);
    expect(q.linkTicket(k, tr).ok).toBe(true);
    expect(view(k).trade).toMatchObject({ fillPrice: 100, fillDate: "2026-12-08" });
  });

  it("staged SHORT: the first SALE tranche, not the average sale (mutant Q1, short case)", () => {
    const k = ticket("STGS", "short");
    const tr = addTrade({ symbol: "STGS", tradingsymbol: "STGS", side: "short", staged: true, sellQty: 20, avgSellPrice: 190, sellDate: "2026-12-08", entryTime: "10:15", isOpen: true });
    addLegs(tr, [
      { kind: "entry", seq: 1, tradeDate: "2026-12-08", tradeTime: "10:15", qty: 10, price: 200 },
      { kind: "entry", seq: 2, tradeDate: "2026-12-09", tradeTime: "11:00", qty: 10, price: 180 },
    ]);
    expect(q.linkTicket(k, tr).ok).toBe(true);
    expect(view(k).trade).toMatchObject({ fillPrice: 200, fillDate: "2026-12-08", verdict: "planned" });
  });

  it("no legs: the parent's average for the ticket's SIDE — long reads the buy, short the sale (mutant Q1)", () => {
    const kl = ticket("FLTL", "long");
    const tl = addTrade({ symbol: "FLTL", tradingsymbol: "FLTL", side: "long", buyQty: 5, avgBuyPrice: 101, buyDate: "2026-12-08", sellQty: 5, avgSellPrice: 130, sellDate: "2026-12-09", entryTime: "10:15", isOpen: false });
    const ks = ticket("FLTS", "short");
    const ts = addTrade({ symbol: "FLTS", tradingsymbol: "FLTS", side: "short", sellQty: 5, avgSellPrice: 205, sellDate: "2026-12-08", buyQty: 5, avgBuyPrice: 150, buyDate: "2026-12-09", entryTime: "10:15", isOpen: false });
    expect(q.linkTicket(kl, tl).ok && q.linkTicket(ks, ts).ok).toBe(true);
    expect(view(kl).trade).toMatchObject({ fillPrice: 101, fillDate: "2026-12-08" });
    expect(view(ks).trade).toMatchObject({ fillPrice: 205, fillDate: "2026-12-08" });
  });
});

describe("mutation survivors Q3 / Q4 / Q5", () => {
  it("Q3: the matcher skips a trade another ticket holds, and the run's other links land", () => {
    const tr = addTrade({ symbol: "HELD", tradingsymbol: "HELD", side: "long", buyQty: 1, avgBuyPrice: 10, buyDate: "2026-12-08", entryTime: "10:15", isOpen: true });
    const holder = ticket("HELD", "long");
    t.sqlite.prepare("UPDATE trade_tickets SET created_at = '2026-12-08 06:00:00' WHERE id = ?").run(holder); // after the fill
    expect(q.linkTicket(holder, tr).ok).toBe(true);
    const eager = ticket("HELD", "long"); // written BEFORE the fill: eligible, but the trade is held
    const other = ticket("FREE", "long");
    const free = addTrade({ symbol: "FREE", tradingsymbol: "FREE", side: "long", buyQty: 1, avgBuyPrice: 10, buyDate: "2026-12-08", entryTime: "10:15", isOpen: true });
    let links: ReturnType<typeof q.runTicketMatcher> = [];
    expect(() => { links = q.runTicketMatcher(1); }).not.toThrow();
    expect(links).toContainEqual({ ticketId: other, tradeId: free });
    expect(links.some((l) => l.tradeId === tr)).toBe(false);
    expect(ticketRow(other).matchedTradeId).toBe(free);
    expect(ticketRow(eager).matchedTradeId).toBeNull();
    expect(ticketRow(holder).matchedTradeId).toBe(tr);
  });

  it("Q4: linkTicket refuses a trade in another account, and the ticket stays unlinked", () => {
    const k = ticket("XACC", "long");
    const foreign = addTrade({ accountId: 2, symbol: "XACC", tradingsymbol: "XACC", side: "long", buyQty: 1, avgBuyPrice: 10, buyDate: "2026-12-08", isOpen: true });
    const res = q.linkTicket(k, foreign);
    expect(res).toEqual({ ok: false, message: "That trade is not in this ticket's account." });
    expect(ticketRow(k).matchedTradeId).toBeNull();
  });

  it("Q5: createTicket refuses a validThrough before today and stores nothing; today itself is accepted", () => {
    const before = t.db.select().from(t.schema.tradeTickets).all().length;
    const res = q.createTicket({ symbol: "PAST", segment: "eq_delivery", side: "long", validThrough: "2026-12-06" }, NOW);
    expect(res).toEqual({ ok: false, message: "Valid through cannot be before today." });
    expect(t.db.select().from(t.schema.tradeTickets).all()).toHaveLength(before);
    expect(q.createTicket({ symbol: "PAST", segment: "eq_delivery", side: "long", validThrough: "2026-12-07" }, NOW).ok).toBe(true);
  });
});

describe("T1 — the same second is not before", () => {
  it("a ticket written in the fill's own second reads 'after'; one second earlier reads 'planned'", () => {
    const fill = { date: "2026-12-08", seconds: secondsOfTime("10:15:00") };
    expect(verdictFor("2026-12-08 04:45:00", fill)).toBe("after"); // 10:15:00 IST
    expect(verdictFor("2026-12-08 04:44:59", fill)).toBe("planned");
  });
});
