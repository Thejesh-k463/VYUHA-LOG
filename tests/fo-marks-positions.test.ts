import { describe, it, expect } from "vitest";
import { deriveOpenPositions, storedMarkEntryFor, storedMarkFor, type PositionTrade } from "@/lib/analytics/positions";
import { buildContractMarkMap, type FoMarkRow } from "@/lib/domain/contract-key";

/**
 * v4.9.0 W2 FE-02 — the contract rung of `storedMarkFor` / `deriveOpenPositions`.
 * Row values from NSE's real F&O bhavcopy for 2026-12-08 (see fo-contract-key.test.ts).
 * RED on HEAD: HEAD's `storedMarkFor` takes no contract map, so the option below
 * prices at its recorded close (3.10) instead of NSE's close (1.00).
 */

const NIFTY_26000_CE: FoMarkRow = {
  tradDt: "2026-12-08", tckrSymb: "NIFTY", instr: "IDO", xpryDt: "2026-12-08", actlXpryDt: "2026-12-08",
  strikePaise: 2600000, optnTp: "CE", clsPric: 1.0, sttlmPric: 25930.51, ttlTradgVol: 29684785,
};
const MARKS = buildContractMarkMap([NIFTY_26000_CE]);

const base: PositionTrade = {
  id: 1, broker: "zerodha", bucket: "active", segment: "fno_opt", instrumentType: "option", exchange: "NSE",
  symbol: "NIFTY", tradingsymbol: "NIFTY26D0826000CE", optionType: "CE", strike: 26000, expiry: "2026-12-08",
  isOpen: true, buyQty: 65, sellQty: 0, avgBuyPrice: 40, avgSellPrice: 0, closingPrice: 3.1,
  buyDate: "2026-12-01", sellDate: null, mtfFundedAmount: null, mtfInterest: 0,
  riskAmount: null, slPlanned: null, targetPlanned: null,
};

describe("the contract rung (FE-02)", () => {
  it("an open option is priced from NSE's F&O close, never SttlmPric, never the underlying", () => {
    const mtm = new Map([["NIFTY", 25935.35]]);
    const [p] = deriveOpenPositions([base], mtm, "2026-12-08", MARKS);
    expect(p.mtmPrice).toBe(1.0);
    expect(p.unrealised).toBe(Math.round((65 * 1 - 65 * 40) * 100) / 100);
    expect(storedMarkEntryFor(base, mtm, MARKS)).toEqual({ price: 1.0, asOf: "2026-12-08", untraded: false, source: "contract" });
  });

  it("the contract rung outranks a mark stored under the option's tradingsymbol", () => {
    const mtm = new Map([["NIFTY26D0826000CE", 2.5]]);
    expect(storedMarkFor(base, mtm, MARKS)).toBe(1.0);
    expect(storedMarkFor(base, mtm)).toBe(2.5); // no map → HEAD's behaviour
  });

  it("no stored contract row → close → entry, as before", () => {
    const other = { ...base, strike: 26050 };
    expect(deriveOpenPositions([other], new Map(), "2026-12-08", MARKS)[0].mtmPrice).toBe(3.1);
    expect(deriveOpenPositions([{ ...other, closingPrice: null }], new Map(), "2026-12-08", MARKS)[0].mtmPrice).toBe(40);
  });

  it("an equity never reads the contract map", () => {
    const eq = { ...base, instrumentType: "equity", segment: "eq_delivery", symbol: "NIFTY", optionType: null, strike: null, expiry: null };
    expect(storedMarkFor(eq, new Map([["NIFTY", 250]]), MARKS)).toBe(250);
  });

  it("an MCX option with a matching-looking contract has no key → falls to close", () => {
    expect(deriveOpenPositions([{ ...base, exchange: "MCX" }], new Map(), "2026-12-08", MARKS)[0].mtmPrice).toBe(3.1);
  });
});
