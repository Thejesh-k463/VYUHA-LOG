import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { portfolioHeat, sectorConcentration, type HeatRow } from "@/lib/live/heat";

/**
 * Portfolio heat, exposure and concentration — spec §2.3, 03 §1.9.
 *
 * Integer paise throughout. The null cases are the reason this file exists:
 * with no capital configured, heat is NULL. "0% heat" is a statement about the
 * user's account that Vyuha has no basis to make (invariant 6).
 */

const row = (over: Partial<HeatRow> = {}): HeatRow => ({
  id: 1,
  riskAtStopP: 1_000_000, // ₹10,000.00
  investedP: 25_000_000, // ₹2,50,000.00
  sector: "IT",
  sectorTier: "user",
  ...over,
});

const CAPITAL = 100_000_000; // ₹10,00,000.00

describe("portfolioHeat", () => {
  it("is Σ risk / capital in ppm", () => {
    const h = portfolioHeat([row({ id: 1 }), row({ id: 2 })], CAPITAL);
    expect(h.heatPpm).toBe(20_000); // 2 × ₹10,000 on ₹10,00,000 = 2%
    expect(h.openRiskP).toBe(2_000_000);
  });

  it("floors PER ROW, so a rounding artefact can never push heat over a ceiling", () => {
    // 3 rows of 7 paise on a 3-paise capital base is nonsense money but exact
    // arithmetic: floor per row gives 3 × 2_333_333 and not 7_000_000.
    const rows = [row({ id: 1, riskAtStopP: 7 }), row({ id: 2, riskAtStopP: 7 }), row({ id: 3, riskAtStopP: 7 })];
    expect(portfolioHeat(rows, 3).heatPpm).toBe(3 * 2_333_333);
  });

  it("returns NULL, not 0, when capital is unconfigured", () => {
    const h = portfolioHeat([row()], null);
    expect(h.heatPpm).toBeNull();
    expect(h.heatPpm).not.toBe(0);
    expect(h.exposure.ppm).toBeNull();
    expect(h.exposure.denominator).toBeNull();
    // The facts that do not need capital are still published.
    expect(h.openRiskP).toBe(1_000_000);
    expect(h.exposureP).toBe(25_000_000);
  });

  it("a stop beyond entry is locked-in profit — it never offsets another row's risk", () => {
    // M4. One row risking ₹10,000 and one whose trail has crossed entry by
    // ₹10,000. Summing the second as negative risk prints heat 0% on a book
    // that has ₹10,000 at risk — the desk claiming a flat exposure it does not
    // have. Each row contributes max(riskAtStopP, 0) instead.
    const rows = [row({ id: 1, riskAtStopP: 1_000_000 }), row({ id: 2, riskAtStopP: -1_000_000 })];
    const h = portfolioHeat(rows, CAPITAL);
    expect(h.heatPpm, "a locked-in winner cancelled a real risk").toBe(10_000);
    expect(h.openRiskP, "open risk must be the risk, not the net of risk and profit").toBe(1_000_000);
    // The profit half is stated, not discarded.
    expect(h.lockedInProfitP).toBe(1_000_000);
    // Both rows still have a stop, so neither is excluded.
    expect(h.rowsWithoutStop).toBe(0);
  });

  it("publishes zero locked-in profit when every stop is still behind entry", () => {
    const h = portfolioHeat([row({ id: 1 }), row({ id: 2 })], CAPITAL);
    expect(h.lockedInProfitP).toBe(0);
    expect(h.openRiskP).toBe(2_000_000);
  });

  it("states the overflow ceiling its BigInt arithmetic exists for (~₹9.0 crore)", () => {
    // M7: the header comments said ~₹90 lakh. `riskP × 1e6` leaves IEEE-754
    // integer range at 9.007e15 / 1e6 paise, which is ₹9,00,70,000 — a crore
    // figure, not a lakh one. Pinning the arithmetic keeps the prose honest.
    const overflowPaise = Number.MAX_SAFE_INTEGER / 1_000_000;
    const overflowRupees = overflowPaise / 100;
    expect(overflowRupees).toBeGreaterThan(9_00_00_000);
    expect(overflowRupees).toBeLessThan(9_10_00_000);
  });

  /**
   * T-2 — and the PROSE, which is the half M7 actually corrected.
   *
   * The arithmetic above is a fact about IEEE-754; it holds whatever the
   * comments say, so on its own it could never redden if someone restored
   * "~₹90 lakh". The two headers that carry the claim are read here and
   * asserted to state the crore figure, in both the round form and the exact
   * rupee figure — a comment is documentation, and this is the only thing that
   * makes it falsifiable.
   */
  it("…and BOTH headers that state that ceiling say it in rupees that match", () => {
    const HEADERS = ["lib/live/heat.ts", "lib/live/tracker-row.ts"];
    for (const rel of HEADERS) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      const header = src.slice(0, src.indexOf("*/") + 2);
      expect(header, `${rel} no longer states the overflow ceiling`).toMatch(/₹9\.0 crore/);
      expect(header, `${rel} dropped the exact rupee figure`).toContain("₹9,00,70,000");
      expect(header, `${rel} is back to the ₹90 lakh figure M7 corrected`).not.toMatch(/₹90 lakh/);
    }
  });

  it("treats a capital of 0 as unconfigured rather than as a zero base", () => {
    expect(portfolioHeat([row()], 0).heatPpm).toBeNull();
  });

  it("excludes rows with no stop and PUBLISHES how many, so heat is not read as complete", () => {
    const h = portfolioHeat([row({ id: 1 }), row({ id: 2, riskAtStopP: null })], CAPITAL);
    expect(h.heatPpm).toBe(10_000); // only the row that has a stop
    expect(h.rowsWithoutStop).toBe(1);
    expect(h.rowsCounted).toBe(2);
    // The stop-less row still counts toward exposure — it is deployed money.
    expect(h.exposureP).toBe(50_000_000);
  });

  // v4.9.0 W0 LB-01 (owner A8): an all-unstopped book is unmeasured, never 0.00 %.
  it("an all-unstopped book has NO heat and NO open risk, with or without capital", () => {
    for (const capital of [CAPITAL, null]) {
      const h = portfolioHeat([row({ id: 1, riskAtStopP: null }), row({ id: 2, riskAtStopP: null })], capital, 60_000);
      expect(h.heatPpm).toBeNull();
      expect(h.openRiskP).toBeNull();
      expect(h.basis).toBe("no-stops");
      expect(h.stoppedRows).toBe(0);
      expect(h.rowsCounted).toBe(2);
      expect(h.overCeiling).toBeNull();
    }
  });

  it("some rows unstopped: a LOWER BOUND, which can prove the ceiling crossed but never that it was not", () => {
    const under = portfolioHeat([row({ id: 1 }), row({ id: 2, riskAtStopP: null })], CAPITAL, 60_000);
    expect(under.basis).toBe("lower-bound");
    expect(under.stoppedRows).toBe(1);
    expect(under.heatPpm).toBe(10_000);
    expect(under.overCeiling).toBeNull();
    const over = portfolioHeat([row({ id: 1 }), row({ id: 2, riskAtStopP: null })], CAPITAL, 5_000);
    expect(over.overCeiling).toBe(true);
    const complete = portfolioHeat([row({ id: 1 })], CAPITAL, 60_000);
    expect(complete.basis).toBe("complete");
    expect(complete.overCeiling).toBe(false);
  });

  it("an empty book has 0 heat against known capital, and null against none", () => {
    expect(portfolioHeat([], CAPITAL).heatPpm).toBe(0);
    expect(portfolioHeat([], null).heatPpm).toBeNull();
  });

  it("asserts no ceiling of its own: overCeiling is null until the user sets one", () => {
    expect(portfolioHeat([row()], CAPITAL).ceilingPpm).toBeNull();
    expect(portfolioHeat([row()], CAPITAL).overCeiling).toBeNull();
    expect(portfolioHeat([row()], CAPITAL, 60_000).overCeiling).toBe(false);
    expect(portfolioHeat([row({ riskAtStopP: 7_000_000 })], CAPITAL, 60_000).overCeiling).toBe(true);
  });

  it("overCeiling stays null when capital is unknown, even with a ceiling set", () => {
    expect(portfolioHeat([row()], null, 60_000).overCeiling).toBeNull();
  });

  it("exposure is Σ invested / capital", () => {
    const h = portfolioHeat([row({ id: 1 }), row({ id: 2 })], CAPITAL);
    expect(h.exposure.ppm).toBe(500_000); // 50% deployed
    expect(h.exposure.denominator).toBe(CAPITAL);
  });
});

