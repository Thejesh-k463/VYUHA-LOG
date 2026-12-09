import { describe, it, expect } from "vitest";
import {
  buildContractMarkMap,
  contractKeyOf,
  contractMarkFor,
  foMarkOfRow,
  foRowContractKeys,
  type FoMarkRow,
} from "@/lib/domain/contract-key";

/**
 * v4.9.0 W2 FE-02 — the NSE F&O contract key (lib/domain/contract-key.ts) and
 * the mark rule. The row values below are copied from NSE's real F&O bhavcopy
 * for 2026-12-08 (`BhavCopy_NSE_FO_0_0_0_20261208_F_0000.csv`, unzipped member
 * sha256 aac50554…ddc3d; VYUHA/LIVE-DESK-RESEARCH/_data/fo-fixtures-2026-12-09).
 * That file has NO holiday-shifted contract (XpryDt == FininstrmActlXpryDt on all
 * 39,760 rows), so the shifted case is synthetic and says so.
 */

const opt = (over: Partial<Parameters<typeof contractKeyOf>[0]> = {}) => ({
  symbol: "NIFTY",
  instrumentType: "option",
  exchange: "NSE",
  expiry: "2026-12-08",
  strike: 26000,
  optionType: "CE",
  ...over,
});

// NIFTY 26000 CE expiring ON the trade date: ClsPric 1.00, SttlmPric 25930.51
// (the UNDERLYING's level), volume 29,684,785.
const EXPIRY_DAY_OPTION: FoMarkRow = {
  tradDt: "2026-12-08", tckrSymb: "NIFTY", instr: "IDO", xpryDt: "2026-12-08", actlXpryDt: "2026-12-08",
  strikePaise: 2600000, optnTp: "CE", clsPric: 1.0, sttlmPric: 25930.51, ttlTradgVol: 29684785,
};
// ABCAPITAL 445 CE Jan-27: zero volume, ClsPric 8.70 = PrvsClsgPric (carried).
const UNTRADED_OPTION: FoMarkRow = {
  tradDt: "2026-12-08", tckrSymb: "ABCAPITAL", instr: "STO", xpryDt: "2027-01-25", actlXpryDt: "2027-01-25",
  strikePaise: 44500, optnTp: "CE", clsPric: 8.7, sttlmPric: 9.81, ttlTradgVol: 0,
};
// BANKNIFTY Dec-26 future: ClsPric 64579.20, SttlmPric 64579.20 (equal here).
const FUTURE: FoMarkRow = {
  tradDt: "2026-12-08", tckrSymb: "BANKNIFTY", instr: "IDF", xpryDt: "2026-12-29", actlXpryDt: "2026-12-29",
  strikePaise: null, optnTp: null, clsPric: 64579.2, sttlmPric: 64579.2, ttlTradgVol: 1705920,
};

describe("contractKeyOf — the journal side", () => {
  it("a REAL strike keys in paise: 24000.0 and 24000 are one contract", () => {
    expect(contractKeyOf(opt({ strike: 24000.0 }))).toBe(contractKeyOf(opt({ strike: 24000 })));
    expect(contractKeyOf(opt({ strike: 24000.0 }))).toBe("OPT|NIFTY|2026-12-08|2400000|CE");
    expect(contractKeyOf(opt({ strike: 24000.05 }))).not.toBe(contractKeyOf(opt({ strike: 24000 })));
    // A REAL column's float noise (0.1 + 0.2 style) still lands on one key.
    expect(contractKeyOf(opt({ strike: 122.45000000000002 }))).toBe(contractKeyOf(opt({ strike: 122.45 })));
    expect(contractKeyOf(opt({ strike: 122.45 }))).toBe("OPT|NIFTY|2026-12-08|12245|CE");
  });

  it("MCX, BSE, SENSEX/BANKEX, a null expiry, an equity and a strikeless option have NO key", () => {
    expect(contractKeyOf(opt({ exchange: "MCX", symbol: "CRUDEOIL" }))).toBeNull();
    expect(contractKeyOf(opt({ exchange: "BSE", symbol: "SENSEX" }))).toBeNull();
    expect(contractKeyOf(opt({ exchange: "NSE", symbol: "SENSEX" }))).toBeNull();
    expect(contractKeyOf(opt({ exchange: "NSE", symbol: "BANKEX" }))).toBeNull();
    expect(contractKeyOf(opt({ expiry: null }))).toBeNull();
    expect(contractKeyOf(opt({ expiry: "Dec 2026" }))).toBeNull();
    expect(contractKeyOf(opt({ instrumentType: "equity" }))).toBeNull();
    expect(contractKeyOf(opt({ strike: null }))).toBeNull();
    expect(contractKeyOf(opt({ optionType: null }))).toBeNull();
  });

  it("a future keys without strike or side; case and spaces are folded", () => {
    expect(contractKeyOf(opt({ instrumentType: "future", symbol: " banknifty ", expiry: "2026-12-29", strike: null, optionType: null }))).toBe(
      "FUT|BANKNIFTY|2026-12-29",
    );
  });
});

