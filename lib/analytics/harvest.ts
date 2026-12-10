// IND-3 — Tax-loss harvesting assistant (PURE, no DB/React).
//
// India has NO wash-sale rule, so booking an unrealised loss before 31-Mar to
// offset realised capital gains — then (optionally) re-buying — is legitimate.
// Set-off rules (capital assets, i.e. equity delivery):
//   • Short-term capital LOSS (STCL) → offsets STCG first, then LTCG.
//   • Long-term capital LOSS  (LTCL) → offsets LTCG only.
//   • An s.112A (equity) LTCG enjoys a ₹1.25L annual exemption (FY2024-25
//     onward); an s.112 gain (gold, silver, international unit) does not.
// Rates are RESOLVED BY DATE from lib/analytics/capital-gains.ts, not hardcoded
// here. F&O / intraday are business income — NOT eligible — so the caller passes
// equity-delivery lots only.
//
// On the law, stated precisely because this is where journals give bad advice:
// there is no wash-sale rule in the Income-tax Act, 2025, and GAAR is out of
// reach for retail (Rule 128 of the Income-tax Rules, 2026 disapplies Chapter XI
// below ₹3 crore of aggregate tax benefit). The residual exposure is the
// ordinary colourable-device doctrine applied to a trade where beneficial
// ownership never really changed. NEVER tell the user to wait N days before
// re-buying: that implies a rule India does not have.

import { capitalGainsRatesFor, classifyGain, type CapitalGainsTrade } from "./capital-gains";
import { resolveCgHead } from "./cg-heads";
import { normalizeDate } from "@/lib/domain/trading-day";

export type Term = "ST" | "LT";

export interface OpenLot {
  id: number;
  symbol: string;
  qty: number;
  entry: number;
  /** The mark — null when the trade has none (no live mark, no closing price). */
  mtm: number | null;
  term: Term;
  /** (mtm − entry) × qty; negative = loss. NULL when the lot has no mark: it is
   *  shown "—" and is never a candidate, a loss or a saving (v4.9.0 fix wave,
   *  audit MB-F1 — the old average-price fallback fabricated a tranche's loss). */
  unrealised: number | null;
}

export interface HarvestRates {
  /** s.111A. */
  stcgPct: number;
  /** s.112A — the bucket the exemption belongs to. */
  ltcgPct: number;
  /** s.112A's annual exemption. Never applied to an s.112 gain. */
  ltcgExemption: number;
  /** s.112 / s.197 (a gold, silver or international unit) — null when this
   *  release cites no rate for the date: the saving is then blank, never ₹0. */
  ltcg112Pct: number | null;
}

/** This FY's realised capital gains, PER BUCKET (v4.9.0 D1) — the same four
 *  buckets `classifyGain` files a row into. */
export interface RealisedCgBuckets {
  stcg111A: number;
  /** Slab-rate short-term: a saving against it cannot be priced (owner ruling T3). */
  stcgOther: number;
  ltcg112A: number;
  ltcg112: number;
  /** v4.9.0 fix wave (MB-F1 fork) — the magnitude of the LOSS rows already
   *  netted into `ltcg112A` / `ltcg112`, exactly as `aggregateTradesByFy` keeps
   *  them: such a loss may meet either bucket's gain, so where both hold a gain
   *  the starting position is itself the taxpayer's choice (ruling F2). Absent → 0. */
  ltcg112ALoss?: number;
  ltcg112Loss?: number;
}

/** The exited-IPO tax rows (`getTaxBase().ipoTaxRows`) filed on or after
 *  `fromIso` — an IPO is a long, so its filing day is the exit (`fyDate`). */
export function ipoRowsClosedSince<T extends { fyDate: string | null }>(rows: readonly T[], fromIso: string): T[] {
  return rows.filter((r) => {
    const d = normalizeDate(r.fyDate);
    return d != null && d >= fromIso;
  });
}

/**
 * This FY's realised capital-gains rows → the four buckets (plus the two
 * long-term loss magnitudes) and the gain whose head is undetermined. THE one
 * bucketing both /reports/harvest and /reports/advance-tax read, so the two
 * pages state one figure; the rows are classified by `classifyGain`, exactly
 * as `aggregateTradesByFy` classifies them for the set-off engine.
 */
