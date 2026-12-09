import { describe, expect, it } from "vitest";
import { fyersTradingsymbol, stripSeriesSuffix } from "@/lib/import/pull-symbols";

/**
 * v4.9.0 W1 SE-09 (STATE §0.4 item 22): a Fyers BSE equity symbol carries the
 * BSE GROUP (`BSE:RELIANCE-A`), which the pull stored verbatim — so a BSE buy
 * pulled from Fyers and the same ticker from any other source never met. The
 * strip lives ONLY in `fyersTradingsymbol`, ONLY behind `BSE:`: real tickers
 * end in `-B` (X1 review PROBE-K), so NSE symbols and the shared key grammar
 * are pinned unchanged here.
 */
describe("fyersTradingsymbol — BSE group suffix", () => {
  it.each([
    ["BSE:RELIANCE-A", "RELIANCE", "A"],
    ["BSE:IDEA-B", "IDEA", "B"],
    ["BSE:SUZLON-T", "SUZLON", "T"],
    ["bse:reliance-a", "RELIANCE", "A"],
  ])("%s → %s (group %s returned as the series)", (raw, ticker, group) => {
    expect(fyersTradingsymbol(raw)).toEqual({ tradingsymbol: ticker, series: group });
  });

  it("an NSE ticker that really ends in -B keeps it (KLBRENG-B is the listed NSE symbol)", () => {
    expect(fyersTradingsymbol("NSE:KLBRENG-B")).toEqual({ tradingsymbol: "KLBRENG-B", series: null });
    expect(fyersTradingsymbol("KLBRENG-B")).toEqual({ tradingsymbol: "KLBRENG-B", series: null });
  });

  it("the NSE series rule still wins first, and a BSE derivative is untouched", () => {
    expect(fyersTradingsymbol("NSE:SBIN-EQ")).toEqual({ tradingsymbol: "SBIN", series: "EQ" });
    expect(fyersTradingsymbol("BSE:SENSEX2681377500PE")).toEqual({ tradingsymbol: "SENSEX2681377500PE", series: null });
  });

  it("groups outside the three named are NOT stripped (no real Fyers BSE fill has shown their form)", () => {
    expect(fyersTradingsymbol("BSE:PARMCOS-B-X")).toEqual({ tradingsymbol: "PARMCOS-B-X", series: null });
    expect(fyersTradingsymbol("BSE:ABC-XT")).toEqual({ tradingsymbol: "ABC-XT", series: null });
  });

  it("the shared key grammar never learns the group (real tickers end in -B)", () => {
    expect(stripSeriesSuffix("KLBRENG-B")).toBe("KLBRENG-B");
  });
});
