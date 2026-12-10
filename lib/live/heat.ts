/**
 * Live Desk — portfolio heat, exposure and concentration. PURE (invariant 2).
 * Spec §2.3, 03 §1.9, §10.3.
 *
 * THE ONE RULE THIS FILE EXISTS TO ENFORCE (invariant 6): a portfolio-level
 * percentage has a denominator the user supplies, and when they have not
 * supplied it the answer is `null`. Not 0, not "0%", not a house default.
 * "0% of capital at risk" and "capital not configured" are opposite statements
 * and the desk must never print the first when it means the second — this is
 * the same rule `components/targets/target-equity-client.tsx:29-37` already
 * follows for the concentration meter.
 *
 * ROUNDING: heat FLOORS (spec §2.3 writes it as `Σ floor(openRiskP_i × 1e6 /
 * capitalP)`), and it floors PER ROW before summing, not once at the end. That
 * is deliberate and it is not the same number: flooring per row can only
 * understate heat, so the ceiling tick is never crossed by a rounding artefact.
 * All arithmetic is BigInt inside `ppmFloor` — `riskP × 1e6` leaves IEEE-754
 * integer range at a ~₹9.0 crore risk figure (9.007e15 / 1e6 = 9.007e9 paise =
 * ₹9,00,70,000).
 *
 * A STOP BEYOND ENTRY IS NOT NEGATIVE RISK. Once a trail has crossed entry the
 * row's `riskAtStopP` goes negative — that is LOCKED-IN PROFIT, and summing it
 * into heat would let one winner cancel another position's real risk and print
 * a portfolio as cooler than it is. Each row contributes `max(riskAtStopP, 0)`;
 * the profit half is published separately as `lockedInProfitP` so it is stated
 * rather than discarded. `position-chart-panel.tsx` already clamps the same way.
 *
 * VYUHA ASSERTS NO CEILING. `heat_ceiling_ppm` ships NULL and stays NULL until
 * the user sets it; the familiar "6% portfolio heat" figure is trading lore,
 * not regulation. With no ceiling, `overCeiling` is null and the strip draws no
 * tick — an absent opinion, rendered as an absent mark.
 */

import { stagedGapParts, type RiskTranche } from "@/lib/risk/staged-risk";
import { ppmFloor } from "./tracker-row";
import type { Paise, Ppm, Ratio } from "./types";

/** The minimum a row must expose to take part in heat and concentration. */
export interface HeatRow {
  id: number;
  /** `qty × (avgEntry − stop)`. null when the row has no stop recorded. */
  riskAtStopP: Paise | null;
  /** `qty × avgEntry` — what is deployed, regardless of any stop. */
  investedP: Paise;
  sector: string | null;
  sectorTier: string | null;
  /**
   * A STAGED row's per-stopped-tranche signed risks (fix lane FX-MKT, D7). When
   * present, heat clamps EACH part at 0 (a tranche trailed past its own fill is
   * locked-in profit, not a credit against its sibling's risk) instead of the
   * netted `riskAtStopP`; the row still counts once.
   */
  riskPartsP?: readonly Paise[] | null;
  /** True when a staged row has an unstopped tranche: its risk is a lower bound. */
  riskLowerBound?: boolean;
}

export interface HeatView {
  /** Σ floor(max(riskP_i, 0) / capitalP). null when capital is unconfigured. */
  heatPpm: Ppm | null;
  /**
   * Σ max(riskAtStopP, 0) over the rows that HAVE a stop. null when the book has
   * rows and NONE carries a stop (v4.9.0 W0 LB-01): ₹0 there would read "nothing
   * at risk" about a book whose risk is simply unmeasured.
   */
  openRiskP: Paise | null;
  /**
   * Σ max(−riskAtStopP, 0): the rows whose stop already sits beyond entry.
   *
   * Published rather than netted off. It is money the book gives back if every
   * stop fills, not a reduction in what the other rows can lose, and the two
   * belong on opposite sides of the strip.
   */
  lockedInProfitP: Paise;
  /** Σ investedP over every row. */
  exposureP: Paise;
  /** exposureP / capitalP. null when capital is unconfigured. */
  exposure: Ratio;
  capitalP: Paise | null;
  /** The user's ceiling, or null when they have not set one. */
  ceilingPpm: Ppm | null;
  /** null when either heat or the ceiling is unknown — never a default `false`. */
  overCeiling: boolean | null;
  rowsCounted: number;
  /**
   * Rows with no stop recorded. They are EXCLUDED from heat and the count is
   * published: heat computed over a book where half the rows have no stop is
   * not "low heat", it is an incomplete measurement, and the strip says so.
   */
  rowsWithoutStop: number;
  /** Rows WITH a stop — `rowsCounted − rowsWithoutStop`; the "0 of N have a stop" numerator. */
  stoppedRows: number;
  /**
   * Stopped STAGED rows with an unstopped tranche (fix lane FX-MKT, D7): counted,
   * but only their stopped tranches are measured — they too make heat a lower bound.
   */
  partialRows: number;
  /**
   * v4.9.0 W0 LB-01 (owner A8): what kind of measurement heat is.
   * `complete` — every row has a stop (an empty book included: 0 is TRUE of it);
   * `lower-bound` — some rows have none, so heat is at least this much;
   * `no-stops` — rows exist and none has a stop: heat and open risk are null.
   */
  basis: HeatBasis;
}