export function realisedCgBucketsOf(rows: readonly CapitalGainsTrade[]): { gains: RealisedCgBuckets; undetermined: number } {
  const gains: RealisedCgBuckets = { stcg111A: 0, stcgOther: 0, ltcg112A: 0, ltcg112: 0, ltcg112ALoss: 0, ltcg112Loss: 0 };
  let undetermined = 0;
  for (const t of rows) {
    const g = classifyGain(t);
    if (!g) continue;
    if (g.bucket === "cgUndetermined") { undetermined += g.taxableGain; continue; }
    if (g.bucket === "speculative" || g.bucket === "nonSpeculative") continue;
    gains[g.bucket] += g.taxableGain;
    if (g.taxableGain < 0 && g.bucket === "ltcg112A") gains.ltcg112ALoss = (gains.ltcg112ALoss ?? 0) - g.taxableGain;
    else if (g.taxableGain < 0 && g.bucket === "ltcg112") gains.ltcg112Loss = (gains.ltcg112Loss ?? 0) - g.taxableGain;
  }
  return { gains, undetermined };
}

/** Per-bucket rates in force on `date`, from the ONE band table (cg-heads). */
export function harvestRatesFor(date: string): HarvestRates {
  const shares = capitalGainsRatesFor(date);
  const ltOther = resolveCgHead({
    assetClass: "otherUnit",
    acquiredOn: `${Number(date.slice(0, 4)) - 3}-01-01`,
    transferredOn: date,
  });
  return { stcgPct: shares.stcgPct, ltcgPct: shares.ltcgPct, ltcgExemption: shares.ltcgExemption, ltcg112Pct: ltOther.ratePct };
}

// There is deliberately NO `CG_RATES` constant here any more. It held a second,
// hardcoded copy of the post-23-Jul-2024 pair while `capitalGainsRatesFor`
// resolved by date, so the two modules could disagree on a historical year.
// Replacing it with a clock read would only have moved the staleness. Callers
// take the schedule from `capitalGainsRatesFor(date)`, which is the one source.

export interface HarvestCandidate {
  id: number;
  symbol: string;
  qty: number;
  term: Term;
  loss: number; // positive magnitude
  offsetAmount: number; // portion that offsets a gain now
  status: "offsets" | "partial" | "carry";
}

export interface HarvestReport {
  daysToFyEnd: number;
  realisedStcg: number;
  realisedLtcg: number;
  stLoss: number; // total harvestable ST loss (magnitude)
  ltLoss: number;
  stclVsStcg: number;
  stclVsLtcg: number;
  ltclVsLtcg: number;
  /** Estimated tax saved by harvesting the offsetting losses — NULL (render "—")
   *  when it cannot be stated: the loss meets a slab-rate short-term gain, could
   *  meet both a 112A and an s.112 gain (the allocation is the taxpayer's), or
   *  meets an s.112 gain whose rate this release cannot cite (invariant 6). */
  taxSaved: number | null;
  carryForward: number; // losses beyond offsettable gains (carry to future FYs)
  candidates: HarvestCandidate[]; // loss lots, ST then LT, largest first
  rates: HarvestRates;
}

const rupee = (n: number) => Math.round(n);

export function daysBetween(a: string, b: string): number {
  const x = new Date(a + "T00:00:00").getTime();
  const y = new Date(b + "T00:00:00").getTime();
  if (Number.isNaN(x) || Number.isNaN(y)) return 0;
  return Math.max(0, Math.round((y - x) / 86400000));
}

// ── FY window ───────────────────────────────────────────────────────────────

export interface FyWindow {
  fyStartYear: number;
  /** First day of the FY containing `today` (YYYY-MM-DD). */
  fyStart: string;
  /** Last day of that FY — the day BEFORE the next FY starts (YYYY-MM-DD). */
  fyEnd: string;
  /** e.g. "2026-27". */
  fyLabel: string;
}

/**
 * The FY window containing `today`, derived from the configured FY start month.
 * The end is computed as the day before the next FY starts — the page used to
 * hardcode `${fyStartYear + 1}-03-31`, which is wrong for any fyStartMonth
 * other than April (a January FY ends 31-Dec, not 31-Mar).
 */