describe("sectorConcentration", () => {
  it("is Σ exposure by node / Σ exposure, with the constituent count and tier", () => {
    const rows = [
      row({ id: 1, sector: "IT", investedP: 30_000_000 }),
      row({ id: 2, sector: "IT", investedP: 10_000_000 }),
      row({ id: 3, sector: "Banks", sectorTier: "index", investedP: 60_000_000 }),
    ];
    const c = sectorConcentration(rows);
    expect(c.map((n) => n.group)).toEqual(["Banks", "IT"]); // exposure descending
    expect(c[0].share.ppm).toBe(600_000);
    expect(c[0].constituents).toBe(1);
    expect(c[0].tier).toBe("index");
    expect(c[1].share.ppm).toBe(400_000);
    expect(c[1].constituents).toBe(2);
    expect(c[1].share.denominator).toBe(100_000_000);
  });

  it("keeps unclassified rows as their OWN node instead of inflating the others", () => {
    const rows = [row({ id: 1, sector: "IT", investedP: 50_000_000 }), row({ id: 2, sector: null, sectorTier: null, investedP: 50_000_000 })];
    const c = sectorConcentration(rows);
    expect(c).toHaveLength(2);
    expect(c.find((n) => n.group === null)?.share.ppm).toBe(500_000);
    expect(c.find((n) => n.group === "IT")?.share.ppm).toBe(500_000);
  });

  it("an empty book yields no rows at all — never an even split", () => {
    expect(sectorConcentration([])).toEqual([]);
  });

  it("a book with zero exposure publishes null shares, not 0 and not 100%", () => {
    const c = sectorConcentration([row({ investedP: 0 })]);
    expect(c[0].share.ppm).toBeNull();
    expect(c[0].share.denominator).toBeNull();
  });
});

