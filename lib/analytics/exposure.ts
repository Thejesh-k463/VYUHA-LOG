// Pure portfolio-exposure analytics for the Open Positions / Portfolio Risk
// dashboard. All %s are against the chosen capital scope. Defaults to long; pass
// side: "short" for a sell-to-open position (e.g. a written CE/PE) — profit runs
// the opposite way (price falling is favorable), which flips the P&L/risk signs.

import { stagedRiskOf } from "@/lib/risk/staged-risk";

export interface ExposureInput {
  id: number;
  symbol: string;
  tradingsymbol: string;
  broker: string;
  bucket: string;
  segment: string;
  exchange: string;
  optionType: string | null;
  strike: number | null;
  expiry: string | null;
  qty: number;
  entry: number; // for a short, the premium/price the position was OPENED at (sell)
  mtm: number;
  originalSl: number | null;
  trailingSl: number | null;
  target: number | null;
  daysHeld: number | null;
  dte: number | null;
  sector?: string | null; // from the instruments master (P1.3)
  /** Where `sector` came from (v3.8) — see SectorTier below. Absent = tier unknown. */
  sectorTier?: SectorTier | null;
  side?: "long" | "short"; // default "long"
  /**
   * Per-tranche stops for a STAGED (scaled) position. When present, open risk
   * and initial risk are summed across the open tranches instead of being
   * derived from one position-level stop — a position with a wide stop on the
   * core and a tight stop on the adds is genuinely less exposed than the
   * widest stop alone implies, and the cockpit should say so.
   *
   * `qty` here is the tranche's OPEN quantity; the tranche prices are the
   * actual fills. Absent (the normal case) nothing changes.
   */
  tranches?: Array<{ qty: number; price: number; stop: number | null }> | null;
  impliedVol?: number | null; // user-entered IV % for option Greeks; null = use a flat default
  spot?: number | null; // underlying spot (for options, distinct from mtm which is the premium)
  /**
   * MA-F3 (FX-MKT): false when `mtm` is the ENTRY fallback — no stored mark and no
   * recorded close. The P&L figures here still read `mtm`; the /risk gap view reads
   * this flag and hands `gapHeat` a null mark, as the Live Desk does. Absent = marked.
   */
  marked?: boolean;
}

export interface ExposurePosition extends ExposureInput {
  invested: number;
  currentValue: number;
  unrealised: number;
  returnPct: number; // vs invested
  allocPct: number; // invested / capital
  runningImpactPct: number; // unrealised / capital
  effectiveStop: number | null; // trailingSl ?? originalSl
  hasStop: boolean;
  openRiskAmt: number | null; // give-back if stopped (sign-adjusted for side)
  openRiskPct: number | null;
  /** True when a staged ladder has some stopped and some unstopped tranches: openRiskAmt is AT LEAST this (K1). */
  openRiskLowerBound: boolean;
  initialRiskAmt: number | null; // risk taken at entry (sign-adjusted for side)
  initialRiskPct: number | null;
  capitalAtRiskAmt: number; // loss below cost if stopped (sign-adjusted for side)
  capitalAtRiskPct: number;
  rr: number | null; // reward:risk (ratio is direction-invariant; see computeExposure)
  toTargetPct: number | null; // move still needed toward target (positive = not there yet)
}

export type RiskLevel = "low" | "medium" | "high";

