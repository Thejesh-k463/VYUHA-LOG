// v4.9.0 W3 FE-12 — ONE behaviour event model (lib/analytics/behaviour-events.ts).
// The gate is audit 42's four synthetic books (42-AUDIT-UI-COPY.md U1, U2, U4,
// B2) with the values 47-FEATURE-ATTACK:371 names as the pass: afterLoss.trades
// 0, re-entry 0, minute hold ratio ~34, B2 quartiles flat — plus a two-account
// All-view book and a short-only sizing book. Each was RED on the pre-FE-12 code.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  behaviourEvents,
  priorOutcomes,
  sameDayReentries,
  sequenceKeyFor,
  type BehaviourInput,
} from "@/lib/analytics/behaviour-events";
import { cockpitReport, holdingBehaviour, sizingBehaviour, tiltBehaviour, type CockpitTrade } from "@/lib/analytics/cockpit";
import { COCKPIT_RULES } from "@/lib/intelligence/rules/cockpit";
import { runRules } from "@/lib/intelligence/insight";
import { edgeClinic, type ClinicTrade } from "@/lib/analytics/edge-clinic";

let id = 1;
function t(p: Partial<CockpitTrade> = {}): CockpitTrade {
  return {
    id: p.id ?? id++,
    symbol: "TEST",
    segment: "eq_intraday",
    netPnl: 0,
    buyValue: 100000,
    sellValue: 100000,
    buyDate: "2026-01-05",
    sellDate: "2026-01-05",
    entryTime: null,
    exitTime: null,
    isOpen: false,
    rMultiple: null,
    ...p,
  };
}

describe("audit 42 U1 — tilt is ordered by ENTRY against prior EXITS, not by exit", () => {
  // Loss A runs 10:00→11:00. Trade B runs 09:30→14:00: entered BEFORE A lost.
  const A = t({ netPnl: -500, entryTime: "10:00", exitTime: "11:00" });
  const B = t({ netPnl: 300, entryTime: "09:30", exitTime: "14:00" });

  it("B is not 'after a loss' (old: afterLoss.trades 1, sameDayReentryAfterLoss 1)", () => {
    const tb = tiltBehaviour([A, B]);
    expect(tb.afterLoss.trades).toBe(0);
    expect(tb.sameDayReentryAfterLoss).toBe(0);
  });

  it("a short's ENTRY is its sale: a short sold before the loss closed is not after it", () => {
    // Short S: sold 2026-01-05 09:30, bought back 2026-01-07. Old key was
    // sellDate (its ENTRY) — so it sorted as if it closed on the 5th.
    const loss = t({ netPnl: -400, buyDate: "2026-01-06", sellDate: "2026-01-06", entryTime: "10:00", exitTime: "10:30" });
    const S = t({ netPnl: 900, buyQty: 10, sellQty: 10, side: "short", sellDate: "2026-01-05", buyDate: "2026-01-07", entryTime: "09:30", exitTime: "11:00" });
    const next = t({ netPnl: 100, buyDate: "2026-01-08", sellDate: "2026-01-08", entryTime: "09:30", exitTime: "09:45" });
    const tb = tiltBehaviour([loss, S, next]);
    // S entered on the 5th, before anything closed; `next` follows S (a win, 7th).
    expect(tb.afterLoss.trades).toBe(0);
    expect(tb.afterWin.trades).toBe(1);
    expect(tb.afterWin.netPnl).toBe(100);
  });
});

describe("audit 42 U2 — same-day re-entry compares this ENTRY with the loss's EXIT", () => {
  it("a swing entered 2026-01-05 and exited the day of a loss is no re-entry (old: 1)", () => {
    const loss = t({ netPnl: -300, buyDate: "2026-01-08", sellDate: "2026-01-08", entryTime: "09:40", exitTime: "10:30" });
    const swing = t({ netPnl: 800, buyDate: "2026-01-05", sellDate: "2026-01-08", entryTime: "10:00", exitTime: "15:00" });
    expect(tiltBehaviour([loss, swing]).sameDayReentryAfterLoss).toBe(0);
    expect(sameDayReentries(behaviourEvents([loss, swing]))).toHaveLength(0);
  });

  it("the tilt panel and revenge-reentry-minutes count the SAME pairs", () => {
    const rows: CockpitTrade[] = [];
    for (let d = 1; d <= 12; d++) {
      const date = `2026-02-${String(d).padStart(2, "0")}`;
      rows.push(t({ buyDate: date, sellDate: date, netPnl: -500, entryTime: "09:30", exitTime: "10:00" }));
      rows.push(t({ buyDate: date, sellDate: date, netPnl: d <= 6 ? -800 : 600, entryTime: d <= 6 ? "10:05" : "11:30", exitTime: d <= 6 ? "10:20" : "12:00" }));
    }
    const rep = cockpitReport(rows);
    const fired = runRules(COCKPIT_RULES, { ...rep, trades: rows }).find((i) => i.id === "revenge-reentry-minutes");
    expect(rep.tilt.sameDayReentryAfterLoss).toBe(12);
    expect(fired?.sampleSize).toBe(12);
  });
});