/**
 * v4.1 — the figure the strip now PRINTS.
 *
 * `lockedInProfitP` has been computed since v4.0 and rendered nowhere, so its
 * value had never been read by a human. `tracker-client.tsx` prints it beside
 * the heat percentage, which makes the exact rupee figure a user-visible
 * number for the first time — this fixture is the one the copy test's
 * "Locked in at stop ₹X" line is describing.
 *
 * `riskAtStopP` is ALREADY side-mirrored by `computeTrackerRow` (a short's stop
 * below entry produces the same negative number a long's stop above entry
 * does), so a fixture states the sign and not the side: negative IS "the stop
 * sits beyond entry".
 */
describe("the locked-in figure the heat strip prints", () => {
  it("sums only the rows whose stop is beyond entry, and leaves heat alone", () => {
    // One long ₹12,000 above its stop (real risk) and one long whose trail has
    // crossed entry by ₹4,500 (locked in). ₹10,00,000 capital.
    const rows = [
      row({ id: 1, riskAtStopP: 1_200_000 }),
      row({ id: 2, riskAtStopP: -450_000 }),
    ];
    const h = portfolioHeat(rows, CAPITAL);
    expect(h.lockedInProfitP, "the printed figure").toBe(450_000);
    expect(h.openRiskP, "the locked-in row must not shrink open risk").toBe(1_200_000);
    expect(h.heatPpm, "1.2% — 12,000 / 10,00,000, the winner netted nothing off it").toBe(12_000);
    // The two are opposite sides of the strip and are never one number.
    expect(h.openRiskP! - h.lockedInProfitP).not.toBe(h.openRiskP);
  });

  it("adds up across several locked-in rows and ignores rows with no stop", () => {
    const rows = [
      row({ id: 1, riskAtStopP: -100_000 }),
      row({ id: 2, riskAtStopP: -250_000 }),
      row({ id: 3, riskAtStopP: 800_000 }),
      row({ id: 4, riskAtStopP: null }),
    ];
    const h = portfolioHeat(rows, CAPITAL);
    expect(h.lockedInProfitP).toBe(350_000);
    expect(h.openRiskP).toBe(800_000);
    expect(h.rowsWithoutStop, "a row with no stop contributes to neither side").toBe(1);
  });

  it("is 0 — a true sum — when no stop has crossed entry, and capital is irrelevant to it", () => {
    // Unlike heat, this has no denominator, so 0 is a fact and not a
    // fabricated one (invariant 6 is about denominators, not about sums).
    const rows = [row({ id: 1 }), row({ id: 2 })];
    expect(portfolioHeat(rows, CAPITAL).lockedInProfitP).toBe(0);
    expect(portfolioHeat(rows, null).lockedInProfitP).toBe(0);
    expect(portfolioHeat([row({ id: 1, riskAtStopP: -700_000 })], null).lockedInProfitP).toBe(700_000);
  });
});
