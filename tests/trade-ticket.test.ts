import { describe, expect, it } from "vitest";
import {
  autoEligible,
  decisionGap,
  fillOf,
  formatLead,
  leadMs,
  matchTickets,
  parseSqliteUtc,
  provenPlanned,
  ticketStatus,
  verdictFor,
  type MatchDeps,
  type TicketForMatch,
  type TradeForMatch,
} from "@/lib/domain/trade-ticket";
import { contractKeyOf } from "@/lib/domain/contract-key";

// v4.9.0 W2 FE-01 — the pure Trade Ticket matcher + verdict (W2-A "B-TICKET" gates:
// each verdict, expiry vs FILL date, one-to-one, first leg, F&O).

const deps: MatchDeps = {
  canonTicker: ({ symbol }) => ({ "RELIANCE INDUSTRIES": "RELIANCE" })[symbol.toUpperCase()] ?? symbol.toUpperCase(),
};

const ticket = (o: Partial<TicketForMatch> = {}): TicketForMatch => ({
  id: 1,
  accountId: 1,
  createdAt: "2026-12-08 03:30:00", // 09:00 IST on 8 Dec
  symbol: "RELIANCE",
  isin: null,
  segment: "eq_delivery",
  side: "long",
  contractExpiry: null,
  strike: null,
  optionType: null,
  validThrough: "2026-12-08",
  matchedTradeId: null,
  cancelledAt: null,
  autoMatchOff: false,
  ...o,
});

const trade = (o: Partial<TradeForMatch> = {}): TradeForMatch => ({
  id: 10,
  accountId: 1,
  symbol: "RELIANCE",
  isin: null,
  instrumentType: "equity",
  side: "long",
  buyQty: 10,
  sellQty: 0,
  buyDate: "2026-12-08",
  sellDate: null,
  entryTime: "10:15",
  expiry: null,
  strike: null,
  optionType: null,
  ...o,
});

describe("verdict (derived, never stored)", () => {
  it("parses created_at as UTC, not local time", () => {
    expect(parseSqliteUtc("2026-12-08 03:30:00")?.toISOString()).toBe("2026-12-08T03:30:00.000Z");
  });

  it("planned: written strictly before the fill instant", () => {
    expect(verdictFor("2026-12-08 03:30:00", fillOf(trade()))).toBe("planned");
  });

  it("after: written after the fill on the same IST day", () => {
    // 05:00 UTC = 10:30 IST, fill at 10:15 IST
    expect(verdictFor("2026-12-08 05:00:00", fillOf(trade()))).toBe("after");
  });

  it("the same minute is NOT strictly before (10:15:30 vs a 10:15 fill)", () => {
    expect(verdictFor("2026-12-08 04:45:30", fillOf(trade()))).toBe("after");
  });

  it("unproven: same IST day and the fill states no time — never planned", () => {
    expect(verdictFor("2026-12-08 03:30:00", fillOf(trade({ entryTime: null })))).toBe("unproven");
    expect(verdictFor("2026-12-08 03:30:00", fillOf(trade({ entryTime: "garbage" })))).toBe("unproven");
  });

  it("a ticket written on an EARLIER IST day is planned even without a fill time", () => {
    expect(verdictFor("2026-12-07 10:00:00", fillOf(trade({ entryTime: null })))).toBe("planned");
  });

  it("IST midnight straddle: 19:00 UTC on 7 Dec is 00:30 IST on 8 Dec — same day as the fill", () => {
    expect(verdictFor("2026-12-07 19:00:00", fillOf(trade({ entryTime: null })))).toBe("unproven");
    expect(verdictFor("2026-12-07 18:00:00", fillOf(trade({ entryTime: null })))).toBe("planned");
  });

  it("HH:MM:SS fill times read; a day-first legacy date reads", () => {
    expect(verdictFor("2026-12-08 04:45:10", fillOf(trade({ entryTime: "10:15:20" })))).toBe("planned");
    expect(verdictFor("2026-12-08 03:30:00", fillOf(trade({ buyDate: "08-12-2026" })))).toBe("planned");
  });

  it("a short's fill is its opening SALE", () => {
    const short = trade({ side: "short", buyQty: 0, sellQty: 10, buyDate: null, sellDate: "2026-12-09" });
    expect(fillOf(short).date).toBe("2026-12-09");
  });

  it("a timed short: its time counts only when provably the opening sale's (same day, entry <= exit)", () => {
    const base = { side: "short", buyQty: 10, sellQty: 10, buyDate: "2026-12-08", sellDate: "2026-12-08" } as const;
    // sold 10:00, covered 14:00, stored correctly: a ticket at 09:00 IST is planned, at 11:00 after.
    const ok = trade({ ...base, entryTime: "10:00", exitTime: "14:00" });
    expect(verdictFor("2026-12-08 03:30:00", fillOf(ok))).toBe("planned");
    expect(verdictFor("2026-12-08 05:30:00", fillOf(ok))).toBe("after");
    // the tradewise sheet's shape: entryTime = the COVER (14:00), exitTime = the sale (10:00).
    // A ticket written at 11:00 IST — after the sale — must never read "planned".
    const swapped = trade({ ...base, entryTime: "14:00", exitTime: "10:00" });
    expect(verdictFor("2026-12-08 05:30:00", fillOf(swapped))).toBe("unproven");
    // a multi-day short: its time cannot be proven to be the sale's — unproven on the sale's day
    const multi = trade({ ...base, sellDate: "2026-12-08", buyDate: "2026-12-10", entryTime: "14:00", exitTime: "10:00" });
    expect(verdictFor("2026-12-08 05:30:00", fillOf(multi))).toBe("unproven");
    expect(verdictFor("2026-12-07 05:30:00", fillOf(multi))).toBe("planned");
  });

  it("lead text", () => {
    const ms = leadMs("2026-12-08 02:32:00", fillOf(trade()));
    expect(ms).toBe((2 * 60 + 13) * 60_000);
    expect(formatLead(ms!)).toBe("2h 13m");
  });
});

