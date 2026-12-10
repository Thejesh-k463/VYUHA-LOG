import { describe, expect, it } from "vitest";
import {
  clusteredMeanEvidence,
  clusteredRateEvidence,
  entrySessionOf,
  isEvidence,
  kpiEvidence,
  noEvidenceLine,
  EVIDENCE_MIN_CLUSTERS,
} from "@/lib/analytics/evidence";
import { meanInterval, wilsonInterval } from "@/lib/analytics/inference";
import { computeKpis, type AnalyticsTrade } from "@/lib/analytics/metrics";

/** v4.9.0 W2 FE-07 — evidence chips cluster trades by IST entry session. */

let nextId = 1;
function trade(netPnl: number, day: string | null, extra: Partial<AnalyticsTrade> = {}): AnalyticsTrade {
  return {
    id: nextId++,
    broker: "zerodha", bucket: "swing", segment: "equity_delivery",
    netPnl, grossPnl: netPnl, chargesTotal: 0, rMultiple: null, isOpen: false,
    buyDate: day, sellDate: day, setupTag: null,
    acquisition: null, acquisitionPrice: null, buyValue: 1000,
    ...extra,
  };
}

const day = (i: number) => `2026-0${1 + Math.floor(i / 28)}-${String(1 + (i % 28)).padStart(2, "0")}`;

describe("the 40-over-3 rule (review gate)", () => {
  it("40 trades over 3 days → no chip, too few days", () => {
    const rows = Array.from({ length: 40 }, (_, i) => trade(i % 3 === 0 ? -100 : 150, day(i % 3)));
    const e = kpiEvidence(rows);
    expect(isEvidence(e.winRate)).toBe(false);
    expect(isEvidence(e.expectancy)).toBe(false);
    expect(e.expectancy).toEqual({ none: "too-few-days", n: 40, clusters: 3 });
    expect(noEvidenceLine(e.expectancy as never)).toBe("too few days to read — 40 trades over 3 days; an interval needs 10");
  });

  it("exactly EVIDENCE_MIN_CLUSTERS days → a chip", () => {
    const rows = Array.from({ length: EVIDENCE_MIN_CLUSTERS * 2 }, (_, i) => trade(i % 2 ? 120 : -80, day(i % EVIDENCE_MIN_CLUSTERS)));
    expect(isEvidence(kpiEvidence(rows).expectancy)).toBe(true);
  });
});

describe("dependence widens the interval", () => {
  // 12 days, 5 trades each, every trade of a day shares its sign: strong
  // within-day correlation. An i.i.d. interval counts 60 draws; there are 12.
  const rows: AnalyticsTrade[] = [];
  for (let d = 0; d < 12; d++) for (let k = 0; k < 5; k++) rows.push(trade((d % 3 === 0 ? -1 : 1) * (100 + k * 7 + d), day(d)));

  it("expectancy: clustered interval strictly wider than the i.i.d. t interval", () => {
    const e = kpiEvidence(rows).expectancy;
    if (!isEvidence(e)) throw new Error("expected a chip");
    const iid = meanInterval(rows.map((t) => t.netPnl));
    expect(e.hi - e.lo).toBeGreaterThan((iid.hi - iid.lo) * 1.5);
    expect(e.clusters).toBe(12);
    expect(e.n).toBe(60);
  });

  it("win rate: design-effect Wilson strictly wider than plain Wilson", () => {
    const e = kpiEvidence(rows).winRate;
    if (!isEvidence(e)) throw new Error("expected a chip");
    const k = rows.filter((t) => t.netPnl > 0).length;
    const plain = wilsonInterval(k, rows.length);
    expect(e.hi - e.lo).toBeGreaterThan((plain.hi - plain.lo) * 1.5);
    expect(e.grade).toBeNull();
  });
});

describe("one trade per day reduces to the i.i.d. answer", () => {
  it("CR1 variance on singleton clusters == s²/n, so the mean interval == meanInterval", () => {
    const vals = [120, -40, 300, -150, 75, 10, -90, 220, 60, -30, 45, 5];
    const obs = vals.map((v, i) => ({ value: v, cluster: day(i) }));
    const e = clusteredMeanEvidence(obs);
    if (!isEvidence(e)) throw new Error("expected a chip");
    const iid = meanInterval(vals);
    expect(e.lo).toBeCloseTo(iid.lo, 9);
    expect(e.hi).toBeCloseTo(iid.hi, 9);
  });

  it("rate: deff floored at 1 — never narrower than plain Wilson", () => {
    const obs = Array.from({ length: 12 }, (_, i) => ({ success: i % 2 === 0, cluster: day(i) }));
    const e = clusteredRateEvidence(obs);
    if (!isEvidence(e)) throw new Error("expected a chip");
    const plain = wilsonInterval(6, 12);
    expect(e.lo).toBeLessThanOrEqual(plain.lo);
    expect(e.hi).toBeGreaterThanOrEqual(plain.hi);
    // Singleton clusters: CR1's G/(G-1) is the whole design effect, so n_eff = n − 1.
    const cr1 = wilsonInterval(0.5 * 11, 11);
    expect(e.lo).toBeCloseTo(cr1.lo, 12);
    expect(e.hi).toBeCloseTo(cr1.hi, 12);
  });
});