describe("audit 42 U4 — hold in minutes for same-day trades, never floored to a day", () => {
  it("15 winners held 10 min and 15 losers held 5h40m: ratio 34 and the intraday finding fires (old: 1d/1d/1x)", () => {
    const rows = [
      ...Array.from({ length: 15 }, () => t({ netPnl: 200, entryTime: "09:20", exitTime: "09:30" })),
      ...Array.from({ length: 15 }, () => t({ netPnl: -200, entryTime: "09:20", exitTime: "15:00" })),
    ];
    const h = holdingBehaviour(rows);
    // Observable on HEAD's shape: the days figure no longer floors these to "1d".
    expect(h.avgWinDays).not.toBe(1);
    expect(h.avgLossDays).not.toBe(1);
    expect(h.intraday.ratio).toBe(34);
    const ids = cockpitReport(rows).findings.map((f) => f.title);
    expect(ids).toContain("Same-day losers are held longer than winners");
  });
});

describe("audit 42 B2 — size is the OPENING leg", () => {
  // 40 shorts, each sold for exactly ₹10,000; 20 win, 20 lose. Old: sorted on
  // buyValue (the cover) → "Largest 25% exp=-5100", "Your largest positions are
  // not your best". Every position was the same size.
  const shorts = Array.from({ length: 40 }, (_, i) => {
    const win = i % 2 === 0;
    const cover = win ? 2100 : 15100; // includes a few ₹0 buy-backs below
    return t({
      netPnl: win ? 7900 : -5100,
      buyQty: 10,
      sellQty: 10,
      side: "short",
      sellValue: 10000,
      buyValue: i % 8 === 0 ? 0 : cover,
      sellDate: `2026-03-${String((i % 28) + 1).padStart(2, "0")}`,
      buyDate: `2026-03-${String((i % 28) + 1).padStart(2, "0")}`,
    });
  });

  it("equal sizes are FLAT: no quartiles drawn, no conviction finding, ₹0 buy-backs counted", () => {
    // Old: sorted on the cover → "Largest 25% exp=-5100 … biggerIsBetter false".
    for (const book of [shorts, [...shorts.filter((s) => s.netPnl > 0), ...shorts.filter((s) => s.netPnl < 0)]]) {
      const s = sizingBehaviour(book);
      expect(s.biggerIsBetter).toBeNull();
      expect(s.sizesFlat).toBe(true);
      expect(s.insufficient).toBe(false);
      // A tie-broken split of equal sizes would draw an outcome sort as "size".
      expect(s.quartiles).toEqual([]);
      expect(cockpitReport(book).findings.map((f) => f.title)).not.toContain("Your largest positions are not your best");
    }
  });

  it("₹0 buy-backs are sized by their sale (old: dropped)", () => {
    const sized = shorts.map((s, i) => ({ ...s, sellValue: 10000 + i * 100 }));
    const s = sizingBehaviour(sized);
    expect(s.quartiles.reduce((n, q) => n + q.trades, 0)).toBe(40);
  });

  it("sizing-after-loss reads the short's sale, not its cover", () => {
    // 30 alternating shorts on distinct days: loss then a short opened at 2L.
    const rows = Array.from({ length: 30 }, (_, i) => {
      const date = new Date(Date.UTC(2026, 3, 1 + i)).toISOString().slice(0, 10);
      const afterLoss = i % 2 === 1;
      return t({
        buyQty: 5, sellQty: 5, side: "short", buyDate: date, sellDate: date,
        sellValue: afterLoss ? 200000 : 100000,
        buyValue: afterLoss ? 199900 : 100500, // covers: near the sale
        netPnl: afterLoss ? 100 : -500,
      });
    });
    const insight = COCKPIT_RULES.find((r) => r.id === "sizing-after-loss")!.compute({ ...cockpitReport(rows), trades: rows });
    expect(insight?.evidence.find((e) => e.label === "step up")?.value).toBe("33.33%");
  });
});