export function fyWindowFor(today: string, fyStartMonth: number): FyWindow {
  const [y, m] = today.split("-").map(Number);
  const fyStartYear = m >= fyStartMonth ? y : y - 1;
  const fyStart = `${fyStartYear}-${String(fyStartMonth).padStart(2, "0")}-01`;
  // Day 0 of the next FY's start month is the last day of the month before it.
  const fyEnd = new Date(Date.UTC(fyStartYear + 1, fyStartMonth - 1, 0)).toISOString().slice(0, 10);
  const fyLabel = `${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, "0")}`;
  return { fyStartYear, fyStart, fyEnd, fyLabel };
}

// ── Open lots (v4.9.0 D5, owner ruling A4) ──────────────────────────────────

/** The open-trade fields the lot construction reads. */
export interface OpenLotSource {
  id: number;
  symbol: string;
  segment: string;
  isin?: string | null;
  buyDate: string | null;
  buyQty: number;
  sellQty: number;
  avgBuyPrice: number;
}

/**
 * The open equity-delivery lots, priced on the TAX basis. A staged long ladder
 * with open FIFO tranches yields ONE lot per tranche — its own price and its
 * own date, because that is what a sale today would be taxed on (s.45(2A)).
 * Every other open trade is one lot at its average price from its buy date.
 * A tranche lot's id is the NEGATIVE leg id, so it never collides with a trade id.
 */
export function openLotsOf<T extends OpenLotSource>(
  trades: readonly T[],
  openTranches: ReadonlyMap<number, readonly { legId: number; tradeDate: string; price: number; openQty: number }[]>,
  /** The trade's mark, or null when it has none — never a fallback to cost
   *  (MB-F1): an unmarked lot's unrealised figure is unknown, not zero. */
  markOf: (t: T) => number | null,
  termOf: (t: T, acquiredOn: string | null) => Term,
): OpenLot[] {
  return trades.flatMap((t) => {
    const mtm = markOf(t);
    const tranches = openTranches.get(t.id);
    if (tranches && tranches.length > 0) {
      return tranches.map((tr) => ({
        id: -tr.legId, symbol: t.symbol, qty: tr.openQty, entry: tr.price, mtm,
        term: termOf(t, tr.tradeDate), unrealised: unrealisedAt(mtm, tr.price, tr.openQty),
      }));
    }
    const qty = Math.max(t.buyQty - t.sellQty, 0) || t.buyQty;
    return [{ id: t.id, symbol: t.symbol, qty, entry: t.avgBuyPrice, mtm, term: termOf(t, t.buyDate), unrealised: unrealisedAt(mtm, t.avgBuyPrice, qty) }];
  });
}

/** (mark − entry) × qty, or null with no mark. */
function unrealisedAt(mtm: number | null, entry: number, qty: number): number | null {
  return mtm == null ? null : (mtm - entry) * qty;
}

/**
 * v4.9.0 W2 B-TAX (W0 "not done") — the LTCG runway's lots, on the SAME tranche
 * rule as `openLotsOf`: a staged ladder's open quantity is one lot per FIFO
 * tranche, DATED FROM ITS OWN ENTRY LEG. The runway used to date the whole
 * ladder from the parent's first buy, so a tranche bought ten months later read
 * "already long-term" (or "crosses in 12 days") a year early. Every other open
 * trade is one lot from its buy date, as before. Same negative-leg-id rule.
 */
export function runwayLotsOf<T extends OpenLotSource>(
  trades: readonly T[],
  openTranches: ReadonlyMap<number, readonly { legId: number; tradeDate: string; price: number; openQty: number }[]>,
  markOf: (t: T) => number | null,
): { id: number; symbol: string; segment: string; buyDate: string | null; unrealised: number | null }[] {
  return trades.flatMap((t) => {
    const mtm = markOf(t);
    const tranches = openTranches.get(t.id);
    if (tranches && tranches.length > 0) {
      return tranches.map((tr) => ({
        id: -tr.legId, symbol: t.symbol, segment: t.segment, buyDate: tr.tradeDate, unrealised: unrealisedAt(mtm, tr.price, tr.openQty),
      }));
    }
    const qty = Math.max(t.buyQty - t.sellQty, 0) || t.buyQty;
    return [{ id: t.id, symbol: t.symbol, segment: t.segment, buyDate: t.buyDate, unrealised: unrealisedAt(mtm, t.avgBuyPrice, qty) }];
  });
}