describe("foRowContractKeys — the file side", () => {
  it("a HOLIDAY-SHIFTED expiry (synthetic: XpryDt 2026-12-24, actual 2026-12-23) matches a row on EITHER day", () => {
    const shifted = { ...FUTURE, xpryDt: "2026-12-24", actlXpryDt: "2026-12-23" };
    const keys = foRowContractKeys(shifted);
    const fut = (expiry: string) => contractKeyOf({ symbol: "BANKNIFTY", instrumentType: "future", exchange: "NSE", expiry, strike: null, optionType: null });
    expect(keys).toContain(fut("2026-12-24"));
    expect(keys).toContain(fut("2026-12-23"));
    const map = buildContractMarkMap([shifted]);
    expect(contractMarkFor({ symbol: "BANKNIFTY", instrumentType: "future", exchange: "NSE", expiry: "2026-12-24", strike: null, optionType: null }, map)?.price).toBe(64579.2);
  });

  it("STO/IDO collapse to OPT and STF/IDF to FUT; anything else has no key", () => {
    expect(foRowContractKeys(EXPIRY_DAY_OPTION)).toEqual(["OPT|NIFTY|2026-12-08|2600000|CE"]);
    expect(foRowContractKeys({ ...EXPIRY_DAY_OPTION, instr: "STO" })).toEqual(["OPT|NIFTY|2026-12-08|2600000|CE"]);
    expect(foRowContractKeys({ ...EXPIRY_DAY_OPTION, instr: "XXX" })).toEqual([]);
  });
});

describe("the mark rule", () => {
  it("an expiry-day option is priced at its ClsPric 1.00, NEVER SttlmPric 25930.51 (the underlying)", () => {
    const m = foMarkOfRow(EXPIRY_DAY_OPTION);
    expect(m).toEqual({ price: 1.0, asOf: "2026-12-08", untraded: false, actlExpiry: "2026-12-08" });
  });

  it("a future reads SttlmPric", () => {
    expect(foMarkOfRow({ ...FUTURE, clsPric: 64000 })?.price).toBe(64579.2);
  });

  it("a zero-volume option is flagged untraded and carries its day", () => {
    expect(foMarkOfRow(UNTRADED_OPTION)).toEqual({ price: 8.7, asOf: "2026-12-08", untraded: true, actlExpiry: "2027-01-25" });
  });

  it("a row dated after the actual expiry, or a non-positive price, is no mark", () => {
    expect(foMarkOfRow({ ...EXPIRY_DAY_OPTION, tradDt: "2026-12-09" })).toBeNull();
    expect(foMarkOfRow({ ...EXPIRY_DAY_OPTION, clsPric: 0 })).toBeNull();
    expect(foMarkOfRow({ ...FUTURE, sttlmPric: null })).toBeNull();
  });

  it("the map keeps each contract's NEWEST row (rows arrive trad_dt DESC)", () => {
    const older = { ...UNTRADED_OPTION, tradDt: "2026-12-07", clsPric: 9.1, ttlTradgVol: 10 };
    const map = buildContractMarkMap([UNTRADED_OPTION, older]);
    const t = { symbol: "ABCAPITAL", instrumentType: "option", exchange: "NSE", expiry: "2027-01-25", strike: 445, optionType: "CE" };
    expect(contractMarkFor(t, map)).toMatchObject({ price: 8.7, asOf: "2026-12-08", untraded: true });
  });

  it("contractMarkFor refuses a stale map entry dated after its own expiry and a keyless row", () => {
    const map = new Map([["OPT|NIFTY|2026-12-08|2600000|CE", { price: 5, asOf: "2026-12-09", untraded: false, actlExpiry: "2026-12-08" }]]);
    expect(contractMarkFor(opt(), map)).toBeNull();
    expect(contractMarkFor(opt({ exchange: "MCX" }), buildContractMarkMap([EXPIRY_DAY_OPTION]))).toBeNull();
    expect(contractMarkFor(opt(), buildContractMarkMap([EXPIRY_DAY_OPTION]))?.price).toBe(1.0);
  });
});
