// v4.9.0 FX-PAIR — behaviour-event TIMES (release audit CC-F1, design review D8).
//
// The Angel One / Upstox tradebook stamped entryTime = first BUY and exitTime =
// last SELL whatever the side (angelone-upstox.ts:536-537 at 0b020a5), so a
// closed short's stamps were swapped and the event model ordered "after a loss"
// on the buy-back. The dedup hash ignores times (lib/import/dedup.ts:72-84), so
// a parser fix never reaches a stored row: the CONSUMER refuses (both times
// null, never swapped) a same-day row whose entry stamp is after its exit, and a
// short from those writers that lacks the `times-by-side` note. The parser now
// stamps by side, in execution order, and writes the note.
import { describe, expect, it } from "vitest";
import {
  TIMES_BY_SIDE_NOTE,
  behaviourEvents,
  holdOfTrade,
  priorOutcomes,
  trustedTimes,
  type BehaviourInput,
} from "@/lib/analytics/behaviour-events";
import { entryDateOf, timeEdge, type CockpitTrade } from "@/lib/analytics/cockpit";
import { parseAngelOne, parseUpstox, timesBySide } from "@/lib/import/parsers/angelone-upstox";
import type { NormalizedTrade } from "@/lib/engine/types";

const ctx = (filename: string, text: string) => ({ filename, text, buffer: undefined });

/** An Angel One tradebook, the date cell carrying the clock (the parser's fallback). */
const angel = (rows: string[]) =>
  ["Angel One Limited", "Trade Book Report,,,,", "Client Code,A12345,,,", "Symbol,Exchange,Product,Buy/Sell,Quantity,Price,Trade Date", ...rows, ""].join("\n");

/** A parsed row as commit would store it: notes joined by " | ", flat side column unset. */
function stored(n: NormalizedTrade, id: number, netPnl: number): BehaviourInput {
  return {
    id,
    netPnl,
    buyValue: n.buyValue,
    sellValue: n.sellValue,
    buyDate: n.buyDate ?? null,
    sellDate: n.sellDate ?? null,
    entryTime: n.entryTime ?? null,
    exitTime: n.exitTime ?? null,
    isOpen: false,
    buyQty: n.buyQty,
    sellQty: n.sellQty,
    side: null,
    importNotes: n.importNotes ? n.importNotes.join(" | ") : null,
    broker: n.broker,
  };
}

// A same-day intraday short: sold 09:20, covered 14:05. Stored flat with no
// side, it reads LONG through sideOf — only the inverted stamps reveal it.
const SHORT_FILE = angel(["INFY,NSE,INTRADAY,SELL,10,1500,2026-06-03 09:20:00", "INFY,NSE,INTRADAY,BUY,10,1490,2026-06-03 14:05:00"]);