export type HeatBasis = "complete" | "lower-bound" | "no-stops";

/**
 * Portfolio heat: the fraction of capital at risk if every open stop fills.
 *
 * @param rows      open positions, already reduced to `HeatRow`
 * @param capitalP  bucket/account capital in paise; null ⇒ heat is null
 * @param ceilingPpm the USER's ceiling, or null (the shipped state)
 */
export function portfolioHeat(rows: readonly HeatRow[], capitalP: Paise | null, ceilingPpm: Ppm | null = null): HeatView {
  const capital = capitalP !== null && capitalP > 0 ? capitalP : null;

  let openRiskP = 0;
  let lockedInProfitP = 0;
  let exposureP = 0;
  let rowsWithoutStop = 0;
  let partialRows = 0;
  let heatPpm: Ppm | null = capital === null ? null : 0;

  for (const r of rows) {
    exposureP += r.investedP;
    if (r.riskAtStopP === null) {
      rowsWithoutStop += 1;
      continue;
    }
    if (r.riskLowerBound) partialRows += 1;
    // A stop beyond entry is locked-in profit, NOT negative risk. See the
    // header: netting it into the sum lets one winner cancel another row's
    // real exposure and prints a book as cooler than it is. A staged row
    // applies the same rule per tranche (`riskPartsP`).
    const parts = r.riskPartsP && r.riskPartsP.length > 0 ? r.riskPartsP : [r.riskAtStopP];
    let riskP = 0;
    for (const part of parts) {
      riskP += Math.max(part, 0);
      lockedInProfitP += Math.max(-part, 0);
    }
    openRiskP += riskP;
    if (capital !== null && heatPpm !== null) {
      // Floor PER ROW, per spec §2.3, then sum. See the header note.
      heatPpm += ppmFloor(riskP, capital) ?? 0;
    }
  }

  const exposure: Ratio = { ppm: ppmFloor(exposureP, capital), denominator: capital };
  const stoppedRows = rows.length - rowsWithoutStop;
  const basis: HeatBasis =
    rows.length > 0 && stoppedRows === 0 ? "no-stops" : rowsWithoutStop > 0 || partialRows > 0 ? "lower-bound" : "complete";
  // No stop anywhere: nothing was measured, so neither figure is 0 (invariant 6).
  const heat = basis === "no-stops" ? null : heatPpm;
  // A lower bound can prove the ceiling crossed, never that it was not.
  const overCeiling =
    heat === null || ceilingPpm === null ? null : heat > ceilingPpm ? true : basis === "lower-bound" ? null : false;

  return {
    heatPpm: heat,
    openRiskP: basis === "no-stops" ? null : openRiskP,
    lockedInProfitP,
    exposureP,
    exposure,
    capitalP: capital,
    ceilingPpm,
    overCeiling,
    rowsCounted: rows.length,
    rowsWithoutStop,
    stoppedRows,
    partialRows,
    basis,
  };
}

/** One concentration node, published with the constituent count and the tier. */
export interface ConcentrationRow {
  /** The sector/industry name, or null for the unclassified bucket. */
  group: string | null;
  /** `user | <taxonomy confidence> | index` — shown as a badge, never hidden. */
  tier: string | null;
  exposureP: Paise;
  /** exposureP / Σ exposureP. null when the book has no exposure at all. */
  share: Ratio;
  constituents: number;
}

