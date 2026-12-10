import { describe, it, expect } from "vitest";
import {
  aggregateTradesByFy,
  computeFySetOff,
  computeTaxTimeline,
  classifyGain,
  type CapitalGainsTrade,
  type FyGrossGains,
} from "@/lib/analytics/capital-gains";
import { computeHarvest, harvestHeadroom, ipoRowsClosedSince, openLotsOf, partialLot, realisedCgBucketsOf, type OpenLot } from "@/lib/analytics/harvest";
import { setOffAsymmetry } from "@/lib/analytics/tax-levers";
import { readFileSync } from "node:fs";
import { buildLossLedger } from "@/lib/analytics/loss-ledger";
import { ipoCgTrade } from "@/lib/analytics/itr";
import { listSourceFiles, scanSource } from "./helpers/field-rules";

/**
 * v4.9.0 W0 D1 (TX-01/02, audit M3 + B1 + B2) — the YEAR's tax total, which no
 * test pinned before (43-AUDIT F1: only the head's `exemption: null` was). The
 * ₹1.25 L exemption is s.112A's alone; a gold/silver/international unit's
 * long-term gain (s.112) is taxed from the first rupee at its own rate.
 */

/** A long-term delivery sale in FY 2025-26 (held 2024-01-10 → 2026-02-10). */
const ltSale = (assetClass: CapitalGainsTrade["assetClass"], gain: number): CapitalGainsTrade => ({
  segment: "eq_delivery",
  assetClass,
  buyDate: "2024-01-10",
  sellDate: "2026-02-10",
  fyDate: "2026-02-10",
  buyValue: 100000,
  sellValue: 100000 + gain,
  netPnl: gain,
});

const yearOf = (trades: CapitalGainsTrade[]): FyGrossGains => {
  const rows = aggregateTradesByFy(trades, 4, "2025-26");
  expect(rows).toHaveLength(1);
  return rows[0];
};

describe("FY total — the 112A exemption never reaches an s.112 gain (D1)", () => {
  it("a lone ₹1 L gold-ETF LTCG is taxed ₹12,500, not ₹0", () => {
    const gross = yearOf([ltSale("otherUnit", 100000)]);
    expect(gross.ltcgExemption).toBe(0);
    const r = computeFySetOff(gross, []);
    expect(r.taxDue).toBe(12500);
  });

  it("equity ₹50 k + gold ₹1 L → ₹12,500 (the equity gain sits inside its own exemption)", () => {
    const r = computeFySetOff(yearOf([ltSale("share", 50000), ltSale("otherUnit", 100000)]), []);
    expect(r.taxDue).toBe(12500);
    expect(r.taxableLtcg).toBe(150000);
  });

  it("equity alone keeps its exemption: ₹2 L 112A → (2 L − 1.25 L) × 12.5% = ₹9,375", () => {
    expect(computeFySetOff(yearOf([ltSale("share", 200000)]), []).taxDue).toBe(9375);
  });

  it("a short-term loss that could meet BOTH a 112A and an s.112 gain states no total", () => {
    const st: CapitalGainsTrade = { ...ltSale("share", -50000), buyDate: "2025-12-01" };
    const r = computeFySetOff(yearOf([st, ltSale("share", 100000), ltSale("otherUnit", 100000)]), []);
    expect(r.taxDue).toBeNull();
    expect(r.taxDueBlankReasons.join(" ")).toMatch(/S\.112A.*S\.112|both/i);
  });

  it("a same-year LONG-term loss row is a choice too: equity −50 k, equity +1 L, gold +1 L → no total, ₹12,500 or ₹6,250", () => {
    const r = computeFySetOff(yearOf([ltSale("share", -50000), ltSale("share", 100000), ltSale("otherUnit", 100000)]), []);
    expect(r.taxDue).toBeNull();
    expect(r.taxDueAlternatives.map((a) => a.taxDue).sort()).toEqual([12500, 6250].sort());
    expect(r.taxableLtcg).toBe(150000);
  });

  it("a brought-forward LTCL that could meet both long-term buckets states no total", () => {
    const r = computeFySetOff(yearOf([ltSale("share", 100000), ltSale("otherUnit", 100000)]), [
      { bucket: "ltcl", fyIncurred: "2023-24", amount: 50000 },
    ]);
    expect(r.taxDue).toBeNull();
  });

  it("TB-S1: FY 2024-25, 112A ₹1.5 L in June (10%) + gold ₹1.2 L in August (12.5%) → ₹5,000 + ₹15,000 = ₹20,000", () => {
    const share: CapitalGainsTrade = { ...ltSale("share", 150000), buyDate: "2021-01-10", sellDate: "2024-06-10", fyDate: "2024-06-10" };
    const gold: CapitalGainsTrade = { ...ltSale("otherUnit", 120000), buyDate: "2021-01-10", sellDate: "2024-08-10", fyDate: "2024-08-10" };
    const rows = aggregateTradesByFy([share, gold], 4, "2026-27");
    expect(rows.map((r) => r.fy)).toEqual(["2024-25"]);
    // Each bucket at its OWN rate: the blended long-term rate would give 20,625.
    expect(computeFySetOff(rows[0], []).taxDue).toBe(20000);
  });

  it("a loss with ONE lawful long-term target still states the total", () => {
    // STCL 50 k, only a gold LTCG of 1 L: (1 L − 50 k) × 12.5% = 6,250.
    const st: CapitalGainsTrade = { ...ltSale("share", -50000), buyDate: "2025-12-01" };
    expect(computeFySetOff(yearOf([st, ltSale("otherUnit", 100000)]), []).taxDue).toBe(6250);
  });
});

