/**
 * Staged (scaled) position risk, read tranche by tranche. PURE (invariant 2).
 *
 * v4.9.0 fix lane FX-MKT (release audit K1 / K2, design review D7). ONE rule for
 * every consumer — the /risk cockpit (`computeExposure`), the /risk gap view, the
 * Live Desk tracker row and the desk's heat inputs:
 *
 *   - a STOPPED tranche is measured against its OWN stop;
 *   - an UNSTOPPED tranche is NOT MEASURED. Its quantity makes the position's figure
 *     a LOWER BOUND; it is never priced as `mark × qty` (K1: that put the whole
 *     market value of the unstopped add into "open risk at stop", a 12,500 figure
 *     for a ladder whose measurable risk was 1,500) and never folded into one
 *     position-level stop × the whole quantity (K2: the desk's old riskAtStop);
 *   - no stopped tranche at all = UNMEASURED (null), exactly as an unstaged row with
 *     no stop (W0 LB-01 / B4b).
 *
 * UNITS are the caller's: prices, stops and the mark in ONE unit (rupees on /risk,
 * paise on the desk). Nothing here rounds — a paise caller rounds the product once
 * (invariant 1). Tranche prices are the actual fills (invariant 4: they do not sum
 * to the weighted-average cost basis, and are not meant to).
 */

export interface RiskTranche {
  /** The tranche's OPEN quantity. */
  qty: number;
  /** The tranche's own fill price (a REAL level). */
  price: number;
  /** The tranche's stop in force, or null when it has none. */
  stop: number | null;
}

export type StagedRiskBasis = "complete" | "lower-bound" | "unmeasured";

export interface StagedRisk {
  /** The tranches that carry a stop, in input order. */
  stopped: RiskTranche[];
  /** Σ open qty of the tranches with no stop — not measured. */
  unstoppedQty: number;
  /** Σ qty × price over the unstopped tranches (their cost at their own fills). */
  unstoppedCost: number;
  /**
   * Per STOPPED tranche, the SIGNED loss against its own fill if its stop fills:
   * `sign × qty × (price − stop)`. Negative = that tranche's stop already sits beyond
   * its fill (locked-in profit). Callers that sum risk clamp EACH part at 0.
   */
  atStopParts: number[];
  /**
   * Σ max(0, sign × qty × (mark − stop)) over the stopped tranches — the give-back
   * from the mark. null when the mark is unknown or no tranche is stopped.
   */
  openRiskFromMark: number | null;
  /** complete = every tranche stopped; lower-bound = some; unmeasured = none (or empty). */
  basis: StagedRiskBasis;
}

export function stagedRiskOf(
  tranches: readonly RiskTranche[],
  markP: number | null,
  side: "long" | "short",
): StagedRisk {
  const sign = side === "long" ? 1 : -1;
  const stopped: RiskTranche[] = [];
  let unstoppedQty = 0;
  let unstoppedCost = 0;
  for (const t of tranches) {
    if (t.stop == null) {
      unstoppedQty += t.qty;
      unstoppedCost += t.qty * t.price;
    } else stopped.push(t);
  }
  const atStopParts = stopped.map((t) => sign * t.qty * (t.price - (t.stop as number)));
  const openRiskFromMark =
    markP === null || stopped.length === 0
      ? null
      : stopped.reduce((s, t) => s + Math.max(0, sign * t.qty * (markP - (t.stop as number))), 0);
  const basis: StagedRiskBasis = stopped.length === 0 ? "unmeasured" : unstoppedQty > 0 ? "lower-bound" : "complete";
  return { stopped, unstoppedQty, unstoppedCost, atStopParts, openRiskFromMark, basis };
}

/** One gap-heat row's sizing (`lib/live/heat.ts` GapHeatRow without id/side/mark/gaps), in PAISE. */
export interface StagedGapPart {
  qty: number;
  /** `Math.round(qty × fill × 100)` — rounded ONCE (invariant 1). */
  investedP: number;
  stopP: number | null;
}

/**
 * The gap-heat rows of a staged position (rupee tranches in, paise rows out): one
 * row per STOPPED tranche at its own fill and stop, plus ONE stopless row for the
 * unstopped remainder (so `stoplessRows` counts positions). Shared by /risk and the
 * Live Desk so their "at stops" figures cannot drift.
 */
export function stagedGapParts(tranches: readonly RiskTranche[]): StagedGapPart[] {
  const out: StagedGapPart[] = [];
  let restQty = 0;
  let restP = 0;
  for (const t of tranches) {
    const investedP = Math.round(t.qty * t.price * 100);
    if (t.stop == null) {
      restQty += t.qty;
      restP += investedP;
    } else out.push({ qty: t.qty, investedP, stopP: Math.round(t.stop * 100) });
  }
  if (restQty > 0) out.push({ qty: restQty, investedP: restP, stopP: null });
  return out;
}