describe("parser (item 2): Angel One / Upstox stamp times by SIDE, in execution order", () => {
  it("a same-day short: entry is the SALE (09:20), exit the cover (14:05), with the times-by-side note", () => {
    const [t] = parseAngelOne(ctx("angelone-tradebook.csv", SHORT_FILE)).trades;
    expect([t.entryTime, t.exitTime]).toEqual(["09:20", "14:05"]);
    expect(t.importNotes).toContain(TIMES_BY_SIDE_NOTE);
  });

  it("a newest-first file: entry is the EARLIEST buy by time, not the first row", () => {
    const file = angel([
      "TCS,NSE,INTRADAY,SELL,10,3800,2026-06-03 14:05:00",
      "TCS,NSE,INTRADAY,BUY,5,3790,2026-06-03 11:00:00",
      "TCS,NSE,INTRADAY,BUY,5,3780,2026-06-03 09:20:00",
    ]);
    const [t] = parseAngelOne(ctx("angelone-tradebook.csv", file)).trades;
    expect([t.entryTime, t.exitTime]).toEqual(["09:20", "14:05"]);
    // A long's stamps were never side-swapped: no note, the pinned null stays.
    expect(t.importNotes ?? null).toBeNull();
  });

  it("Upstox shares the writer: a same-day short is stamped by side too", () => {
    const file = ["Trade Date,Trade Time,Scrip Name,Buy/Sell,Quantity,Price,Exchange", "03-06-2026,09:20:00,INFY,Sell,10,1500,NSE", "03-06-2026,14:05:00,INFY,Buy,10,1490,NSE", ""].join("\n");
    const [t] = parseUpstox(ctx("upstox-trade-report.csv", file)).trades;
    expect([t.entryTime, t.exitTime]).toEqual(["09:20", "14:05"]);
    expect(t.importNotes).toContain(TIMES_BY_SIDE_NOTE);
  });

  it("a flat same-day row with an UNTIMED fill cannot be ordered: both times null, never guessed", () => {
    const ex = [
      { side: "sell" as const, qty: 1, price: 10, date: "2026-06-03", time: "09:20" },
      { side: "buy" as const, qty: 1, price: 9, date: "2026-06-03", time: null },
    ];
    expect(timesBySide(1, 1, "2026-06-03", "2026-06-03", ex)).toEqual({ entryTime: null, exitTime: null, opening: null });
  });

  it("the opening side follows sideOf's rule: lopsided quantities, then the earlier date", () => {
    const ex = [
      { side: "buy" as const, qty: 5, price: 10, date: "2026-06-05", time: "10:00" },
      { side: "sell" as const, qty: 5, price: 11, date: "2026-06-03", time: "11:00" },
    ];
    // Flat, sale two days before the buy: a multi-day short.
    expect(timesBySide(5, 5, "2026-06-05", "2026-06-03", ex)).toEqual({ entryTime: "11:00", exitTime: "10:00", opening: "sell" });
  });
});

describe("consumer guard (item 1): the event model refuses times it cannot trust", () => {
  // The row a HEAD import STORED for SHORT_FILE (entry = first buy, exit = last sell).
  const OLD_STORED: BehaviourInput = {
    id: 2,
    netPnl: 100,
    buyValue: 14900,
    sellValue: 15000,
    buyDate: "2026-06-03",
    sellDate: "2026-06-03",
    entryTime: "14:05",
    exitTime: "09:20",
    isOpen: false,
    buyQty: 10,
    sellQty: 10,
    side: null,
    importNotes: null,
    broker: "angelone",
  };
  // A loss that closed at 10:00 the same day — AFTER the short was entered (09:20).
  const LOSS: BehaviourInput = { ...OLD_STORED, id: 1, netPnl: -500, buyDate: "2026-06-03", sellDate: "2026-06-03", entryTime: "09:30", exitTime: "10:00", broker: "fyers" };

  it("a same-day row whose entry stamp is after its exit: both times null (refused, never swapped)", () => {
    const [e] = behaviourEvents([OLD_STORED]);
    expect([e.entryMin, e.exitMin]).toEqual([null, null]);
    expect(e.hold).toEqual({ kind: "unknown" });
  });

  it("…so a short entered BEFORE a loss closed is never 'after the loss' on its buy-back stamp", () => {
    const events = behaviourEvents([LOSS, OLD_STORED]);
    const k = events.findIndex((e) => e.trade.id === 2);
    // HEAD read entry 14:05 >= the loss's 10:00 exit → { kind: "ordered", outcome: "loss" }.
    expect(priorOutcomes(events)[k].kind).toBe("unordered");
  });

  it("a SHORT from a side-blind writer without the note: times null even when not inverted (multi-day)", () => {
    // Sold 2026-06-03 09:20, covered 2026-06-05 14:05; HEAD stamped entry = the cover's 14:05.
    const row: BehaviourInput = { ...OLD_STORED, buyDate: "2026-06-05", sellDate: "2026-06-03", entryTime: "14:05", exitTime: "09:20", side: "short" };
    expect(trustedTimes(row)).toEqual({ entryTime: null, exitTime: null });
    expect(trustedTimes({ ...row, broker: "upstox" })).toEqual({ entryTime: null, exitTime: null });
    // With the note the stamps are by side and are read.
    expect(trustedTimes({ ...row, entryTime: "09:20", exitTime: "14:05", importNotes: `x | ${TIMES_BY_SIDE_NOTE}` })).toEqual({ entryTime: "09:20", exitTime: "14:05" });
    // A pair-legs writer (side-aware since W6) is never refused for lacking the note.
    expect(trustedTimes({ ...row, broker: "fyers", entryTime: "09:20", exitTime: "14:05" })).toEqual({ entryTime: "09:20", exitTime: "14:05" });
    // No broker stated: the side-blind arm is off (only the inversion arm runs).
    expect(trustedTimes({ ...row, broker: null, entryTime: "09:20", exitTime: "14:05" })).toEqual({ entryTime: "09:20", exitTime: "14:05" });
    // A LONG from the same writer keeps its stamps (they were always by side).
    expect(trustedTimes({ ...row, side: "long", buyDate: "2026-06-03", sellDate: "2026-06-05", entryTime: "09:20", exitTime: "14:05" })).toEqual({ entryTime: "09:20", exitTime: "14:05" });
  });

  it("mutation B5: a 0-minute same-day hold is {minutes: 0}, never unknown", () => {
    const zero = { ...OLD_STORED, broker: "fyers", entryTime: "10:05", exitTime: "10:05" };
    expect(behaviourEvents([zero])[0].hold).toEqual({ kind: "minutes", minutes: 0 });
    expect(holdOfTrade(zero)).toEqual({ kind: "minutes", minutes: 0 });
  });
});

