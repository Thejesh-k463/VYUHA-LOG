// v4.9.0 FX-PAIR box 2 — the readers and writers of behaviour-event TIMES beyond
// the event model (release audit CC-F1, design review D8):
//   - the Angel One / Upstox API syncs stamp by SIDE (they shared the tradebook
//     parser's buy/sell stamping, lib/import/api/{angelone,upstox}.ts);
//   - the cockpit re-entry rule's coverage and the session review's cutoff check
//     read the stamps the event model TRUSTS (`trustedTimes`).
import { describe, expect, it } from "vitest";
import { TIMES_BY_SIDE_NOTE } from "@/lib/analytics/behaviour-events";
import { normalizeAngelTrades } from "@/lib/import/api/angelone";
import { normalizeUpstoxTrades } from "@/lib/import/api/upstox";
import { reviewSession, type SessionPlanInput } from "@/lib/analytics/session-review";
import { COCKPIT_RULES } from "@/lib/intelligence/rules/cockpit";
import type { CockpitTrade } from "@/lib/analytics/cockpit";

describe("API syncs stamp by side (Angel One SmartAPI, Upstox)", () => {
  it("Angel One: a same-day intraday short is entered on its SALE and carries the note", () => {
    const base = { tradingsymbol: "ACME-EQ", exchange: "NSE", producttype: "INTRADAY", fillsize: "10" };
    const { trades } = normalizeAngelTrades(
      [
        { ...base, transactiontype: "SELL", fillprice: "150", filltime: "09:20:05" },
        { ...base, transactiontype: "BUY", fillprice: "148", filltime: "14:05:10" },
      ],
      "2026-08-12",
    );
    const [t] = trades;
    expect([t.entryTime, t.exitTime]).toEqual(["09:20", "14:05"]);
    expect(t.importNotes).toContain(TIMES_BY_SIDE_NOTE);
  });

  it("Upstox: the same, from order_timestamp; a long carries no note", () => {
    const row = {
      exchange: "NSE", product: "I", tradingsymbol: "ACME-EQ", trading_symbol: "ACME-EQ", instrument_token: "NSE_EQ|INE000000001",
      quantity: 3, average_price: 100,
    };
    const short = normalizeUpstoxTrades(
      [
        { ...row, transaction_type: "SELL", order_timestamp: "2026-08-28 09:20:00", exchange_timestamp: "2026-08-28 14:50:00" },
        { ...row, transaction_type: "BUY", order_timestamp: "2026-08-28 14:05:00", exchange_timestamp: "2026-08-28 19:35:00" },
      ],
      "2026-08-28",
    ).trades[0];
    expect([short.entryTime, short.exitTime]).toEqual(["09:20", "14:05"]);
    expect(short.importNotes).toContain(TIMES_BY_SIDE_NOTE);
    const long = normalizeUpstoxTrades(
      [
        { ...row, transaction_type: "BUY", order_timestamp: "2026-08-28 09:20:00", exchange_timestamp: "2026-08-28 14:50:00" },
        { ...row, transaction_type: "SELL", order_timestamp: "2026-08-28 14:05:00", exchange_timestamp: "2026-08-28 19:35:00" },
      ],
      "2026-08-28",
    ).trades[0];
    expect([long.entryTime, long.exitTime]).toEqual(["09:20", "14:05"]);
    expect(long.importNotes ?? null).toBeNull();
  });
});

describe("session review: the cutoff check reads trusted entry stamps", () => {
  const plan: SessionPlanInput = { sessionDate: "2026-06-03", plannedSymbols: [], plannedPlaybookIds: [], maxTrades: null, maxLoss: null, cutoffTime: "11:00" };
  // A pre-note Angel One intraday short: sold 09:20 (before the cutoff), covered
  // 14:05 — stored with entry = the COVER's 14:05 and exit = the sale's 09:20.
  const old = {
    id: 1, symbol: "INFY", playbookId: null, entryDate: "2026-06-03", entryTime: "14:05", netPnl: 100,
    exitTime: "09:20", buyDate: "2026-06-03", sellDate: "2026-06-03", buyQty: 10, sellQty: 10, side: null, importNotes: null, broker: "angelone",
  };

  it("an inverted same-day stamp is untimed (counted), never a cutoff breach", () => {
    const r = reviewSession(plan, [old]);
    expect(r.afterCutoff).toBe(0);
    expect(r.untimed).toBe(1);
  });

  it("a stated short from a side-blind writer without the note is untimed too", () => {
    const r = reviewSession(plan, [{ ...old, side: "short", entryTime: "11:30", exitTime: "14:05" }]);
    expect([r.afterCutoff, r.untimed]).toEqual([0, 1]);
  });

  it("a trusted late entry is still a breach (the guard refuses only what it cannot trust)", () => {
    const r = reviewSession(plan, [{ ...old, entryTime: "11:30", exitTime: "14:05", broker: "fyers" }]);
    expect([r.afterCutoff, r.untimed]).toEqual([1, 0]);
  });

  it("a caller passing only entryTime keeps the pre-FX-PAIR reading", () => {
    const r = reviewSession(plan, [{ id: 1, symbol: "INFY", playbookId: null, entryDate: "2026-06-03", entryTime: "11:30", netPnl: 0 }]);
    expect([r.afterCutoff, r.untimed]).toEqual([1, 0]);
  });
});

describe("cockpit re-entry rule: coverage counts trusted stamps only", () => {
  it("inverted same-day stamps are not counted as 'closed trades with entry and exit times'", () => {
    let id = 1;
    const row = (p: Partial<CockpitTrade>): CockpitTrade => ({
      id: id++, symbol: "X", segment: "eq_intraday", netPnl: 0, buyValue: 1000, sellValue: 1000,
      buyDate: "2026-06-01", sellDate: "2026-06-01", entryTime: null, exitTime: null, isOpen: false, rMultiple: null,
      buyQty: 10, sellQty: 10, broker: "fyers", ...p,
    });
    const trades: CockpitTrade[] = [];
    // 6 fast (5 min, losing) and 6 slow (60 min, winning) re-entries after a 10:00 loss, one pair a day.
    for (let k = 0; k < 12; k++) {
      const day = `2026-06-${String(k + 1).padStart(2, "0")}`;
      const fast = k < 6;
      trades.push(row({ buyDate: day, sellDate: day, entryTime: "09:30", exitTime: "10:00", netPnl: -100 }));
      trades.push(row({ buyDate: day, sellDate: day, entryTime: fast ? "10:05" : "11:00", exitTime: fast ? "10:30" : "11:30", netPnl: fast ? -50 : 50 }));
    }
    // Three pre-note Angel One rows on their own day: entry stamp after exit.
    for (let k = 0; k < 3; k++) trades.push(row({ buyDate: "2026-06-20", sellDate: "2026-06-20", entryTime: "14:05", exitTime: "09:20", netPnl: 10, broker: "angelone" }));
    const rule = COCKPIT_RULES.find((r) => r.id === "revenge-reentry-minutes")!;
    const out = rule.compute({ trades } as Parameters<typeof rule.compute>[0]);
    expect(out).not.toBeNull();
    // HEAD counted the three refused rows as timed: { have: 27, of: 27 }.
    expect(out!.coverage).toEqual({ have: 24, of: 27, noun: "closed trades with entry and exit times" });
  });
});
