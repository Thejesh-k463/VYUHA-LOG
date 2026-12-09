// v4.9.0 W3 LB-19 — "{session} is your strongest window" needs the best-vs-worst gap
// to survive Benjamini–Yekutieli (the Clinic's q, family = every pair of tested
// sessions) under a day-clustered bootstrap; same-day and overnight trades are tested
// apart. Otherwise the finding is "not yet distinguishable" with the interval.
import { describe, expect, it } from "vitest";
import { cockpitReport, timeEdge, type CockpitTrade } from "@/lib/analytics/cockpit";

let id = 1;
const day = (i: number) => new Date(Date.UTC(2026, 1, 2 + i)).toISOString().slice(0, 10);
function t(p: Partial<CockpitTrade>): CockpitTrade {
  return {
    id: id++, symbol: "T", segment: "eq_intraday", netPnl: 0, buyValue: 100000, sellValue: 100000,
    buyDate: day(0), sellDate: day(0), entryTime: null, exitTime: null, isOpen: false, rMultiple: null, ...p,
  };
}
const titles = (rows: CockpitTrade[]) => cockpitReport(rows).findings.map((f) => f.title);

describe("LB-19 session edge", () => {
  it("a real gap over 30 days survives: the strongest-window finding, for same-day trades", () => {
    const rows: CockpitTrade[] = [];
    for (let d = 0; d < 30; d++) {
      rows.push(t({ buyDate: day(d), sellDate: day(d), entryTime: "10:00", exitTime: "10:30", netPnl: 800 + Math.sin(d) * 150 }));
      rows.push(t({ buyDate: day(d), sellDate: day(d), entryTime: "12:30", exitTime: "13:00", netPnl: -300 + Math.cos(d) * 150 }));
    }
    expect(titles(rows)).toContain("Morning trend is your strongest window for same-day trades");
    const e = timeEdge(rows).sessionEdge.intraday!;
    expect(e.survives).toBe(true);
    expect(e.lo!).toBeGreaterThan(0);
  });

  it("40 trades on ONE day are not a session edge (old: 'Morning trend is your strongest window')", () => {
    const rows = [
      ...Array.from({ length: 20 }, () => t({ entryTime: "10:30", netPnl: 500 })),
      ...Array.from({ length: 20 }, () => t({ entryTime: "12:00", netPnl: -300 })),
    ];
    const ts = titles(rows);
    expect(ts).not.toContain("Morning trend is your strongest window");
    expect(ts).toContain("No session stands out yet for same-day trades");
  });

  it("sessions whose trades share their day's fate: iid would call it, the day-clustered interval does not", () => {
    // Morning trades on days 0–7, midday trades on days 8–15, four per day sharing
    // their day's effect. The session gap is +801.
    const rows: CockpitTrade[] = [];
    for (let d = 0; d < 16; d++) {
      const dayEffect = Math.sin(d * 2.3) * 1400;
      const morning = d < 8;
      for (let k = 0; k < 4; k++) {
        rows.push(t({ buyDate: day(d), sellDate: day(d), entryTime: morning ? "10:00" : "12:30", exitTime: morning ? "10:20" : "12:50", netPnl: (morning ? 400 : -400) + dayEffect + k }));
      }
    }
    // Counting 32 independent trades per arm, a two-sample interval sits above 0 …
    const arm = (s: string) => rows.filter((r) => r.entryTime === s).map((r) => r.netPnl);
    const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
    const varOf = (x: number[]) => x.reduce((a, b) => a + (b - mean(x)) ** 2, 0) / (x.length - 1);
    const [a, b] = [arm("10:00"), arm("12:30")];
    expect(mean(a) - mean(b) - 2 * Math.sqrt(varOf(a) / a.length + varOf(b) / b.length)).toBeGreaterThan(0);
    // … resampling the 16 DAYS, it does not (old: "Morning trend is your strongest window").
    expect(titles(rows)).not.toContain("Morning trend is your strongest window");
    expect(titles(rows)).toContain("No session stands out yet for same-day trades");
    const e = timeEdge(rows).sessionEdge.intraday!;
    expect(e.survives).toBe(false);
    expect(e.lo!).toBeLessThan(0);
    expect(titles(rows)).toContain("No session stands out yet for same-day trades");
  });

  it("same-day and overnight trades are tested apart, never pooled", () => {
    const rows: CockpitTrade[] = [];
    for (let d = 0; d < 30; d++) {
      // Overnight: a clear morning-over-midday gap.
      rows.push(t({ buyDate: day(d * 2), sellDate: day(d * 2 + 1), entryTime: "10:00", exitTime: "10:00", netPnl: 900 + Math.sin(d) * 100 }));
      rows.push(t({ buyDate: day(d * 2), sellDate: day(d * 2 + 1), entryTime: "12:30", exitTime: "12:30", netPnl: -400 + Math.cos(d) * 100 }));
    }
    expect(titles(rows)).toContain("Morning trend is your strongest window for trades held overnight or longer");
    const te = timeEdge(rows);
    expect(te.sessionEdge.intraday).toBeNull();
    expect(te.sessionEdge.delivery!.survives).toBe(true);
    expect(titles(rows)).toContain("Morning trend is your strongest window for trades held overnight or longer");
  });
});