// ── LTCG exemption headroom ─────────────────────────────────────────────────

/**
 * Rupees of the annual long-term exemption not yet consumed by taxable realised
 * LTCG this FY, floored at 0. A realised long-term LOSS does not enlarge the
 * headroom beyond the threshold — the exemption caps at itself.
 *
 * This is an UPPER BOUND on the user's real headroom: the threshold is per
 * PERSON per tax year across every qualifying gain they have anywhere, and the
 * journal sees only imported gains. Render it WITH `LTCG_THRESHOLD_CAVEAT`
 * (lib/analytics/tax-levers.ts), never bare.
 */
export function ltcgExemptionHeadroom(realisedLtcg: number, exemption: number): number {
  return rupee(Math.max(0, exemption - Math.max(0, realisedLtcg)));
}

/** The /reports/harvest headroom KPI: null ("—") when the realised position is
 *  itself a set-off fork (`startsForked`) — the netted 112A figure would state
 *  one lawful order as fact (v4.9.0 fix wave, F2). */
export function harvestHeadroom(gains: RealisedCgBuckets, exemption: number): number | null {
  return startsForked(gains) ? null : ltcgExemptionHeadroom(gains.ltcg112A, exemption);
}

// ── Partial-lot simulation ──────────────────────────────────────────────────

/**
 * A lot restricted to `qty` units for what-if simulation. Unrealised P&L scales
 * proportionally: an open lot carries one weighted-average entry price, so every
 * unit has the same per-unit basis. `qty` is floored to whole units and clamped
 * to [0, lot.qty].
 */
export function partialLot(lot: OpenLot, qty: number): OpenLot {
  const q = Math.min(Math.max(0, Math.floor(qty)), lot.qty);
  const frac = lot.qty > 0 ? q / lot.qty : 0;
  // `|| 0` normalises the -0 a loss × 0-fraction produces. No mark stays no mark.
  return { ...lot, qty: q, unrealised: lot.unrealised == null ? null : lot.unrealised * frac || 0 };
}

/** Walk loss lots (largest first), allocating up to `offsettable` and tagging status. */
type MarkedLot = OpenLot & { unrealised: number };

/**
 * True when this FY's realised position is ITSELF a set-off fork (ruling F2,
 * the engine's rule — capital-gains.ts settleFy): a long-term loss row already
 * realised, or a net short-term loss, could meet BOTH a 112A and an s.112 gain.
 * Then neither the saving nor the 112A exemption headroom can be stated: how
 * much of the 112A gain survives is the taxpayer's choice.
 */
export function startsForked(gains: RealisedCgBuckets): boolean {
  const lossA = gains.ltcg112ALoss ?? 0;
  const lossB = gains.ltcg112Loss ?? 0;
  return gains.ltcg112A + lossA > 0 && gains.ltcg112 + lossB > 0 && (lossA + lossB > 0 || gains.stcg111A + gains.stcgOther < 0);
}

function allocate(lots: MarkedLot[], offsettable: number): HarvestCandidate[] {
  let remaining = offsettable;
  return lots
    .slice()
    .sort((a, b) => Math.abs(b.unrealised) - Math.abs(a.unrealised))
    .map((l) => {
      const loss = Math.abs(l.unrealised);
      const offsetAmount = Math.min(loss, Math.max(0, remaining));
      remaining -= offsetAmount;
      const status: HarvestCandidate["status"] =
        offsetAmount >= loss - 0.5 ? "offsets" : offsetAmount > 0 ? "partial" : "carry";
      return { id: l.id, symbol: l.symbol, qty: l.qty, term: l.term, loss: rupee(loss), offsetAmount: rupee(offsetAmount), status };
    });
}