describe("two accounts in the All view — one person's loss is not 'before' another person's trade", () => {
  it("A's loss does not make B's next trade 'after a loss'", () => {
    const keyOf = sequenceKeyFor([
      { id: 1, name: "Me", taxIdentity: "ABCDE1234F" },
      { id: 2, name: "Spouse", taxIdentity: "" },
    ]);
    const a = t({ netPnl: -900, entryTime: "09:20", exitTime: "09:40", sequenceKey: keyOf(1) });
    const b = t({ netPnl: 400, entryTime: "10:00", exitTime: "10:30", sequenceKey: keyOf(2) });
    const tb = tiltBehaviour([a, b]);
    expect(tb.afterLoss.trades).toBe(0);
    expect(tb.sameDayReentryAfterLoss).toBe(0);
    // The same two trades in ONE book: b IS a re-entry after a loss.
    const one = tiltBehaviour([{ ...a, sequenceKey: "x" }, { ...b, sequenceKey: "x" }]);
    expect(one.afterLoss.trades).toBe(1);
    expect(one.sameDayReentryAfterLoss).toBe(1);
  });

  it("Arjun's Eye keys every row on its account's tax person (the All-view seam)", () => {
    const src = readFileSync(path.join(process.cwd(), "app/(app)/arjuns-eye/page.tsx"), "utf8");
    expect(src).toContain("const seqKey = sequenceKeyFor(getAccounts());");
    expect(src).toContain("sequenceKey: seqKey(t.accountId),");
    // …and the projection carries the column the key is read from.
    const q = readFileSync(path.join(process.cwd(), "lib/queries/trades.ts"), "utf8");
    const block = q.slice(q.indexOf("const ARJUN_FIELDS"), q.indexOf("export type ArjunTrade"));
    expect(block).toContain('"accountId"');
    expect(block).toContain('"importNotes"');
  });

  it("two accounts of ONE tax person are one behaviour sequence", () => {
    const keyOf = sequenceKeyFor([
      { id: 1, taxIdentity: "abcde1234f" },
      { id: 3, taxIdentity: " ABCDE1234F " },
    ]);
    expect(keyOf(1)).toBe(keyOf(3));
    expect(keyOf(9)).toBe("account:9");
  });
});

describe("the Edge Clinic reads the SAME events (re-entry arm, after-loss arm, hold clock)", () => {
  const ct = (p: Partial<ClinicTrade> & { id: number }): ClinicTrade => ({
    segment: "eq_intraday", buyQty: 10, sellQty: 10, side: "long", buyDate: "2026-01-08", sellDate: "2026-01-08",
    entryTime: null, exitTime: null, isOpen: false, grossPnl: 0, chargesTotal: 0, netPnl: 0, rMultiple: 0,
    riskAmount: 1000, riskSource: "set", slPlanned: null, trailingSl: null, avgBuyPrice: 100, avgSellPrice: 100,
    setupTag: null, ruleViolations: null, entryDte: null, lotSize: null, ...p,
  });
  const checksOf = (ts: ClinicTrade[]) => edgeClinic(ts, { today: "2026-02-01" }).behaviour[0];

  it("U2: a swing entered days earlier is not a same-day re-entry (old Clinic: 1)", () => {
    const b = checksOf([
      ct({ id: 1, netPnl: -300, rMultiple: -1, entryTime: "09:40", exitTime: "10:30" }),
      ct({ id: 2, netPnl: 800, rMultiple: 2, buyDate: "2026-01-05", entryTime: "10:00", exitTime: "15:00" }),
    ]);
    const re = b.checks.find((c) => c.id === "re-entry")!;
    expect(re.arms[1].n).toBe(0);
  });

  it("U1: a trade entered before the loss closed is not 'after a loss' (old Clinic: 1)", () => {
    const b = checksOf([
      ct({ id: 1, netPnl: -500, rMultiple: -1, entryTime: "10:00", exitTime: "11:00" }),
      ct({ id: 2, netPnl: 300, rMultiple: 1, entryTime: "09:30", exitTime: "14:00" }),
    ]);
    expect(b.checks.find((c) => c.id === "after-loss")!.arms[1].n).toBe(0);
  });

  it("the prior outcome is a WHOLE-BOOK fact: an option loss at 10:00 makes a 10:05 equity entry 'after a loss' (as on Arjun's Eye)", () => {
    const rows = [
      ct({ id: 1, segment: "index_option", netPnl: -500, rMultiple: -1, entryTime: "09:30", exitTime: "10:00" }),
      ct({ id: 2, netPnl: 300, rMultiple: 1, entryTime: "10:05", exitTime: "10:30" }),
    ];
    const eq = edgeClinic(rows, { today: "2026-02-01" }).behaviour.find((b) => b.segment === "eq_intraday")!;
    expect(eq.checks.find((c) => c.id === "after-loss")!.arms[1].n).toBe(1);
    expect(eq.checks.find((c) => c.id === "re-entry")!.arms[1].n).toBe(1);
    const asCockpit = tiltBehaviour(rows.map((r) => t({ id: r.id, netPnl: r.netPnl, buyDate: r.buyDate, sellDate: r.sellDate, entryTime: r.entryTime, exitTime: r.exitTime })));
    expect(asCockpit.afterLoss.trades).toBe(1);
  });

  it("an untimed same-day pair is refused from the after-loss arms and shows as coverage", () => {
    const b = checksOf([
      ct({ id: 1, netPnl: -500, rMultiple: -1 }),
      ct({ id: 2, netPnl: 300, rMultiple: 1 }),
    ]);
    const al = b.checks.find((c) => c.id === "after-loss")!;
    expect(al.arms[0].n + al.arms[1].n).toBe(0);
    expect(al.coverage).toEqual({ withData: 0, of: 2 });
  });

  it("same-day trades never sit in the DAYS hold arms as 0 days (old: pooled)", () => {
    const b = checksOf([
      ct({ id: 1, netPnl: 100, rMultiple: 1, entryTime: "09:20", exitTime: "09:30" }),
      ct({ id: 2, netPnl: -100, rMultiple: -1, entryTime: "09:20", exitTime: "15:00" }),
    ]);
    expect(b.hold.days.winners.n + b.hold.days.losers.n).toBe(0);
    expect(b.hold.minutes.winners.n + b.hold.minutes.losers.n).toBe(2);
  });
});

