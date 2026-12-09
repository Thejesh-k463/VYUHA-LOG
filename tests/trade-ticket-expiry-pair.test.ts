import { describe, expect, it } from "vitest";
import { contractKeyOf } from "@/lib/domain/contract-key";
import { actualKeyCanon, sameInstrument, type ExpiryPairRow, type MatchDeps, type TicketForMatch, type TradeForMatch } from "@/lib/domain/trade-ticket";

// v4.9.0 W2 fix lane D1 — a ticket and a fill name ONE contract when either of its two NSE expiries agrees
// (scheduled XpryDt / actual FininstrmActlXpryDt), and only a stored bhavcopy row states that pair.

const row = (o: Partial<ExpiryPairRow>): ExpiryPairRow => ({
  tckrSymb: "FINNIFTY", instr: "IDO", xpryDt: "2026-12-29", actlXpryDt: "2026-12-28", strikePaise: 2300000, optnTp: "CE", ...o,
});
const ticket = (o: Partial<TicketForMatch>): TicketForMatch => ({
  id: 1, accountId: 1, createdAt: "2026-12-07 03:00:00", symbol: "FINNIFTY", isin: null, segment: "index_option", exchange: "NFO",
  side: "long", contractExpiry: "2026-12-29", strike: 23000, optionType: "CE", validThrough: "2026-12-31",
  matchedTradeId: null, cancelledAt: null, autoMatchOff: false, ...o,
});
const fill = (o: Partial<TradeForMatch>): TradeForMatch => ({
  id: 9, accountId: 1, symbol: "FINNIFTY", isin: null, instrumentType: "option", side: "long", buyQty: 40, sellQty: 0,
  buyDate: "2026-12-08", sellDate: null, entryTime: "10:15", expiry: "2026-12-28", strike: 23000, optionType: "CE", exchange: "NSE", ...o,
});
const deps = (rows: ExpiryPairRow[] | null): MatchDeps => ({
  canonTicker: ({ symbol }) => symbol,
  contractKeyOf,
  ...(rows ? { actualKeyOf: actualKeyCanon(rows) } : {}),
});

describe("D1 — the contract's two expiries are one contract only when a stored row states the pair", () => {
  it("scheduled-day ticket ↔ actual-day fill, and actual-day ticket ↔ scheduled-day fill, both link", () => {
    expect(sameInstrument(ticket({}), fill({}), deps([row({})]))).toBe(true);
    expect(sameInstrument(ticket({ contractExpiry: "2026-12-28" }), fill({ expiry: "2026-12-29" }), deps([row({})]))).toBe(true);
  });

  it("without the stored row (or without the dep) the two days are two contracts", () => {
    expect(sameInstrument(ticket({}), fill({}), deps([]))).toBe(false);
    expect(sameInstrument(ticket({}), fill({}), deps(null))).toBe(false);
  });

  it("the pair never joins another strike, option type, underlying or weekly", () => {
    const d = deps([row({})]);
    expect(sameInstrument(ticket({ strike: 23100 }), fill({ strike: 23100 }), d)).toBe(false); // only 23000 CE is stated
    expect(sameInstrument(ticket({ optionType: "PE" }), fill({ optionType: "PE" }), d)).toBe(false);
    expect(sameInstrument(ticket({ symbol: "NIFTY" }), fill({ symbol: "NIFTY" }), d)).toBe(false);
    expect(sameInstrument(ticket({ contractExpiry: "2026-12-22" }), fill({}), d)).toBe(false); // the 22-Dec weekly stays apart
  });

  it("a scheduled day that is ANOTHER contract's actual day is never re-read (no join of two real contracts)", () => {
    // A real contract also expires on 29 Dec at this strike → a 29-Dec ticket is THAT contract, never the 28-Dec one.
    const d = deps([row({}), row({ xpryDt: "2026-12-29", actlXpryDt: "2026-12-29" })]);
    expect(sameInstrument(ticket({}), fill({}), d)).toBe(false);
    expect(sameInstrument(ticket({}), fill({ expiry: "2026-12-29" }), d)).toBe(true);
  });

  it("an ambiguous scheduled day (two different actual days) links neither", () => {
    const d = deps([row({}), row({ actlXpryDt: "2026-12-24" })]);
    expect(sameInstrument(ticket({}), fill({}), d)).toBe(false);
    expect(sameInstrument(ticket({}), fill({ expiry: "2026-12-24" }), d)).toBe(false);
  });

  it("a future pairs the same way (no strike in its key)", () => {
    const d = deps([row({ instr: "IDF", strikePaise: null, optnTp: null })]);
    expect(sameInstrument(ticket({ optionType: null, strike: null, segment: "index_future" }), fill({ instrumentType: "future", strike: null, optionType: null }), d)).toBe(true);
  });
});
