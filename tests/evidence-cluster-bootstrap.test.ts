// v4.9.0 W3 FE-13 — the day-clustered bootstrap in lib/analytics/evidence.ts (its one home).
import { describe, expect, it } from "vitest";
import { clusterBootstrap, clusterBootstrapPairGaps } from "@/lib/analytics/evidence";

const mean = (xs: readonly { value: number }[]) => (xs.length ? xs.reduce((s, x) => s + x.value, 0) / xs.length : Number.NaN);
const iidVarOfMean = (xs: readonly { value: number }[]) => {
  const m = mean(xs);
  return xs.reduce((s, x) => s + (x.value - m) ** 2, 0) / (xs.length - 1) / xs.length;
};

describe("clusterBootstrap", () => {
  it("forty trades over a few sessions that move together are close to a few observations, not forty", () => {
    // 12 sessions × 10 trades; every trade in a session shares its session's outcome.
    const dayMeans = [3, -2, 4, 1, -3, 5, 2, -1, 0, 6, -4, 2];
    const obs = dayMeans.flatMap((m, d) => Array.from({ length: 10 }, (_, i) => ({ value: m + (i - 4.5) * 0.01, cluster: `d${d}` })));
    const r = clusterBootstrap(obs, mean, { iidVariance: iidVarOfMean(obs) });
    expect(r.n).toBe(120);
    expect(r.clusters).toBe(12);
    // The iid SE would be ~ sd/√120; the clustered one ~ sd(day means)/√12 — about √10 wider.
    expect(r.se / Math.sqrt(iidVarOfMean(obs))).toBeGreaterThan(2.5);
    expect(r.nEff!).toBeLessThan(20);
    expect(r.nEff!).toBeGreaterThan(6);
    // The iid t-interval would call this mean (1.08) clearly above 0; the clustered one does not.
    expect(r.lo).toBeLessThan(0);
    expect(r.p).toBeGreaterThan(0.05);
  });

  it("one trade per session: the clustered SE matches the iid SE (no penalty without dependence)", () => {
    const obs = Array.from({ length: 200 }, (_, i) => ({ value: Math.sin(i * 12.9898) * 3 + 0.5, cluster: `d${i}` }));
    const r = clusterBootstrap(obs, mean, { iidVariance: iidVarOfMean(obs) });
    const ratio = r.se / Math.sqrt(iidVarOfMean(obs));
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
    expect(r.nEff!).toBeLessThanOrEqual(200);
  });

  it("CI and p come from one procedure: the interval excludes 0 exactly when p < 0.05", () => {
    for (let shift = -1.5; shift <= 1.5; shift += 0.1) {
      const obs = Array.from({ length: 60 }, (_, i) => ({ value: Math.sin(i * 7.31) * 2 + shift, cluster: `d${i % 20}` }));
      const r = clusterBootstrap(obs, mean);
      const excludes = r.lo > 0 || r.hi < 0;
      expect(excludes, `shift ${shift.toFixed(1)} p ${r.p}`).toBe(r.p < 0.05);
    }
  });

  it("has no p floor: a very strong clustered effect reaches a p far below 1/2001", () => {
    const obs = Array.from({ length: 300 }, (_, i) => ({ value: 5 + Math.sin(i) * 0.5, cluster: `d${i % 60}` }));
    expect(clusterBootstrap(obs, mean).p).toBeLessThan(1e-6);
  });

  it("is deterministic for a seed, and refuses under two sessions", () => {
    const obs = Array.from({ length: 30 }, (_, i) => ({ value: (i % 7) - 3, cluster: `d${i % 6}` }));
    expect(clusterBootstrap(obs, mean)).toEqual(clusterBootstrap(obs, mean));
    const one = clusterBootstrap(obs.map((o) => ({ ...o, cluster: "d" })), mean);
    expect(Number.isNaN(one.lo)).toBe(true);
    expect(Number.isNaN(one.p)).toBe(true);
    expect(one.clusters).toBe(1);
  });

  it("a constant value over many sessions is a point interval with no p — not 'one day', not certainty", () => {
    const obs = Array.from({ length: 30 }, (_, i) => ({ value: 1000, cluster: `d${i}` }));
    const r = clusterBootstrap(obs, mean);
    expect([r.lo, r.hi]).toEqual([1000, 1000]);
    expect(Number.isNaN(r.p)).toBe(true);
    expect(r.clusters).toBe(30);
  });

  it("clusterBootstrapPairGaps (one shared draw for every pair) agrees with a per-pair clusterBootstrap", () => {
    const k = 3;
    const obs = Array.from({ length: 180 }, (_, i) => ({ value: Math.sin(i * 1.9) * 500 + (i % 3) * 200, cluster: `d${i % 40}`, arm: i % 3 }));
    const perDay = new Map<string, { sums: number[]; counts: number[] }>();
    for (const o of obs) {
      const d = perDay.get(o.cluster) ?? { sums: [0, 0, 0], counts: [0, 0, 0] };
      d.sums[o.arm] += o.value; d.counts[o.arm]++;
      perDay.set(o.cluster, d);
    }
    const gaps = clusterBootstrapPairGaps([...perDay.keys()].sort().map((d) => perDay.get(d)!), k);
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) {
      const one = clusterBootstrap(obs.filter((o) => o.arm === i || o.arm === j), (s) => {
        const a = s.filter((o) => o.arm === i), b = s.filter((o) => o.arm === j);
        return a.length && b.length ? mean(b) - mean(a) : Number.NaN;
      });
      const g = gaps[i][j]!;
      expect(g.point).toBeCloseTo(one.point, 9);
      expect(g.se / one.se).toBeGreaterThan(0.85);
      expect(g.se / one.se).toBeLessThan(1.15);
      expect(g.lo > 0 || g.hi < 0).toBe(g.p < 0.05);
    }
  });

  it("skips a resample whose statistic is undefined (an arm drawn empty)", () => {
    const obs = Array.from({ length: 40 }, (_, i) => ({ value: i % 2 ? 1 : -1, cluster: `d${i % 10}`, arm: i % 10 === 0 ? 1 : 0 }));
    const gap = (s: readonly typeof obs[number][]) => {
      const a = s.filter((o) => o.arm === 0), b = s.filter((o) => o.arm === 1);
      return a.length && b.length ? mean(b) - mean(a) : Number.NaN;
    };
    const r = clusterBootstrap(obs, gap);
    expect(Number.isFinite(r.se)).toBe(true);
  });
});