/**
 * Sector/industry concentration: `Σ exposureP by node / Σ exposureP`.
 *
 * The denominator is the BOOK's own exposure, not capital — concentration
 * answers "how lopsided is what I hold", which is a question about the holdings.
 * An empty book, or a book whose rows all carry zero invested value, has no
 * denominator, so every share is null and the panel says the book is empty
 * rather than drawing an even split (invariant 6).
 *
 * Unclassified rows are their OWN node with `group: null`, never spread across
 * the classified ones and never silently dropped: dropping them would inflate
 * every other share, which is exactly the number a concentration meter exists
 * to be honest about.
 *
 * Rows are returned sorted by exposure descending, then group name, so the
 * order is stable for a virtualised list.
 */
export function sectorConcentration(rows: readonly HeatRow[]): ConcentrationRow[] {
  const totalP = rows.reduce((s, r) => s + r.investedP, 0);
  const byGroup = new Map<string, { group: string | null; tier: string | null; exposureP: Paise; constituents: number }>();

  for (const r of rows) {
    const key = r.sector ?? "\0unclassified";
    const node = byGroup.get(key) ?? { group: r.sector, tier: r.sectorTier, exposureP: 0, constituents: 0 };
    node.exposureP += r.investedP;
    node.constituents += 1;
    // Keep the FIRST tier seen for a node; a mixed-tier node keeps the tier of
    // its first row rather than inventing a blended confidence that has no
    // meaning in `lib/analytics/instruments.ts`.
    if (node.tier === null) node.tier = r.sectorTier;
    byGroup.set(key, node);
  }

  const denominator = totalP > 0 ? totalP : null;
  return [...byGroup.values()]
    .map((n) => ({
      group: n.group,
      tier: n.tier,
      exposureP: n.exposureP,
      share: { ppm: ppmFloor(n.exposureP, denominator), denominator } as Ratio,
      constituents: n.constituents,
    }))
    .sort((a, b) => b.exposureP - a.exposureP || (a.group ?? "").localeCompare(b.group ?? ""));
}

// ---------------------------------------------------------------------------
// v4.9.0 W2 FE-05 — THE HEAT TRIPLE, one pure function for the desk AND /risk.
//
//   A  "at stops"       Σ max(qty × (entry − stop), 0) over the STOPPED rows —
//                        exactly `portfolioHeat().openRiskP` (W0 LB-01 basis);
//   B  "if they gap"    Σ max(qty × (entry − fill), 0) over the same rows, where
//                        fill = min(stop, mark × (1 − g95)) for a long (mirror
//                        for a short): the stop fills no better than the row's
//                        OWN 95th-percentile adverse overnight gap from the mark.
//                        fill is never better than the stop, so B ≥ A row by row;
//   C  "stopless"       Σ qty × mark over the rows with NO stop, with its count —
//                        NEVER summed into A or B (a stopless row has no loss
//                        limit to measure, only an exposure).
//
// g95 is measured on the row's OWN series (open vs the previous close): an
// equity's price_history bars, a derivative's own contract's opn_pric /
// prvs_clsg_pric (fo_contract_marks). Fewer than GAP_MIN_SESSIONS gaps →
// "not measured": the row is counted, contributes its at-stop loss to B, and B
// becomes a LOWER BOUND (`gapBasis`). A row with no mark is the same. Nothing
// here is printed on the free wire: the loaders return null there.
// ---------------------------------------------------------------------------

/** Gaps a row needs before its own 95th percentile is read (review FE-05). */
export const GAP_MIN_SESSIONS = 20;

/** One session's open against the previous session's close, both REAL levels. */
export interface GapBar {
  open: number;
  prevClose: number;
}

/**
 * The adverse overnight gaps of one series as positive fractions: a long is hurt
 * by an open BELOW the previous close, a short by one ABOVE it; a favourable
 * gap is 0 (it still counts as a session). Bars without a usable pair are skipped.
 */
export function adverseGaps(bars: readonly GapBar[], side: "long" | "short"): number[] {
  const out: number[] = [];
  for (const b of bars) {
    if (!(b.prevClose > 0) || !(b.open > 0)) continue;
    const move = (b.open - b.prevClose) / b.prevClose;
    out.push(Math.max(side === "long" ? -move : move, 0));
  }
  return out;
}

/** Nearest-rank 95th percentile, or null under GAP_MIN_SESSIONS gaps. */
export function gap95(gaps: readonly number[]): number | null {
  if (gaps.length < GAP_MIN_SESSIONS) return null;
  const s = [...gaps].sort((a, b) => a - b);
  return s[Math.ceil(0.95 * s.length) - 1];
}