describe("eligibility", () => {
  it("expiry is against the FILL date, never the wall clock", () => {
    expect(autoEligible(ticket({ validThrough: "2026-12-08" }), trade(), deps)).toBe(true);
    expect(autoEligible(ticket({ validThrough: "2026-12-07", createdAt: "2026-12-06 03:30:00" }), trade(), deps)).toBe(false);
  });

  it("side, account, cancelled, auto-match-off, already linked all refuse", () => {
    expect(autoEligible(ticket({ side: "short" }), trade(), deps)).toBe(false);
    expect(autoEligible(ticket({ accountId: 2 }), trade(), deps)).toBe(false);
    expect(autoEligible(ticket({ cancelledAt: "2026-12-08 03:40:00" }), trade(), deps)).toBe(false);
    expect(autoEligible(ticket({ autoMatchOff: true }), trade(), deps)).toBe(false);
    expect(autoEligible(ticket({ matchedTradeId: 99 }), trade(), deps)).toBe(false);
  });

  it("a ticket written after the fill never auto-links; unproven does", () => {
    expect(autoEligible(ticket({ createdAt: "2026-12-08 05:00:00" }), trade(), deps)).toBe(false);
    expect(autoEligible(ticket(), trade({ entryTime: null }), deps)).toBe(true);
  });

  it("identity: ISIN when both carry one, else the canonical ticker (alias chain)", () => {
    expect(autoEligible(ticket({ isin: "INE002A01018" }), trade({ isin: "ine002a01018", symbol: "X" }), deps)).toBe(true);
    expect(autoEligible(ticket({ isin: "INE002A01018" }), trade({ isin: "INE009A01021" }), deps)).toBe(false);
    expect(autoEligible(ticket({ symbol: "Reliance Industries" }), trade(), deps)).toBe(true);
    expect(autoEligible(ticket({ symbol: "RELIANCEX" }), trade(), deps)).toBe(false);
  });

  it("class first: an equity ticket never takes an option on the same underlying", () => {
    expect(autoEligible(ticket(), trade({ instrumentType: "option", expiry: "2026-12-30", strike: 1300, optionType: "CE" }), deps)).toBe(false);
  });

  it("F&O: never without contractKeyOf, never without a ticket expiry, else by key", () => {
    const fo = ticket({ segment: "stock_option", contractExpiry: "2026-12-30", strike: 1300, optionType: "CE" });
    const opt = trade({ instrumentType: "option", expiry: "2026-12-30", strike: 1300, optionType: "CE" });
    expect(autoEligible(fo, opt, deps)).toBe(false);
    const withKey: MatchDeps = { ...deps, contractKeyOf: (c) => (c.expiry ? `${c.symbol}|${c.expiry}|${c.strike}|${c.optionType}` : null) };
    expect(autoEligible(fo, opt, withKey)).toBe(true);
    expect(autoEligible({ ...fo, contractExpiry: null }, opt, withKey)).toBe(false);
    expect(autoEligible(fo, { ...opt, strike: 1320 }, withKey)).toBe(false);
  });

  it("F&O through B-MKT's real NSE contract key: same contract links, a BSE-only or unkeyable one never", () => {
    const real: MatchDeps = { ...deps, contractKeyOf };
    const fo = ticket({ symbol: "NIFTY", segment: "index_option", contractExpiry: "2026-12-29", strike: 24000, optionType: "CE" });
    const opt = trade({ symbol: "NIFTY", instrumentType: "option", exchange: "NFO", expiry: "2026-12-29", strike: 24000.0, optionType: "CE" });
    expect(autoEligible(fo, opt, real)).toBe(true);
    expect(autoEligible(fo, { ...opt, optionType: "PE" }, real)).toBe(false);
    expect(autoEligible(fo, { ...opt, exchange: "BFO" }, real)).toBe(false);
    const fut = ticket({ symbol: "NIFTY", segment: "future", contractExpiry: "2026-12-29" });
    expect(autoEligible(fut, trade({ symbol: "NIFTY", instrumentType: "future", expiry: "2026-12-29" }), real)).toBe(true);
  });
});