describe("the chip describes the card's number", () => {
  it("same population as computeKpis: unpriced and open rows excluded, zero-P&L kept", () => {
    const rows = [
      ...Array.from({ length: 14 }, (_, i) => trade(i % 4 === 0 ? -200 : i % 5 === 0 ? 0 : 130, day(i))),
      trade(9999, day(20), { isOpen: true }),
      trade(-5000, day(21), { acquisition: "gift", buyValue: 0, acquisitionPrice: null }),
    ];
    const k = computeKpis(rows);
    const e = kpiEvidence(rows);
    if (!isEvidence(e.expectancy) || !isEvidence(e.winRate)) throw new Error("expected chips");
    expect(e.expectancy.n).toBe(14);
    expect((e.expectancy.lo + e.expectancy.hi) / 2).toBeCloseTo(k.expectancy as number, 2);
    expect(e.winRate.n).toBe(14);
    expect(e.winRate.lo).toBeLessThanOrEqual(k.winRate as number);
    expect(e.winRate.hi).toBeGreaterThanOrEqual(k.winRate as number);
  });

  it("an undated priced row withholds the chip and is counted — never dropped, never its own day", () => {
    const rows = [...Array.from({ length: 12 }, (_, i) => trade(100 - i * 15, day(i))), trade(50, null)];
    const e = kpiEvidence(rows);
    expect(e.expectancy).toEqual({ none: "undated", n: 13, undated: 1 });
    expect(noEvidenceLine(e.winRate as never)).toBe("no interval — 1 trade carries no date");
  });

  it("every chip field survives JSON (finite numbers only)", () => {
    const rows = Array.from({ length: 24 }, (_, i) => trade(i % 3 ? 90 : -60, day(i % 12)));
    const e = kpiEvidence(rows);
    expect(JSON.parse(JSON.stringify(e))).toEqual(e);
  });
});

describe("entrySessionOf", () => {
  it("a short (sold first) clusters on its sale day; a long on its buy day", () => {
    expect(entrySessionOf({ buyDate: "2026-03-10", sellDate: "2026-03-04" })).toBe("2026-03-04");
    expect(entrySessionOf({ buyDate: "2026-03-04", sellDate: "2026-03-10" })).toBe("2026-03-04");
  });
  it("a 4.2.x DD-MM-YYYY date is read as a day; a time suffix is dropped", () => {
    expect(entrySessionOf({ buyDate: "04-03-2026", sellDate: "2026-03-10T15:20:00" })).toBe("2026-03-04");
    expect(entrySessionOf({ buyDate: null, sellDate: null })).toBeNull();
  });
});

// v4.9.0 release-audit fix lane FX-MKT — two survivors of the targeted mutation
// pass (AUDIT/mutation.md E2, E3): both rules were right, nothing pinned them.
describe("mutation survivors E2 / E3", () => {
  it("E2: deff is FLOORED at 1 — 12 days of one win + one loss is no tighter than i.i.d. Wilson", () => {
    // Every day's deviations cancel, so the cluster variance is 0 and variance/iid = 0.
    // Without the floor nEff = n/0 = ∞ and the interval collapses to a point.
    const rows: AnalyticsTrade[] = [];
    for (let d = 0; d < 12; d++) rows.push(trade(100, day(d)), trade(-100, day(d)));
    const e = kpiEvidence(rows).winRate;
    if (!isEvidence(e)) throw new Error("expected a chip");
    const iid = wilsonInterval(12, 24);
    expect(e.lo).toBeCloseTo(iid.lo, 12);
    expect(e.hi).toBeCloseTo(iid.hi, 12);
    expect(e.hi - e.lo).toBeGreaterThan(0.3);
  });

  it("E3: a netPnl of exactly 0 is NOT a win (a scratch trade counts against the rate)", () => {
    const rows = Array.from({ length: 20 }, (_, i) => trade(0, day(i % 10)));
    const e = kpiEvidence(rows).winRate;
    if (!isEvidence(e)) throw new Error("expected a chip");
    expect(e.lo).toBeCloseTo(0, 12); // Wilson at p = 0 (float residue ~1e-17)
    expect(e.hi).toBeLessThan(0.5);
  });
});
