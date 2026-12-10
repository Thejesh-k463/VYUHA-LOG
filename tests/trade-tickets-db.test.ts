import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { openTempDb, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W2 FE-01 — trade_tickets through the real query layer and the
 * after-commit seam (ONE temp database for the file):
 *   - a write is refused under All accounts (invariant 9);
 *   - the seam links a ticket written before the fill, account-wide;
 *   - the matcher with {accountId} only, run twice after an import, gives the
 *     same links (W2-A gate +1);
 *   - manual entry (accountId null) still links, in the ticket's own account only;
 *   - an unlink switches auto-match off for good.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let t: TempDb;
let q: typeof import("@/lib/queries/trade-tickets");
let seam: typeof import("@/lib/import/after-commit");

beforeAll(async () => {
  t = await openTempDb("trade-tickets", { seed: true });
  q = await import("@/lib/queries/trade-tickets");
  seam = await import("@/lib/import/after-commit");
  t.sqlite.prepare("INSERT OR IGNORE INTO accounts (id, name) VALUES (2, 'Second')").run();
  t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
}, 120_000); // measured 0.8 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

let hash = 0;
function addTrade(o: { accountId?: number; symbol?: string; buyDate?: string; entryTime?: string | null }): number {
  const row = t.db
    .insert(t.schema.trades)
    .values({
      accountId: o.accountId ?? 1,
      broker: "zerodha",
      bucket: "equity",
      segment: "eq_delivery",
      instrumentType: "equity",
      exchange: "NSE",
      symbol: o.symbol ?? "RELIANCE",
      tradingsymbol: o.symbol ?? "RELIANCE",
      side: "long",
      buyQty: 10,
      avgBuyPrice: 1300,
      buyDate: o.buyDate ?? "2026-12-08",
      entryTime: o.entryTime === undefined ? "10:15" : o.entryTime,
      isOpen: true,
      dedupHash: `tt-${++hash}`,
    })
    .returning({ id: t.schema.trades.id })
    .get();
  return row.id;
}
const setCreated = (id: number, at: string) =>
  t.sqlite.prepare("UPDATE trade_tickets SET created_at = ?, valid_through = ? WHERE id = ?").run(at, "2026-12-31", id);
const eqId = (id: number) => sql`id = ${id}`;
const ticketRow = (id: number) => t.db.select().from(t.schema.tradeTickets).all().find((r) => r.id === id)!;

describe("trade_tickets — query layer + after-commit seam", () => {
  it("All accounts: the write is refused, nothing stored", () => {
    t.db.update(t.schema.settings).set({ selectedAccountId: 0 }).run();
    const res = q.createTicket({ symbol: "RELIANCE", segment: "eq_delivery", side: "long" });
    expect(res.ok).toBe(false);
    expect(res.ok === false && res.forbidden).toBe(true);
    expect(t.db.select().from(t.schema.tradeTickets).all()).toHaveLength(0);
    t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
  });

  it("risk budget: null when none typed (null is not 0), rupees round-trip", () => {
    const a = q.createTicket({ symbol: "TCS", segment: "eq_delivery", side: "long" });
    const b = q.createTicket({ symbol: "TCS", segment: "eq_delivery", side: "long", riskAmount: 1250.5 });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(ticketRow(a.id).riskAmount).toBeNull();
    expect(ticketRow(b.id).riskAmount).toBe(1250.5);
    expect(t.sqlite.prepare("SELECT risk_amount_paise p FROM trade_tickets WHERE id = ?").get(b.id)).toEqual({ p: 125050 });
    q.cancelTicket(a.id);
    q.cancelTicket(b.id);
  });

  it("an F&O ticket without an expiry is refused", () => {
    const res = q.createTicket({ symbol: "NIFTY", segment: "index_option", side: "long", optionType: "CE", strike: 24000 });
    expect(res.ok).toBe(false);
  });

  it("the seam links a ticket written before the fill; a second matcher run changes nothing", () => {
    const k = q.createTicket({ symbol: "RELIANCE", segment: "eq_delivery", side: "long", plannedEntry: 1300 });
    expect(k.ok).toBe(true);
    if (!k.ok) return;
    setCreated(k.id, "2026-12-08 03:30:00"); // 09:00 IST
    const tradeId = addTrade({});
    seam.afterCommit({ accountId: 1, source: "file-import", added: 1 });
    const linked = ticketRow(k.id);
    expect(linked.matchedTradeId).toBe(tradeId);
    expect(linked.matchSource).toBe("auto");
    const before = t.sqlite.prepare("SELECT id, matched_trade_id, matched_at FROM trade_tickets ORDER BY id").all();
    expect(q.runTicketMatcher(1)).toEqual([]);
    expect(t.sqlite.prepare("SELECT id, matched_trade_id, matched_at FROM trade_tickets ORDER BY id").all()).toEqual(before);
  });

  it("added 0 → the seam does not run the matcher", () => {
    const k = q.createTicket({ symbol: "INFY", segment: "eq_delivery", side: "long" });
    if (!k.ok) throw new Error(k.message);
    setCreated(k.id, "2026-12-08 03:30:00");
    addTrade({ symbol: "INFY" });
    seam.afterCommit({ accountId: 1, source: "file-import", added: 0, closedWhole: 1 });
    expect(ticketRow(k.id).matchedTradeId).toBeNull();
    // the next commit that adds picks it up
    seam.afterCommit({ accountId: 1, source: "file-import", added: 1 });
    expect(ticketRow(k.id).matchedTradeId).not.toBeNull();
  });

  it("manual entry (accountId null): links, but only inside the ticket's own account", () => {
    const k = q.createTicket({ symbol: "HDFCBANK", segment: "eq_delivery", side: "long" });
    if (!k.ok) throw new Error(k.message);
    setCreated(k.id, "2026-12-08 03:30:00");
    addTrade({ symbol: "HDFCBANK", accountId: 2 });
    seam.afterCommit({ accountId: null, source: "manual", added: 1 });
    expect(ticketRow(k.id).matchedTradeId, "a trade in account 2 never takes account 1's ticket").toBeNull();
    const own = addTrade({ symbol: "HDFCBANK", accountId: 1 });
    seam.afterCommit({ accountId: null, source: "manual", added: 1 });
    expect(ticketRow(k.id).matchedTradeId).toBe(own);
  });

  it("cancel / thesis / grade store what they say; grade only on a CLOSED matched trade", () => {
    const k = q.createTicket({ symbol: "ITC", segment: "eq_delivery", side: "long", thesis: "breakout" });
    if (!k.ok) throw new Error(k.message);
    expect(q.setThesis(k.id, "  retest  ").ok).toBe(true);
    expect(ticketRow(k.id).thesis).toBe("retest");
    expect(q.gradeTicket(k.id, "right", null).ok, "unmatched: refused").toBe(false);
    setCreated(k.id, "2026-12-08 03:30:00");
    const tr = addTrade({ symbol: "ITC" });
    q.runTicketMatcher(1);
    expect(q.gradeTicket(k.id, "right", null).ok, "open trade: refused").toBe(false);
    t.db.update(t.schema.trades).set({ isOpen: false, sellQty: 10, sellDate: "2026-12-09" }).where(eqId(tr)).run();
    expect(q.gradeTicket(k.id, "partly", " stop too tight ").ok).toBe(true);
    const g = ticketRow(k.id);
    expect([g.grade, g.gradeNote, g.gradedAt != null]).toEqual(["partly", "stop too tight", true]);
    expect(q.cancelTicket(k.id).ok, "a matched ticket cannot be cancelled").toBe(false);
    const c = q.createTicket({ symbol: "ITC", segment: "eq_delivery", side: "long" });
    if (!c.ok) throw new Error(c.message);
    expect(q.cancelTicket(c.id).ok).toBe(true);
    expect(ticketRow(c.id).cancelledAt).not.toBeNull();
    t.db.update(t.schema.settings).set({ selectedAccountId: 0 }).run();
    expect(q.cancelTicket(c.id).ok, "All accounts: refused").toBe(false);
    t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
  });

  it("a note saves WITHOUT a grade (owner 2026-12-10, UB-F5) and never touches grade / gradedAt", () => {
    const k = q.createTicket({ symbol: "TCS", segment: "eq_delivery", side: "long" });
    if (!k.ok) throw new Error(k.message);
    expect(q.setGradeNote(k.id, "x").ok, "unmatched: refused").toBe(false);
    setCreated(k.id, "2026-12-08 03:30:00");
    const tr = addTrade({ symbol: "TCS" });
    q.runTicketMatcher(1);
    expect(q.setGradeNote(k.id, "x").ok, "open trade: refused").toBe(false);
    t.db.update(t.schema.trades).set({ isOpen: false, sellQty: 10, sellDate: "2026-12-09" }).where(eqId(tr)).run();
    // ungraded: the note saves, no grade is invented
    expect(q.setGradeNote(k.id, "  chased the open  ").ok).toBe(true);
    let r = ticketRow(k.id);
    expect([r.grade, r.gradeNote, r.gradedAt]).toEqual([null, "chased the open", null]);
    // note then grade keeps the note (the panel's grade click carries it)
    expect(q.gradeTicket(k.id, "wrong", r.gradeNote).ok).toBe(true);
    r = ticketRow(k.id);
    const gradedAt = r.gradedAt;
    expect([r.grade, r.gradeNote, gradedAt != null]).toEqual(["wrong", "chased the open", true]);
    // grade then note keeps the grade AND its stamp
    expect(q.setGradeNote(k.id, "chased the open; size was fine").ok).toBe(true);
    r = ticketRow(k.id);
    expect([r.grade, r.gradeNote, r.gradedAt]).toEqual(["wrong", "chased the open; size was fine", gradedAt]);
    // an empty note clears it
    expect(q.setGradeNote(k.id, "   ").ok).toBe(true);
    expect(ticketRow(k.id).gradeNote).toBeNull();
    t.db.update(t.schema.settings).set({ selectedAccountId: 0 }).run();
    expect(q.setGradeNote(k.id, "y").ok, "All accounts: refused").toBe(false);
    t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
  });

  it("listTicketViews: the verdict, lead and status are derived at read time; a typed-no-budget stays null", () => {
    const k = q.createTicket({ symbol: "WIPRO", segment: "eq_delivery", side: "long", plannedEntry: 300 });
    if (!k.ok) throw new Error(k.message);
    setCreated(k.id, "2026-12-08 02:32:00"); // 08:02 IST
    const tr = addTrade({ symbol: "WIPRO" }); // filled 10:15 IST
    q.runTicketMatcher(1);
    const v = q.listTicketViews("2026-12-10").find((x) => x.id === k.id)!;
    expect(v.status).toBe("matched");
    expect(v.riskAmount).toBeNull();
    expect(v.trade).toMatchObject({ id: tr, verdict: "planned", lead: "2h 13m", fillDate: "2026-12-08", gap: null });
    t.db.update(t.schema.settings).set({ selectedAccountId: 2 }).run();
    expect(q.listTicketViews().some((x) => x.id === k.id), "account 2 never sees account 1's ticket").toBe(false);
    t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
  });

  it("LB-08 provenPlannedFor: K planned before the fill of N closed, read by the trades' own ids", () => {
    const k = q.createTicket({ symbol: "LT", segment: "eq_delivery", side: "long" });
    if (!k.ok) throw new Error(k.message);
    setCreated(k.id, "2026-12-08 03:30:00");
    const planned = addTrade({ symbol: "LT" });
    q.runTicketMatcher(1);
    const plain = addTrade({ symbol: "LTIM" });
    const rows = t.db.select().from(t.schema.trades).all().filter((r) => r.id === planned || r.id === plain);
    expect(q.provenPlannedFor(rows)).toEqual({ planned: 1, linked: 1, closed: 2, coverage: 0.5 });
    expect(q.provenPlannedFor([])).toEqual({ planned: 0, linked: 0, closed: 0, coverage: null });
  });

  it("F&O: the query layer injects B-MKT's contract key — the same NSE contract links", () => {
    const k = q.createTicket({ symbol: "NIFTY", segment: "index_option", side: "long", contractExpiry: "2026-12-29", strike: 24000, optionType: "CE" });
    if (!k.ok) throw new Error(k.message);
    setCreated(k.id, "2026-12-08 03:30:00");
    const id = t.db
      .insert(t.schema.trades)
      .values({
        accountId: 1, broker: "zerodha", bucket: "active", segment: "index_option", instrumentType: "option", exchange: "NFO",
        symbol: "NIFTY", tradingsymbol: "NIFTY26DEC24000CE", expiry: "2026-12-29", strike: 24000, optionType: "CE",
        side: "long", buyQty: 75, avgBuyPrice: 120, buyDate: "2026-12-08", entryTime: "10:15", isOpen: true, dedupHash: "tt-fo-1",
      })
      .returning({ id: t.schema.trades.id })
      .get().id;
    q.runTicketMatcher(1);
    expect(ticketRow(k.id).matchedTradeId).toBe(id);
  });

  it("a ticket written after the fill never auto-links; unlink switches auto-match off", () => {
    const k = q.createTicket({ symbol: "SBIN", segment: "eq_delivery", side: "long" });
    if (!k.ok) throw new Error(k.message);
    setCreated(k.id, "2026-12-08 06:00:00"); // 11:30 IST
    const tr = addTrade({ symbol: "SBIN" }); // 10:15 IST
    q.runTicketMatcher(1);
    expect(ticketRow(k.id).matchedTradeId).toBeNull();
    expect(q.linkTicket(k.id, tr).ok).toBe(true);
    expect(ticketRow(k.id).matchSource).toBe("manual");
    expect(q.unlinkTicket(k.id).ok).toBe(true);
    q.runTicketMatcher(1);
    const after = ticketRow(k.id);
    expect(after.matchedTradeId).toBeNull();
    expect(after.autoMatchOff).toBe(true);
  });
});