describe("matchTickets", () => {
  it("one-to-one: two fills, one ticket — the earlier fill takes it", () => {
    const links = matchTickets([ticket()], [trade({ id: 11, entryTime: "11:00" }), trade({ id: 10 })], new Set(), deps);
    expect(links).toEqual([{ ticketId: 1, tradeId: 10 }]);
  });

  it("each fill takes the LATEST eligible ticket; a created_at tie goes to the higher id", () => {
    const a = ticket({ id: 1, createdAt: "2026-12-08 03:00:00" });
    const b = ticket({ id: 2, createdAt: "2026-12-08 03:30:00" });
    expect(matchTickets([a, b], [trade()], new Set(), deps)).toEqual([{ ticketId: 2, tradeId: 10 }]);
    const c = ticket({ id: 3, createdAt: "2026-12-08 03:30:00" });
    expect(matchTickets([b, c], [trade()], new Set(), deps)).toEqual([{ ticketId: 3, tradeId: 10 }]);
  });

  it("two tickets, two fills: both link, in time order", () => {
    const a = ticket({ id: 1, createdAt: "2026-12-08 03:00:00" });
    const b = ticket({ id: 2, createdAt: "2026-12-08 05:00:00" }); // 10:30 IST
    const links = matchTickets([a, b], [trade({ id: 10, entryTime: "10:15" }), trade({ id: 11, entryTime: "11:00" })], new Set(), deps);
    expect(links).toEqual([{ ticketId: 1, tradeId: 10 }, { ticketId: 2, tradeId: 11 }]);
  });

  it("a trade already linked is out; idempotent on its own output", () => {
    const first = matchTickets([ticket()], [trade()], new Set(), deps);
    expect(first).toEqual([{ ticketId: 1, tradeId: 10 }]);
    const again = matchTickets([ticket({ matchedTradeId: 10 })], [trade()], new Set([10]), deps);
    expect(again).toEqual([]);
    expect(matchTickets([ticket()], [trade()], new Set([10]), deps)).toEqual([]);
  });

  it("re-running on the same inputs gives the same links (no clock)", () => {
    const k = [ticket({ id: 1 }), ticket({ id: 2, symbol: "TCS", createdAt: "2026-12-07 03:00:00", validThrough: "2026-12-09" })];
    const t = [trade(), trade({ id: 12, symbol: "TCS", buyDate: "2026-12-09", entryTime: null })];
    expect(matchTickets(k, t, new Set(), deps)).toEqual(matchTickets(k, t, new Set(), deps));
    expect(matchTickets(k, t, new Set(), deps)).toHaveLength(2);
  });
});

describe("read-time helpers", () => {
  it("decision gap: signed so positive is worse for the side; null without a quote", () => {
    expect(decisionGap("long", 101, 100)).toEqual({ perUnit: 1, pct: 1 });
    expect(decisionGap("short", 101, 100)).toEqual({ perUnit: -1, pct: -1 });
    expect(decisionGap("long", 101, null)).toBeNull();
  });

  it("status chips", () => {
    expect(ticketStatus({ matchedTradeId: null, cancelledAt: null, validThrough: "2026-12-08" }, "2026-12-08")).toBe("waiting");
    expect(ticketStatus({ matchedTradeId: null, cancelledAt: null, validThrough: "2026-12-07" }, "2026-12-08")).toBe("expired");
    expect(ticketStatus({ matchedTradeId: 5, cancelledAt: null, validThrough: "2026-12-07" }, "2026-12-08")).toBe("matched");
    expect(ticketStatus({ matchedTradeId: null, cancelledAt: "x", validThrough: "2026-12-09" }, "2026-12-08")).toBe("cancelled");
  });

  it("LB-08 provenPlanned: K planned of N closed, coverage = linked / closed", () => {
    const closed = [trade({ id: 1 }), trade({ id: 2 }), trade({ id: 3, entryTime: null }), trade({ id: 4 })];
    const tickets = [
      { matchedTradeId: 1, createdAt: "2026-12-08 03:30:00" }, // planned
      { matchedTradeId: 2, createdAt: "2026-12-08 05:00:00" }, // after (manual link)
      { matchedTradeId: 3, createdAt: "2026-12-08 03:30:00" }, // unproven
      { matchedTradeId: null, createdAt: "2026-12-08 03:30:00" },
    ];
    expect(provenPlanned(closed, tickets)).toEqual({ planned: 1, linked: 3, closed: 4, coverage: 0.75 });
    expect(provenPlanned([], tickets).coverage).toBeNull();
  });
});