export interface GapHeatRow {
  id: number;
  side: "long" | "short";
  qty: number;
  /** `qty × avgEntry` in paise — the SAME entry value the tracker row's riskAtStopP is measured from. */
  investedP: Paise;
  /** Per-unit levels in PAISE. */
  stopP: Paise | null;
  markP: Paise | null;
  /** The row's own adverse gaps (`adverseGaps`), oldest first. */
  gaps: readonly number[];
}

export interface GapHeatView {
  /** A — null when no row has a stop (LB-01: unmeasured is not ₹0). */
  atStopsP: Paise | null;
  /** B — null exactly when A is. */
  ifGapP: Paise | null;
  /** "complete" when every stopped row had its own g95; else B is a lower bound. */
  gapBasis: "complete" | "lower-bound";
  /** Stopped rows whose gap was not measured (< GAP_MIN_SESSIONS gaps, or no mark). */
  notMeasuredRows: number;
  /** C — Σ qty × mark (entry when unmarked) over the rows with no stop. Never summed. */
  stoplessP: Paise;
  stoplessRows: number;
}

/** One /risk position (rupees, `ExposureInput`'s shape) as `gapHeatRowsOf` reads it. */
export interface GapSourcePosition {
  id: number;
  side?: "long" | "short";
  qty: number;
  entry: number;
  mtm: number;
  /** MA-F3: false when `mtm` is the entry fallback — the gap view then has NO mark. */
  marked?: boolean;
  originalSl: number | null;
  trailingSl: number | null;
  tranches?: readonly RiskTranche[] | null;
}

/**
 * /risk's gap-heat rows (v4.9.0 fix lane FX-MKT, D7 + MA-F3). An unstaged row keeps
 * trailing ?? original at the weighted entry; a STAGED row is read by its tranches
 * (`stagedGapParts`, the Live Desk's own rows): one row per stopped tranche at its
 * OWN fill plus one stopless row. An unmarked position hands gapHeat `markP: null`,
 * exactly as the desk's mark chain does — not its entry dressed up as a mark.
 */
export function gapHeatRowsOf(
  positions: readonly GapSourcePosition[],
  barsOf: (id: number) => readonly GapBar[],
): GapHeatRow[] {
  return positions.flatMap((i) => {
    const side = i.side ?? "long";
    const gaps = adverseGaps(barsOf(i.id), side);
    const markP = i.marked === false ? null : Math.round(i.mtm * 100);
    const tr = i.tranches && i.tranches.length > 0 ? i.tranches : null;
    if (!tr) {
      const stop = i.trailingSl ?? i.originalSl ?? null;
      return [{ id: i.id, side, qty: i.qty, investedP: Math.round(i.qty * i.entry * 100), stopP: stop === null ? null : Math.round(stop * 100), markP, gaps }];
    }
    return stagedGapParts(tr).map((part) => ({ id: i.id, side, ...part, markP, gaps }));
  });
}

export function gapHeat(rows: readonly GapHeatRow[]): GapHeatView {
  let a = 0;
  let b = 0;
  let stopped = 0;
  let notMeasured = 0;
  let stoplessP = 0;
  let stoplessRows = 0;
  for (const r of rows) {
    if (r.stopP === null) {
      stoplessRows += 1;
      stoplessP += r.markP === null ? r.investedP : Math.round(r.qty * r.markP);
      continue;
    }
    stopped += 1;
    const sign = r.side === "long" ? 1 : -1;
    // tracker-row.ts's own formula: long investedP − qty × stop, short mirrored.
    const lossAt = (level: number) => sign * (r.investedP - r.qty * level);
    const atStop = Math.max(lossAt(r.stopP), 0);
    a += atStop;
    const g = r.markP === null ? null : gap95(r.gaps);
    if (g === null) {
      notMeasured += 1;
      b += atStop;
      continue;
    }
    const gapped = r.side === "long" ? r.markP! * (1 - g) : r.markP! * (1 + g);
    const fill = r.side === "long" ? Math.min(r.stopP, gapped) : Math.max(r.stopP, gapped);
    b += Math.max(Math.round(lossAt(fill)), atStop);
  }
  return {
    atStopsP: stopped === 0 ? null : a,
    ifGapP: stopped === 0 ? null : b,
    gapBasis: notMeasured > 0 ? "lower-bound" : "complete",
    notMeasuredRows: notMeasured,
    stoplessP,
    stoplessRows,
  };
}
