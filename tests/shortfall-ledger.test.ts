import { describe, expect, it } from "vitest";
import { shortfallExcludedLine, shortfallLedger, shortfallLine, signalExitLevel, type ShortfallRow } from "@/lib/analytics/shortfall";
import { emptySignal, parseSignal, serializeSignal, type TradeSignal } from "@/lib/domain/signal";

/** v4.9.0 W2 FE-09 — signal shortfall vs the stored fee line; no-level rows excluded and counted, never a 0 slip. */

let id = 1;
function sig(over: Partial<TradeSignal>): TradeSignal {
  // Through the ONE reader, as the page does.
  return parseSignal(serializeSignal({ ...emptySignal(), model: "S1", ...over }))!;
}
function row(over: Partial<ShortfallRow>): ShortfallRow {
  return {
    id: id++, symbol: "NIFTY", tradingsymbol: "NIFTY24000CE", strike: 24000, optionType: "CE", lotSize: 75,
    buyQty: 75, sellQty: 75, avgBuyPrice: 100, avgSellPrice: 118, buyDate: "2026-11-03", sellDate: "2026-11-03",
    isOpen: false, netPnl: 1300, side: "long", importNotes: null, chargesTotal: 52.4,
    signal: sig({ t1: 120, t2: 140, sl: 85, exitStatus: "T1_HIT" }),
    ...over,
  };
}

describe("shortfallLedger", () => {
  it("T1 at 120 filled at 118 × 75 = −₹150 slip beside the stored ₹52.40 fees", () => {
    const l = shortfallLedger([row({})]);
    expect(l).toEqual({ measured: 1, slip: -150, fees: 52.4, noLevel: 0, excludedShort: 0 });
    expect(shortfallLine(l, (n) => `₹${n.toFixed(2)}`)).toBe(
      "On 1 signal exit, fills came ₹150.00 worse than the signal's levels; the same trades paid ₹52.40 in charges.",
    );
  });

  it("T2 is the blended (T1 + T2) / 2 scale-out level (block A's rule)", () => {
    expect(signalExitLevel(row({ signal: sig({ t1: 120, t2: 140, exitStatus: "T2_HIT" }) }))).toBe(130);
  });

  it("no level (EOD status, missing level, no signal status) is EXCLUDED and COUNTED — never a zero slip", () => {
    const l = shortfallLedger([
      row({ signal: sig({ t1: 120, exitStatus: "EOD_PROFIT" }) }),
      row({ signal: sig({ t1: null, sl: 85, exitStatus: "T1_HIT" }) }),
      row({ signal: sig({ t1: 120, exitStatus: null }) }),
      row({}),
    ]);
    expect(l.noLevel).toBe(3);
    expect(l.measured).toBe(1);
    expect(l.slip).toBe(-150);
  });

  it("shorts and open rows are not judged", () => {
    const l = shortfallLedger([
      row({ side: "short", buyDate: "2026-11-04", sellDate: "2026-11-03" }),
      row({ isOpen: true }),
    ]);
    expect(l).toEqual({ measured: 0, slip: 0, fees: 0, noLevel: 0, excludedShort: 1 });
    expect(shortfallExcludedLine(l)).toBe("");
    expect(shortfallLine(l, String)).toBe("No signal exit to measure yet: a trade needs a T1, T2 or SL exit status with its level.");
  });

  // v4.9.0 fix wave (audit MA-F4, session ruling) — the stored charges are read
  // AS STATED. `trades.charges_total` is NOT NULL DEFAULT 0, so the old "no
  // stored charges — excluded and counted" branch (a null test) could never fire;
  // it and its count are gone. A 0 is measured with ₹0 of fees, never excluded.
  it("MA-F4: a row with stored charges of 0 is MEASURED with ₹0 fees, not excluded", () => {
    const l = shortfallLedger([row({ chargesTotal: 0 }), row({})]);
    expect(l).toEqual({ measured: 2, slip: -300, fees: 52.4, noLevel: 0, excludedShort: 0 });
    expect(shortfallExcludedLine(l)).toBe("");
  });
});