describe("seam: the FIXED parser's row through the event model", () => {
  it("the same-day short is timed by side, held 285 minutes, and the 10:00 loss is not its prior", () => {
    const [n] = parseAngelOne(ctx("angelone-tradebook.csv", SHORT_FILE)).trades;
    const row = stored(n, 2, 100);
    const lossRow: BehaviourInput = { ...row, id: 1, netPnl: -500, entryTime: "09:30", exitTime: "10:00", importNotes: null, broker: "fyers" };
    const events = behaviourEvents([lossRow, row]);
    const e = events.find((x) => x.trade.id === 2)!;
    expect(e.hold).toEqual({ kind: "minutes", minutes: 285 });
    // Entered 09:20, before the loss closed at 10:00 → no prior that day, none earlier.
    expect(priorOutcomes(events)[events.indexOf(e)].kind).toBe("none");
  });
});

describe("cockpit (item 3): entryDateOf is the side-aware opening date; timeEdge reads trusted stamps", () => {
  const ct = (p: Partial<CockpitTrade>): CockpitTrade => ({
    id: 1, symbol: "X", segment: "fo_opt", netPnl: 0, buyValue: 1, sellValue: 1,
    buyDate: "2026-06-03", sellDate: "2026-06-03", entryTime: null, exitTime: null, isOpen: false, rMultiple: null, ...p,
  });

  it("a lopsided short (sold more than bought) opens on its SALE date, not the earlier stated date", () => {
    // Bought 2 on 06-01 (earlier), sold 10 on 06-03: quantities say short — it opened on the sale.
    expect(entryDateOf(ct({ buyQty: 2, sellQty: 10, buyDate: "2026-06-01", sellDate: "2026-06-03" }))).toBe("2026-06-03");
    // A long still opens on its buy.
    expect(entryDateOf(ct({ buyQty: 10, sellQty: 10, buyDate: "2026-06-01", sellDate: "2026-06-03" }))).toBe("2026-06-01");
  });

  it("timeEdge counts a refused stamp as untimed, not as a session entry", () => {
    const r = timeEdge([ct({ entryTime: "14:05", exitTime: "09:20", buyQty: 10, sellQty: 10, broker: "angelone" })]);
    expect(r.withTime).toBe(0);
    expect(r.withoutTime).toBe(1);
  });
});