export interface ExposureSummary {
  capital: number;
  count: number;
  invested: number;
  unrealised: number;
  allocatedPct: number;
  openPnlPct: number;
  /**
   * Σ open risk at the stop, over EVERY position — including unstopped ones,
   * which contribute their whole market value.
   *
   * The comment here used to say "only stopped positions", which the code has
   * never done (see the reduce below and `lib/domain/staged.ts`, which states
   * the same policy deliberately: "No stop: the honest worst case is the whole
   * position"). Counting an unstopped position as zero risk would be the least
   * honest option available, so the comment was the thing that was wrong.
   */
  /**
   * Σ openRiskPct over the positions that HAVE an open-risk figure. null when
   * positions exist and none has one (v4.9.0 W0 LB-01, owner A8): 0.00 % there
   * read "nothing at risk" about a book whose risk was never measured.
   */
  openRiskPct: number | null;
  /** True when some — not all — positions lack an open-risk figure: openRiskPct is a LOWER BOUND. */
  openRiskLowerBound: boolean;
  initialRiskPct: number;
  capitalAtRiskPct: number;
  unstoppedCount: number;
  riskLevel: RiskLevel;
  positions: ExposurePosition[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Sector concentration (P1.3) — aggregate invested capital by sector to expose
// over-concentration the per-symbol alloc can hide (e.g. five small Bank names
// = one big sector bet). Positions with no mapped sector roll into "Unclassified".
// ---------------------------------------------------------------------------

/**
 * Where a position's sector came from, strongest first. Mirrors
 * `SectorTier` in lib/analytics/instruments.ts (kept as a literal here so
 * this module stays free of the bundled JSON — it is imported by a client
 * component). "unknown" = the caller stated a sector but not its tier, which
 * is every caller from before v3.8.
 */
export type SectorTier = "user" | "high" | "medium_high" | "medium" | "index";
export type SectorTierOrUnknown = SectorTier | "unknown";
/** Strongest → weakest. */
export const SECTOR_TIER_ORDER: readonly SectorTierOrUnknown[] = ["user", "high", "medium_high", "medium", "index", "unknown"];
const tierRank = (t: SectorTierOrUnknown) => SECTOR_TIER_ORDER.indexOf(t);

export interface SectorSlice {
  sector: string;
  invested: number;
  allocPct: number; // invested / capital
  sharePct: number; // invested / total invested
  positions: number;
  /** The WEAKEST tier among this bucket's positions — what the bucket's label rests on. Null for "Unclassified". */
  minTier: SectorTierOrUnknown | null;
}

export interface SectorConfidence {
  /** % of total invested whose sector came from each tier. Sums to classifiedPct. */
  tierPct: Record<SectorTierOrUnknown, number>;
  /** % of total invested whose sector rests on a `medium`-confidence taxonomy row. */
  mediumPct: number;
  /** The weakest tier any classified capital rests on; null with nothing classified. */
  weakestTier: SectorTierOrUnknown | null;
}

export interface SectorConcentration {
  capital: number;
  totalInvested: number;
  slices: SectorSlice[]; // sorted desc by invested
  topSector: string | null;
  topAllocPct: number; // largest sector as % of capital
  hhi: number; // Herfindahl index over sector shares (0..1); higher = more concentrated
  classifiedPct: number; // % of invested that carries a known sector
  /** How much of the classified capital rests on which source tier (v3.8). Adds to the picture; changes no other number. */
  confidence: SectorConfidence;
}

export function sectorConcentration(
  positions: { invested: number; sector?: string | null; sectorTier?: SectorTier | null }[],
  capital: number,
): SectorConcentration {
  const cap = capital > 0 ? capital : 1;
  const bySector = new Map<string, { invested: number; positions: number; minTier: SectorTierOrUnknown | null }>();
  const byTier = new Map<SectorTierOrUnknown, number>();
  let totalInvested = 0;
  let classified = 0;
  for (const p of positions) {
    const inv = p.invested > 0 ? p.invested : 0;
    if (inv <= 0) continue;
    const sector = (p.sector ?? "").trim() || "Unclassified";
    const tier: SectorTierOrUnknown | null = sector === "Unclassified" ? null : (p.sectorTier ?? "unknown");
    if (tier) { classified += inv; byTier.set(tier, (byTier.get(tier) ?? 0) + inv); }
    totalInvested += inv;
    const cur = bySector.get(sector) ?? { invested: 0, positions: 0, minTier: null };
    cur.invested += inv;
    cur.positions += 1;
    if (tier && (cur.minTier == null || tierRank(tier) > tierRank(cur.minTier))) cur.minTier = tier;
    bySector.set(sector, cur);
  }

  const slices: SectorSlice[] = [...bySector.entries()]
    .map(([sector, v]) => ({
      sector,
      invested: r2(v.invested),
      allocPct: r2((v.invested / cap) * 100),
      sharePct: totalInvested > 0 ? r2((v.invested / totalInvested) * 100) : 0,
      positions: v.positions,
      minTier: v.minTier,
    }))
    .sort((a, b) => b.invested - a.invested);

  const pct = (amt: number) => (totalInvested > 0 ? r2((amt / totalInvested) * 100) : 0);
  const tierPct = Object.fromEntries(SECTOR_TIER_ORDER.map((t) => [t, pct(byTier.get(t) ?? 0)])) as Record<SectorTierOrUnknown, number>;
  const present = SECTOR_TIER_ORDER.filter((t) => (byTier.get(t) ?? 0) > 0);
  const confidence: SectorConfidence = {
    tierPct,
    mediumPct: tierPct.medium,
    weakestTier: present.length ? present[present.length - 1] : null,
  };

  // HHI over sector shares of total invested (sum of squared fractions).
  const hhi = totalInvested > 0
    ? r2([...bySector.values()].reduce((s, v) => s + Math.pow(v.invested / totalInvested, 2), 0) * 10000) / 10000
    : 0;

  return {
    capital: cap,
    totalInvested: r2(totalInvested),
    slices,
    topSector: slices[0]?.sector ?? null,
    topAllocPct: slices[0]?.allocPct ?? 0,
    hhi,
    classifiedPct: totalInvested > 0 ? r2((classified / totalInvested) * 100) : 0,
    confidence,
  };
}

// ---------------------------------------------------------------------------
// Sector confidence, in words (v3.8). One line beside the concentration
// figures saying what the sector labels REST ON. Every number is a tierPct
// straight out of sectorConcentration; nothing here is estimated, and when
// nothing is classified the line says so instead of printing 0% three times.
//
// The taxonomy's tiers map to sources like this: `high` = official — the
// exchanges' own classification from the bundled stock universe (v4.6.0 W2)
// or, for an ISIN the universe leaves blank, sector-map.json's BSE-filing rows;
// `medium_high` and `medium` = sector-map.json's Screener-bridged rows. The index map's `industry` is a constituent
// list's label, and `unknown` is a caller that stated a sector but no tier.
// ---------------------------------------------------------------------------

/** The sentence's fixed opening — pinned by tests/sector-tier-ui.test.ts. */
export const SECTOR_CONFIDENCE_PREFIX = "Sector labels:";

/** Whole percent; "<1%" rather than a rounded-away 0% for a real sliver. */
const wholePct = (n: number): string => (n > 0 && n < 0.5 ? "<1%" : `${Math.round(n)}%`);

/**
 * "Sector labels: N% from official sources, M% from the bundled taxonomy
 * (m% medium confidence), K% unclassified" — plus a clause each for the
 * user's own tags, the index map and unstated tiers when they carry capital.
 */
export function sectorConfidenceSentence(
  s: Pick<SectorConcentration, "totalInvested" | "classifiedPct" | "confidence">,
): string {
  if (s.totalInvested <= 0) return `${SECTOR_CONFIDENCE_PREFIX} no open capital to classify.`;
  if (s.classifiedPct <= 0) return `${SECTOR_CONFIDENCE_PREFIX} none — 100% of invested capital is unclassified.`;
  const t = s.confidence.tierPct;
  const parts: string[] = [];
  if (t.user > 0) parts.push(`${wholePct(t.user)} your own tags`);
  parts.push(`${wholePct(t.high)} from official sources`);
  parts.push(`${wholePct(t.medium_high + t.medium)} from the bundled taxonomy (${wholePct(t.medium)} medium confidence)`);
  if (t.index > 0) parts.push(`${wholePct(t.index)} from the NSE index map`);
  if (t.unknown > 0) parts.push(`${wholePct(t.unknown)} of unstated source`);
  parts.push(`${wholePct(Math.max(0, 100 - s.classifiedPct))} unclassified`);
  return `${SECTOR_CONFIDENCE_PREFIX} ${parts.join(", ")}.`;
}

/**
 * A short marker for a sector bucket whose label rests on something weaker
 * than the best tiers (the user's own tag, or an official filing). Null when
 * no marker is warranted — including the "Unclassified" bucket, which has no
 * label to qualify.
 */
export function sectorTierMarker(minTier: SectorTierOrUnknown | null): string | null {
  switch (minTier) {
    case "medium_high": return "medium-high confidence";
    case "medium": return "medium confidence";
    case "index": return "index-list label";
    case "unknown": return "source unstated";
    default: return null;
  }
}

export function computeExposure(inputs: ExposureInput[], capital: number): ExposureSummary {
  const cap = capital > 0 ? capital : 1;
  const positions: ExposurePosition[] = inputs.map((p) => {
    // sign flips every P&L-direction formula for a short (profit as price falls).
    // rr is a RATIO of two such differences, so the sign cancels — only its
    // validity guard (is the stop on the correct side of entry?) needs it.
    const sign = (p.side ?? "long") === "long" ? 1 : -1;
    const invested = p.qty * p.entry;
    const currentValue = p.qty * p.mtm;
    const unrealised = (p.mtm - p.entry) * p.qty * sign;
    const effectiveStop = p.trailingSl ?? p.originalSl ?? null;
    const hasStop = effectiveStop != null;

    // A staged position carries a stop per tranche. Summing them is the exact
    // answer; the single-stop path below is the exact answer when there is
    // only one tranche, so both stay correct.
    const tr = p.tranches && p.tranches.length > 0 ? p.tranches : null;

    // v4.9.0 W0 seam B4b: a ladder with NO stopped tranche is UNMEASURED (null), exactly like the unstaged
    // no-stop branch below and the Live Desk's "no-stops" basis (lib/live/heat.ts), never its whole value.
    // Fix lane FX-MKT (K1, D7): an unstopped tranche of a MIXED ladder is NOT MEASURED either — it makes
    // the figure a lower bound (`openRiskLowerBound`), never `mtm × qty` (`lib/risk/staged-risk.ts`).
    const staged = tr ? stagedRiskOf(tr, p.mtm, p.side ?? "long") : null;
    const openRiskAmt = staged
      ? staged.openRiskFromMark
      : hasStop
        ? // floor at 0: a stop beyond mtm (e.g. trailed above entry on a long) means
          // risk already eliminated, not negative risk
          Math.max(0, (p.mtm - (effectiveStop as number)) * p.qty * sign)
        : null;

    const initialRiskAmt = tr
      ? tr.reduce((acc, t) => acc + (t.stop == null ? 0 : (t.price - t.stop) * t.qty * sign), 0)
      : p.originalSl != null
        ? (p.entry - p.originalSl) * p.qty * sign
        : null;

    const capitalAtRiskAmt = tr
      ? tr.reduce(
          (acc, t) =>
            acc +
            (t.stop == null
              ? t.qty * p.entry
              : Math.max(0, (p.entry - t.stop) * t.qty * sign)),
          0,
        )
      : hasStop
        ? Math.max(0, (p.entry - (effectiveStop as number)) * p.qty * sign)
        : invested;
    const rr =
      p.target != null && p.originalSl != null && (p.entry - p.originalSl) * sign > 0
        ? (p.target - p.entry) / (p.entry - p.originalSl)
        : null;
    return {
      ...p,
      invested: r2(invested),
      currentValue: r2(currentValue),
      unrealised: r2(unrealised),
      returnPct: invested > 0 ? r2((unrealised / invested) * 100) : 0,
      allocPct: r2((invested / cap) * 100),
      runningImpactPct: r2((unrealised / cap) * 100),
      effectiveStop,
      hasStop: tr ? tr.every((t) => t.stop != null) : hasStop,
      openRiskAmt: openRiskAmt == null ? null : r2(openRiskAmt),
      openRiskPct: openRiskAmt == null ? null : r2((openRiskAmt / cap) * 100),
      openRiskLowerBound: staged?.basis === "lower-bound",
      initialRiskAmt: initialRiskAmt == null ? null : r2(initialRiskAmt),
      initialRiskPct: initialRiskAmt == null ? null : r2((initialRiskAmt / cap) * 100),
      capitalAtRiskAmt: r2(capitalAtRiskAmt),
      capitalAtRiskPct: r2((capitalAtRiskAmt / cap) * 100),
      rr: rr == null ? null : r2(rr),
      toTargetPct: p.target != null && p.mtm > 0 ? r2(((p.target - p.mtm) / p.mtm) * 100 * sign) : null,
    };
  });

  const sum = (f: (p: ExposurePosition) => number) => positions.reduce((s, p) => s + f(p), 0);
  const invested = sum((p) => p.invested);
  const unrealised = sum((p) => p.unrealised);
  const allocatedPct = r2(sum((p) => p.allocPct));
  const openPnlPct = r2(sum((p) => p.runningImpactPct));
  const unmeasured = positions.filter((p) => p.openRiskAmt == null).length;
  const openRiskPct = positions.length > 0 && unmeasured === positions.length ? null : r2(sum((p) => p.openRiskPct ?? 0));
  // A lower bound when some positions are unmeasured OR some ladder has an unmeasured tranche (K1).
  const openRiskLowerBound = (unmeasured > 0 && unmeasured < positions.length) || positions.some((p) => p.openRiskLowerBound);
  const initialRiskPct = r2(sum((p) => p.initialRiskPct ?? 0));
  const capitalAtRiskPct = r2(sum((p) => p.capitalAtRiskPct));
  const unstoppedCount = positions.filter((p) => !p.hasStop).length;

  // Heat = real capital at risk below cost. Unstopped positions raise the floor.
  let riskLevel: RiskLevel = "low";
  if (capitalAtRiskPct > 5 || unstoppedCount >= 3) riskLevel = "high";
  else if (capitalAtRiskPct > 2 || unstoppedCount > 0) riskLevel = "medium";

  return {
    capital: cap,
    count: positions.length,
    invested: r2(invested),
    unrealised: r2(unrealised),
    allocatedPct,
    openPnlPct,
    openRiskPct,
    openRiskLowerBound,
    initialRiskPct,
    capitalAtRiskPct,
    unstoppedCount,
    riskLevel,
    positions,
  };
}