export function computeHarvest(
  lots: OpenLot[],
  gains: RealisedCgBuckets,
  today: string,
  fyEnd: string,
  // Resolved from the date the loss would be booked, matching capital-gains.ts.
  rates: HarvestRates = harvestRatesFor(today),
): HarvestReport {
  // MB-F1 — an unmarked lot has no unrealised figure: it is no candidate, no
  // loss and no saving (never its cost read as a mark).
  const marked = lots.filter((l): l is MarkedLot => l.unrealised != null);
  const stLots = marked.filter((l) => l.term === "ST" && l.unrealised < 0);
  const ltLots = marked.filter((l) => l.term === "LT" && l.unrealised < 0);
  const stLoss = stLots.reduce((s, l) => s + Math.abs(l.unrealised), 0);
  const ltLoss = ltLots.reduce((s, l) => s + Math.abs(l.unrealised), 0);

  const realisedStcg = gains.stcg111A + gains.stcgOther;
  const realisedLtcg = gains.ltcg112A + gains.ltcg112;
  const stcg = Math.max(0, realisedStcg);
  // The two long-term buckets after their own s.70(3) netting (one target, no choice).
  let ltA = gains.ltcg112A;
  let ltB = gains.ltcg112;
  if (ltA < 0 && ltB > 0) { const m = Math.min(-ltA, ltB); ltA += m; ltB -= m; }
  else if (ltB < 0 && ltA > 0) { const m = Math.min(-ltB, ltA); ltB += m; ltA -= m; }
  ltA = Math.max(0, ltA);
  ltB = Math.max(0, ltB);
  const ltcg = ltA + ltB;

  // STCL → STCG, then leftover STCL → LTCG.
  const stclVsStcg = Math.min(stLoss, stcg);
  let remStcl = stLoss - stclVsStcg;
  let remLtcg = ltcg;
  const stclVsLtcg = Math.min(remStcl, remLtcg);
  remStcl -= stclVsLtcg;
  remLtcg -= stclVsLtcg;
  // LTCL → remaining LTCG only.
  const ltclVsLtcg = Math.min(ltLoss, remLtcg);
  const remLtcl = ltLoss - ltclVsLtcg;

  // Tax saved, per bucket (v4.9.0 D1, audit B1/B2): a 111A gain at its rate, a
  // 112A gain net of the exemption at its rate, an s.112 gain from the first
  // rupee at ITS rate — or no figure at all where one cannot be stated.
  const ltUsed = stclVsLtcg + ltclVsLtcg;
  // The STARTING position is itself a fork (ruling F2, the set-off engine's
  // rule — capital-gains.ts settleFy): a long-term loss row already realised,
  // or a net short-term loss, could meet BOTH a 112A and an s.112 gain. Summing
  // it into its own bucket picked the order silently; the saving is then blank.
  const startForked = startsForked(gains);
  let taxSaved: number | null;
  if (startForked) taxSaved = null;
  else if (stclVsStcg > 0 && gains.stcgOther > 0) taxSaved = null; // slab-rate: unknown rate (T3)
  else if (ltUsed > 0 && ltA > 0 && ltB > 0) taxSaved = null; // two lawful targets (F2)
  else if (ltUsed > 0 && ltB > 0 && rates.ltcg112Pct == null) taxSaved = null; // s.197 uncited
  else {
    const savedSt = stclVsStcg * rates.stcgPct;
    const savedLt = ltB > 0
      ? ltUsed * (rates.ltcg112Pct ?? 0)
      : (Math.max(0, ltA - rates.ltcgExemption) - Math.max(0, ltA - ltUsed - rates.ltcgExemption)) * rates.ltcgPct;
    taxSaved = rupee(savedSt + savedLt);
  }

  const candidates = [
    ...allocate(stLots, stclVsStcg + stclVsLtcg),
    ...allocate(ltLots, ltclVsLtcg),
  ];

  return {
    daysToFyEnd: daysBetween(today, fyEnd),
    realisedStcg: rupee(realisedStcg),
    realisedLtcg: rupee(realisedLtcg),
    stLoss: rupee(stLoss),
    ltLoss: rupee(ltLoss),
    stclVsStcg: rupee(stclVsStcg),
    stclVsLtcg: rupee(stclVsLtcg),
    ltclVsLtcg: rupee(ltclVsLtcg),
    taxSaved,
    carryForward: rupee(remStcl + remLtcl),
    candidates,
    rates,
  };
}