/** A hand-built FY for the set-off-order cases (FY 2025-26 rates). */
const fy = (name: string, over: Partial<FyGrossGains>): FyGrossGains => ({
  fy: name, stcg111A: 0, stcgOther: 0, ltcg112A: 0, ltcg112: 0, cgUndetermined: 0,
  speculative: 0, nonSpeculative: 0, notDeductedMtf: 0, sttAddedBack: 0, blankReasons: [],
  stcgRate: 0.2, ltcgRate: 0.125, ltcg112ARate: 0.125, ltcg112Rate: 0.125, ltcgExemption: 125000, ...over,
});

describe("set-off ORDER — same head first (s.70), then across heads (s.71) (D2, audit M2)", () => {
  it("F&O −5 L meets the +2 L speculative profit FIRST, then STCG: STCG 2 L, ₹40,000, spec 0", () => {
    const r = computeFySetOff(fy("2025-26", { nonSpeculative: -500000, speculative: 200000, stcg111A: 500000 }), []);
    expect(r.taxableSpeculative).toBe(0);
    expect(r.taxableStcg).toBe(200000);
    expect(r.taxDue).toBe(40000);
    expect(r.carryForwardBlankReason).toBeNull();
  });

  it("an F&O loss that could meet STCG OR LTCG states no total, and lists the alternatives", () => {
    const r = computeFySetOff(fy("2025-26", { nonSpeculative: -100000, stcg111A: 100000, ltcg112A: 200000 }), []);
    expect(r.taxDue).toBeNull();
    // Against STCG: 0 + (2 L − 1.25 L) × 12.5% = 9,375. Against LTCG: 1 L × 20% = 20,000.
    expect(r.taxDueAlternatives.map((a) => a.taxDue).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([9375, 20000]);
  });

  it("THE FORK: F&O −1 L, STCG +1 L, LTCG +1 L, b/f LTCL 1 L → the carry-out itself depends on the choice", () => {
    const r = computeFySetOff(
      fy("2025-26", { nonSpeculative: -100000, stcg111A: 100000, ltcg112A: 100000 }),
      [{ bucket: "ltcl", fyIncurred: "2022-23", amount: 100000 }],
    );
    expect(r.taxDue).toBeNull();
    expect(r.taxDueAlternatives).toHaveLength(2);
    expect(r.carryForwardBlankReason).toMatch(/2025-26/);
  });

  it("…and every LATER year's total is blank, naming the forked FY", () => {
    const [, next] = computeTaxTimeline(
      [
        fy("2025-26", { nonSpeculative: -100000, stcg111A: 100000, ltcg112A: 100000 }),
        fy("2026-27", { stcg111A: 50000 }),
      ],
      [{ bucket: "ltcl", fyIncurred: "2022-23", amount: 100000 }],
    );
    expect(next.taxDue).toBeNull();
    expect(next.taxDueBlankReasons.join(" ")).toMatch(/2025-26/);
    expect(next.carryForwardBlankReason).toMatch(/2025-26/);
    // The loss ledger states no vintage for a forked carry-out (default-order lots would read as fact).
    const withLots = { ...next, newCarryForward: [{ bucket: "ltcl" as const, fyIncurred: "2022-23", amount: 100000 }] };
    expect(buildLossLedger([withLots])).toEqual([]);
    expect(buildLossLedger([{ ...withLots, carryForwardBlankReason: null }])).toHaveLength(1);
  });

  it("alternatives that agree on tax AND carry-out are not a fork", () => {
    // F&O −50 k against STCG 1 L or an s.112 gain 1 L, both at 12.5% and neither
    // exempt: either choice gives the same tax and the same carry-out.
    const r = computeFySetOff(fy("2025-26", { nonSpeculative: -50000, stcg111A: 100000, ltcg112: 100000, stcgRate: 0.125 }), []);
    expect(r.taxDue).toBe(Math.round(150000 * 0.125));
    expect(r.taxDueAlternatives).toEqual([]);
  });
});

describe("setOffAsymmetry — speculative profit absorbs the F&O loss first (D2)", () => {
  it("F&O −5 L, spec +2 L, CG +5 L → 3 L can meet capital gains, not 5 L", () => {
    expect(setOffAsymmetry({ fnoBusiness: -500000, speculative: 200000, capitalGains: 500000 }, "2025-26").absorbableNow).toBe(300000);
  });
});

describe("field rule exemption-112a — the exemption is read as stated (D1)", () => {
  const scan = (src: string) => scanSource("fixture.ts", src, ["exemption-112a"]);
  it("sees the HEAD 560fe40 defect shape, and the `??`-schedule twin", () => {
    expect(scan("const x = { ltcgExemption: r.exemption || fallbackRates.ltcgExemption };")).toHaveLength(1);
    expect(scan("const e = head.exemption ?? rates.ltcgExemption;")).toHaveLength(1);
    expect(scan("const e = head.exemption ?? 0; const f = r.exemption;")).toEqual([]);
  });
  it("the tree is clean (the 112A block in itr-schedule.ts is allowlisted with its reason)", () => {
    const files = listSourceFiles(["lib", "app", "components"]);
    const hits = files.flatMap((f) => scanSource(f, readFileSync(f, "utf8"), ["exemption-112a"]));
    expect(hits).toEqual([]);
  });
});

describe("IPO exit STT is added back in the capital-gains bucket (D8, s.48 proviso)", () => {
  it("ipoCgTrade carries the IPO's sttCtt, so classifyGain adds it back; a null stays null", () => {
    const row = {
      segment: "eq_delivery", assetClass: "share" as const, instrumentType: "equity",
      buyDate: "2025-06-01", sellDate: "2025-06-10", fyDate: "2025-06-10",
      grossPnl: 1000, netPnl: 960, buyValue: 10000, sellValue: 11000, chargesTotal: 40, isOpen: false, sttCtt: 11,
    };
    const cg = ipoCgTrade(row);
    expect(cg.sttCtt).toBe(11);
    expect(classifyGain(cg)?.taxableGain).toBe(971);
    expect(ipoCgTrade({ ...row, sttCtt: null }).sttCtt ?? null).toBeNull();
  });
});

const lt = (unrealised: number): OpenLot => ({ id: 1, symbol: "X", term: "LT", qty: 100, entry: 1000, mtm: 1000 + unrealised / 100, unrealised });
const st = (unrealised: number): OpenLot => ({ ...lt(unrealised), term: "ST" });
const none = { stcg111A: 0, stcgOther: 0, ltcg112A: 0, ltcg112: 0 };

describe("harvest 'Est. tax saved' — per bucket, blank where it cannot be stated (D1, audit B1/B2)", () => {
  it("an LT loss against a gold LTCG in FY 2025-26 saves ₹6,250 (12.5%, no exemption)", () => {
    const r = computeHarvest([lt(-50000)], { ...none, ltcg112: 100000 }, "2026-01-15", "2026-03-31");
    expect(r.taxSaved).toBe(6250);
  });

  it("the same case in FY 2026-27 saves ₹6,250 at s.197's 12.5% (D6 flipped this from null)", () => {
    const r = computeHarvest([lt(-50000)], { ...none, ltcg112: 100000 }, "2026-11-20", "2027-03-31");
    expect(r.taxSaved).toBe(6250);
  });

  it("a lone ₹1 L gold LTCG in FY 2026-27 is taxed ₹12,500 under s.197 (D6)", () => {
    const sale: CapitalGainsTrade = { ...ltSale("otherUnit", 100000), sellDate: "2026-06-01", fyDate: "2026-06-01" };
    const [y] = aggregateTradesByFy([sale], 4, "2026-27");
    expect(computeFySetOff(y, []).taxDue).toBe(12500);
  });

  it("a slab-rate short-term gain blanks the figure (never priced at 20%)", () => {
    const r = computeHarvest([st(-10000)], { ...none, stcgOther: 40000 }, "2026-01-15", "2026-03-31");
    expect(r.taxSaved).toBeNull();
  });

  it("a long-term loss that could meet both 112A and s.112 gains blanks the figure", () => {
    const r = computeHarvest([lt(-50000)], { ...none, ltcg112A: 300000, ltcg112: 100000 }, "2026-01-15", "2026-03-31");
    expect(r.taxSaved).toBeNull();
  });

  it("an equity-only book is unchanged: LT loss 1 L vs 112A 4 L → 12,500", () => {
    const r = computeHarvest([lt(-100000)], { ...none, ltcg112A: 400000 }, "2026-12-01", "2027-03-31");
    expect(r.taxSaved).toBe(12500);
  });

  it("TB-S4: s.70(3) nets the buckets first — {112A −50 k, 112 +1 L} + an 80 k STCL lot saves ₹6,250 (not 10,000)", () => {
    const r = computeHarvest([st(-80000)], { ...none, ltcg112A: -50000, ltcg112: 100000, ltcg112ALoss: 50000 }, "2026-01-15", "2026-03-31");
    expect(r.taxSaved).toBe(6250);
  });
});

/**
 * v4.9.0 fix wave FX-TAX D2. MB-F1: an unmarked lot has NO unrealised figure
 * (the average-price fallback fabricated a staged tranche's loss). The 112A
 * fork: a realised same-year long-term loss row that could meet a 112A OR an
 * s.112 gain is the taxpayer's choice (F2) — the set-off engine forks on it,
 * so the harvest saving may not silently pick one. MB-F5: both pages fold in
 * the exited IPOs THE tax base files.
 */
describe("harvest — no mark, no figure; the starting fork; the IPO rows (D2)", () => {
  const trancheTrade = { id: 7, symbol: "X", segment: "eq_delivery", buyDate: "2025-01-10", buyQty: 200, sellQty: 100, avgBuyPrice: 150 };
  const tranches = new Map([[7, [{ legId: 2, tradeDate: "2025-12-10", price: 200, openQty: 100 }]]]);

  it("MB-F1: an unmarked staged tranche is no loss, no candidate and no saving", () => {
    const lots = openLotsOf([trancheTrade], tranches, () => null, () => "ST");
    expect(lots.map((l) => [l.mtm, l.unrealised])).toEqual([[null, null]]);
    const r = computeHarvest(lots, { ...none, stcg111A: 100000 }, "2026-01-15", "2026-03-31");
    expect([r.stLoss, r.candidates.length, r.taxSaved]).toEqual([0, 0, 0]);
    // A partial of an unmarked lot stays unmarked.
    expect(partialLot(lots[0], 10).unrealised).toBeNull();
  });

  it("MB-F1: an unmarked PLAIN (unstaged) trade is null too — never a fabricated 0", () => {
    const lots = openLotsOf([{ ...trancheTrade, id: 8 }], new Map(), () => null, () => "LT");
    expect(lots[0].unrealised).toBeNull();
  });

  it("the starting position is a fork: 112A +1 L with a −1 L 112A loss row, gold +1 L → the saving is blank", () => {
    // Engine: the 1 L loss may meet the 112A gain or the gold gain → no total.
    const trades = [ltSale("share", 100000), ltSale("share", -100000), ltSale("otherUnit", 100000)];
    expect(computeFySetOff(yearOf(trades), []).taxDue).toBeNull();
    const { gains } = realisedCgBucketsOf(trades);
    expect(gains).toEqual({ stcg111A: 0, stcgOther: 0, ltcg112A: 0, ltcg112: 100000, ltcg112ALoss: 100000, ltcg112Loss: 0 });
    // The netted buckets alone read {112A 0, 112 1 L} and priced 50 k at 12.5% = 6,250.
    expect(computeHarvest([lt(-50000)], gains, "2026-01-15", "2026-03-31").taxSaved).toBeNull();
  });

  it("the 112A exemption headroom is '—' under a starting fork, and stated otherwise", () => {
    const forked = realisedCgBucketsOf([ltSale("share", 100000), ltSale("share", -100000), ltSale("otherUnit", 100000)]).gains;
    expect(harvestHeadroom(forked, 125000)).toBeNull();
    expect(harvestHeadroom({ ...none, ltcg112A: 50000 }, 125000)).toBe(75000);
    const sim = readFileSync("components/reports/harvest-sim.tsx", "utf8");
    expect(sim).toMatch(/const headroom = harvestHeadroom\(gains, full\.rates\.ltcgExemption\)/);
  });

  it("…and so is a net short-term loss with gains in both long-term buckets", () => {
    const r = computeHarvest([st(-10000)], { ...none, stcg111A: -20000, ltcg112A: 50000, ltcg112: 50000 }, "2026-01-15", "2026-03-31");
    expect(r.taxSaved).toBeNull();
  });

  it("a loss row with ONE lawful target is no fork: 112A −50 k row, gold +1 L, LT lot −20 k → ₹2,500", () => {
    const { gains } = realisedCgBucketsOf([ltSale("share", -50000), ltSale("otherUnit", 100000)]);
    expect(computeHarvest([lt(-20000)], gains, "2026-01-15", "2026-03-31").taxSaved).toBe(2500);
  });

  it("realisedCgBucketsOf agrees with the set-off engine's aggregation, bucket by bucket", () => {
    const trades = [ltSale("share", 100000), ltSale("share", -30000), ltSale("otherUnit", -10000), { ...ltSale("share", 5000), buyDate: "2025-12-01" }];
    const y = yearOf(trades);
    const { gains } = realisedCgBucketsOf(trades);
    expect(gains).toEqual({ stcg111A: y.stcg111A, stcgOther: y.stcgOther, ltcg112A: y.ltcg112A, ltcg112: y.ltcg112, ltcg112ALoss: y.ltcg112ALoss, ltcg112Loss: y.ltcg112Loss });
  });

  it("MB-F5: an exited IPO row filed this FY reaches the buckets through ipoCgTrade; one filed last FY does not", () => {
    const ipo = {
      segment: "eq_delivery", assetClass: "share" as const, instrumentType: "equity",
      buyDate: "2025-06-01", sellDate: "2025-06-10", fyDate: "2025-06-10",
      grossPnl: 1000, netPnl: 960, buyValue: 10000, sellValue: 11000, chargesTotal: 40, isOpen: false, sttCtt: 11,
    };
    const old = { ...ipo, buyDate: "2025-01-02", sellDate: "2025-03-10", fyDate: "2025-03-10" };
    const rows = ipoRowsClosedSince([ipo, old], "2025-04-01");
    expect(rows).toEqual([ipo]);
    expect(realisedCgBucketsOf(rows.map((r) => ipoCgTrade(r))).gains.stcg111A).toBe(971);
  });

  it("MB-F5: both pages fold in getTaxBase(person).ipoTaxRows through ipoCgTrade, into the one bucketing", () => {
    for (const f of ["app/(app)/reports/harvest/page.tsx", "app/(app)/reports/advance-tax/page.tsx"]) {
      const code = readFileSync(f, "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
      expect(code, f).toMatch(/const ipoRowsFy = ipoRowsClosedSince\(getTaxBase\(person\)\.ipoTaxRows, fyStart\);/);
      expect(code, f).toMatch(/for \(const r of ipoRowsFy\) cgRows\.push\(ipoCgTrade\(r\)\)/);
      expect(code, f).toMatch(/realisedCgBucketsOf\(cgRows\)/);
      // Never rebuilt from the IPO list itself (a linked exit would count twice).
      expect(code, f).not.toMatch(/getIposComputed/);
    }
  });
});
