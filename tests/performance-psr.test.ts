import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as S from "@/lib/analytics/edge-clinic-stats";
import {
  computePerformance,
  dailyExcessReturns,
  dailySharpeEvidence,
  psrLine,
  PSR_MIN_DAYS,
} from "@/lib/analytics/performance";

/** v4.9.0 W2 FE-10 — PSR + MinTRL on /performance, reused from the Clinic on the DAILY excess series. */

const daily = Array.from({ length: 60 }, (_, i) => ({
  date: `2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`,
  net: [1200, -800, 450, -300, 900, -1500, 700, 300, -200, 1100][i % 10] + i * 3,
}));

describe("dailySharpeEvidence", () => {
  const p = computePerformance(daily, 500000, 0.07, 245);
  const excess = dailyExcessReturns(p.series, 0.07, 245);

  it("is the series computePerformance's Sharpe divides (same mean excess)", () => {
    const mean = excess.reduce((a, b) => a + b, 0) / excess.length;
    const sd = Math.sqrt(excess.reduce((a, b) => a + (b - mean) ** 2, 0) / (excess.length - 1));
    // computePerformance: sharpe = meanExcess·√basis / sd(rets); sd(rets) == sd(excess).
    expect(p.sharpe).toBeCloseTo((mean / sd) * Math.sqrt(245), 2); // the stat is stored to 2 dp
  });

  it("PSR and MinTRL are BIT-EQUAL to the Clinic's S.psr / S.minTrl on that series", () => {
    const e = dailySharpeEvidence(excess)!;
    const mo = S.populationMoments(excess)!;
    const sr = mo.mean / mo.sd;
    expect(e.srDaily).toBe(sr);
    expect(e.psr).toBe(S.psr(sr, 0, mo.n, mo.g3, mo.g4));
    const mt = S.minTrl(sr, 0, mo.g3, mo.g4);
    expect(e.minTrlSessions).toBe(mt == null ? null : Math.ceil(mt));
    expect(e.n).toBe(60);
  });

  it("the annualised Sharpe would print ~1.00 — the daily one does not (the review's break)", () => {
    const mo = S.populationMoments(excess)!;
    const wrong = S.psr(p.sharpe as number, 0, mo.n, mo.g3, mo.g4);
    const right = dailySharpeEvidence(excess)!.psr as number;
    expect(wrong).toBeGreaterThan(0.999);
    expect(right).toBeLessThan(0.99);
  });

  it(`under ${PSR_MIN_DAYS} daily returns: no PSR, and the line says why`, () => {
    expect(dailySharpeEvidence(excess.slice(0, PSR_MIN_DAYS - 1))).toBeNull();
    expect(psrLine(null, 29)).toBe("PSR needs 30 daily returns; this window has 29");
  });

  it("copy names the daily Sharpe and N", () => {
    const line = psrLine(dailySharpeEvidence(excess), 60);
    expect(line).toMatch(/^\d+% chance the true daily Sharpe is above 0, on 60 daily returns · /);
    expect(psrLine({ n: 40, srDaily: 0.01, psr: 0.53, minTrlSessions: 27000 }, 40)).toBe(
      "53% chance the true daily Sharpe is above 0, on 40 daily returns · MinTRL over 1000 sessions",
    );
  });
});

describe("one psr in the tree", () => {
  it("no second PSR / MinTRL implementation outside edge-clinic-stats.ts", () => {
    const root = path.resolve(__dirname, "..");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ent.name === "node_modules" || ent.name.startsWith(".")) continue;
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(ent.name)) {
          const src = fs.readFileSync(p, "utf8");
          if (/function\s+(psr|minTrl|probabilisticSharpe)\s*\(/i.test(src)) hits.push(path.relative(root, p).replace(/\\/g, "/"));
        }
      }
    };
    for (const d of ["lib", "app", "components"]) walk(path.join(root, d));
    expect(hits).toEqual(["lib/analytics/edge-clinic-stats.ts"]);
  });
});