describe("the prior-outcome rule, edge cases", () => {
  const ev = (rows: BehaviourInput[]) => {
    const events = behaviourEvents(rows);
    const priors = priorOutcomes(events);
    return new Map(events.map((e, k) => [e.trade.id, priors[k]]));
  };
  const b = (p: Partial<BehaviourInput> & { id: number }): BehaviourInput => ({
    netPnl: 0, buyValue: 1, sellValue: 1, buyDate: "2026-05-04", sellDate: "2026-05-04",
    entryTime: null, exitTime: null, isOpen: false, ...p,
  });

  it("an earlier day's untimed exits that DISAGREE make the next day unordered; that AGREE do not", () => {
    const disagree = ev([b({ id: 1, netPnl: 5 }), b({ id: 2, netPnl: -5 }), b({ id: 3, buyDate: "2026-05-05", sellDate: "2026-05-05" })]);
    expect(disagree.get(3)?.kind).toBe("unordered");
    const agree = ev([b({ id: 1, netPnl: -5 }), b({ id: 2, netPnl: -5 }), b({ id: 3, buyDate: "2026-05-05", sellDate: "2026-05-05" })]);
    expect(agree.get(3)).toMatchObject({ kind: "ordered", outcome: "loss" });
  });

  it("an exit at the very minute of the entry counts as before it", () => {
    const m = ev([b({ id: 1, netPnl: -5, entryTime: "09:30", exitTime: "10:00" }), b({ id: 2, netPnl: 5, entryTime: "10:00", exitTime: "10:10" })]);
    expect(m.get(2)).toMatchObject({ kind: "ordered", outcome: "loss" });
  });

  it("a legacy DD-MM-YYYY date is normalised before comparing", () => {
    const m = ev([b({ id: 1, netPnl: -5, buyDate: "04-05-2026", sellDate: "04-05-2026" }), b({ id: 2, buyDate: "2026-05-06", sellDate: "2026-05-06" })]);
    expect(m.get(2)).toMatchObject({ kind: "ordered", outcome: "loss" });
  });

  it("a row whose exit precedes its entry is never its own prior — the walk looks further back", () => {
    const m = ev([
      b({ id: 1, netPnl: -5, buyDate: "2026-05-01", sellDate: "2026-05-01" }),
      // Stored short, but bought on the 3rd and sold on the 5th: entry 5th, exit 3rd.
      b({ id: 2, netPnl: 5, buyQty: 1, sellQty: 1, side: "short", buyDate: "2026-05-03", sellDate: "2026-05-05" }),
    ]);
    expect(m.get(2)).toMatchObject({ kind: "ordered", outcome: "loss" });
  });

  it("open trades are not events", () => {
    expect(behaviourEvents([b({ id: 1, isOpen: true })])).toHaveLength(0);
  });
});
