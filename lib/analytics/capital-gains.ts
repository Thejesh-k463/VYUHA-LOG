// IND-1 + IND-2 — dual capital-gains regime by date + speculative/non-speculative
// set-off & carry-forward (PURE, no DB/React). INFORMATIONAL ONLY, not filing
// advice — consult a qualified CA before filing.
//
// IND-1 — rates changed on 23-Jul-2024: STCG 15%→20%, LTCG 10%→12.5%, LTCG
// exemption ₹1L→₹1.25L. Every trade must use the rate in force on ITS sell date,
// not today's rate — a journal spanning the cutover needs both.
// Grandfathering: for equity acquired before 31-Jan-2018, LTCG cost of
// acquisition = higher of (actual cost, lower of [FMV @ 31-Jan-2018, sell price]).
// No historical FMV database exists offline — callers may pass a per-lot FMV;
// omitting it correctly falls back to actual cost (no grandfathering applied).
//
// IND-2 — set-off rules (sections 70/71 same-year; 72-74 carry-forward):
//   • STCL → STCG then LTCG (same year or carried forward, 8 years).
//   • LTCL → LTCG only (same year or carried forward, 8 years).
//   • Speculative business loss (equity intraday) → ONLY speculative business
//     income, this year or carried forward up to 4 years. Never against
//     non-speculative business, capital gains, or salary.
//   • Non-speculative business loss (F&O) → in the SAME year, settable against
//     any head except salary (including capital gains). Once carried forward
//     (up to 8 years), the inter-head flexibility is gone — future years only
//     against business income (speculative or non-speculative).

import { normalizeDate, fyOf } from "@/lib/domain/trading-day";
import {
  EPOCH_FA2024,
  EPOCH_GRANDFATHER,
  bucketFor,
  classifyTerm,
  isGrandfatherEligible,
  resolveCgHead,
  type CgAssetClass,
  type CgBucketKey,
  type CgHead,
  type GainTerm,
} from "./cg-heads";

export type { GainTerm, CgAssetClass, CgHead, CgBucketKey };
// The holding-period rule and the grandfathering epoch have ONE home from
// v4.5.0 — `lib/analytics/cg-heads.ts`. Re-exported here because four modules
// and two pages already import them from this file; the copies in `tax.ts`,
// `itr.ts` and `monthly.ts` are deleted, not adjusted.
export { classifyTerm, isGrandfatherEligible };

export type LossBucket = "speculative" | "nonSpeculative" | "stcl" | "ltcl";

const r2 = (n: number) => Math.round(n * 100) / 100;
const rupee = (n: number) => Math.round(n);

// ---------------------------------------------------------------------------
// IND-1 — rate schedule
// ---------------------------------------------------------------------------

/** Kept for the two call sites that label a straddling FY. The rate SCHEDULE is
 *  no longer a two-way split on it — see `capitalGainsRatesFor`. */
export const RATE_CUTOVER_DATE = EPOCH_FA2024;
/** "acquired before the 1st day of February, 2018" — s.55(2)(ac). This was
 *  `"2018-01-31"` and the comparison was `<`, which excluded a lot acquired ON
 *  31-Jan-2018 that the statute includes. */
export const GRANDFATHER_DATE = EPOCH_GRANDFATHER;

export interface CapitalGainsRates {
  stcgPct: number;
  ltcgPct: number;
  ltcgExemption: number;
  /** The short-term rate is not a number this release can state (slab, or not in
   *  the primary-source set). `stcgPct` is 0 and must be PRINTED BLANK. */
  stcgBlank: boolean;
  /** Likewise for the long-term rate. Note it is FALSE for 1-10-2004..31-3-2018,
   *  where 0 is the right answer: the gain was exempt under S.10(38). */
  ltcgBlank: boolean;
}

/** A date far enough before `iso` that any 12-month test is satisfied. */
const threeYearsBefore = (iso: string) => `${Number(iso.slice(0, 4)) - 3}-01-01`;

/**
 * The EQUITY (s.111A / s.112A) rate schedule in force on a given transfer date.
 *
 * P4 (v4.5.0): this held exactly two schedules split at 23-Jul-2024, so a sale
 * in 2007 — three months before s.111A was raised to 15%, and eleven years
 * before s.112A existed at all — was taxed at 15% short / 10% long. It now
 * reads the SAME band table every head reads (`lib/analytics/cg-heads.ts`), so
 * the rate a report prints and the rate a head cites cannot diverge.
 *
 * Where a band has no rate this release can cite, the number is 0 and the
 * matching `…Blank` flag is true: callers must print blank, never ₹0 of tax
 * (invariant 6). Returns the schedule for a SHARE — a non-equity-oriented unit
 * has no schedule of its own here and must go through `resolveCgHead`.
 */
export function capitalGainsRatesFor(sellDate: string): CapitalGainsRates {
  // Read the calendar first (2M): a legacy day-first value compared character by
  // character picked the PRE-cutover schedule for a 2026 sale.
  const iso = normalizeDate(sellDate) ?? sellDate;
  const st = resolveCgHead({ assetClass: "share", acquiredOn: iso, transferredOn: iso });
  const lt = resolveCgHead({ assetClass: "share", acquiredOn: threeYearsBefore(iso), transferredOn: iso });
  return {
    stcgPct: st.ratePct ?? 0,
    ltcgPct: lt.ratePct ?? 0,
    ltcgExemption: lt.exemption ?? 0,
    stcgBlank: st.ratePct == null,
    ltcgBlank: lt.ratePct == null,
  };
}

/**
 * Grandfathered cost of acquisition for a pre-31-Jan-2018 LTCG lot.
 * @param actualCost total actual cost (avg buy price × qty, or per-unit — caller's choice, consistent units)
 * @param fmv31Jan2018 fair market value on 31-Jan-2018, same units as actualCost/sellValue — null if unknown
 * @param sellValue    sale value, same units
 */
export function grandfatheredCost(actualCost: number, fmv31Jan2018: number | null, sellValue: number): number {
  if (fmv31Jan2018 == null || fmv31Jan2018 <= 0) return actualCost; // no FMV on record — no adjustment
  const cappedFmv = Math.min(fmv31Jan2018, sellValue);
  return Math.max(actualCost, cappedFmv);
}

/**
 * THE one conversion of the stored FMV into what `grandfatheredCost` reads.
 * `trades.fmv31Jan2018` is PER SHARE (a level, invariant 1); `buyValue` and
 * `sellValue` are TOTALS, so a consumer multiplies by the row's `buyQty` — which
 * on a split realised row is the tranche quantity — exactly ONCE, here. The ITR
 * pack passed the per-share figure raw until the v4.6.0 fix wave (finding MO-3)
 * and overstated a grandfathered LTCG by the whole FMV uplift.
 */
export function fmvTotalOf(t: { fmv31Jan2018?: number | null; buyQty: number }): number | null {
  return t.fmv31Jan2018 != null && t.buyQty > 0 ? t.fmv31Jan2018 * t.buyQty : null;
}

// ---------------------------------------------------------------------------
// Per-trade classification
// ---------------------------------------------------------------------------

export interface CapitalGainsTrade {
  segment: string; // eq_delivery | eq_mtf | eq_intraday | index_option | stock_option | ... | future
  /**
   * WHAT was transferred. REQUIRED, and deliberately not defaulted: a default of
   * `"share"` silently recreates the v4.4 bug in any caller that forgets it, and
   * every gold/debt ETF in the book would be taxed at 111A/112A again. Build it
   * with `assetClassFor()` (lib/analytics/cg-heads.ts), never a literal.
   */
  assetClass: CgAssetClass;
  buyDate: string | null;
  sellDate: string | null;
  /** The date that files this row in an FY — REQUIRED, never defaulted: `fyDateOf(t)`
   *  (lib/analytics/tax.ts), the CLOSING leg's day. See `TaxTrade.fyDate`. */
  fyDate: string | null;
  buyValue: number; // actual cost (pre-charge)
  sellValue: number; // pre-charge
  netPnl: number; // post-charge P&L — matches taxByFy's bucketing convention; used for all buckets
  fmv31Jan2018?: number | null; // optional grandfathering input for equity delivery/MTF lots
  /** STT/CTT on this trade. Added BACK in the capital-gains buckets only — the
   *  proviso to S.48 (s.72(3)(b)) excludes it from cost and from transfer
   *  expenditure. It stays a deductible expense for the two BUSINESS heads. */
  sttCtt?: number | null; // v4.9.0 D8: null states nothing, adds nothing back
  /** MTF interest. Added BACK in the capital-gains buckets only: no court has
   *  held it to be expenditure "wholly and exclusively in connection with the
   *  transfer", and the High Courts are split on whether it is cost of
   *  acquisition (dossier §G2). */
  mtfInterest?: number;
  /** Pledge / unpledge charges. Same treatment and the same reason. */
  pledgeCharges?: number;
}

export type CgClassifiedBucket = CgBucketKey | "speculative" | "nonSpeculative";

export interface ClassifiedGain {
  bucket: CgClassifiedBucket;
  /** The resolved head for a capital-gains row; null for the two business heads. */
  head: CgHead | null;
  /** Grandfathering-adjusted, add-back-adjusted gain for a capital-gains bucket;
   *  plain netPnl for the business heads. */
  taxableGain: number;
  /** ₹ of STT added back into `taxableGain` (capital-gains buckets only). */
  addedBackStt: number;
  /** ₹ of MTF interest + pledge charges added back (capital-gains buckets only). */
  addedBackMtf: number;
}

const NON_SPECULATIVE = new Set(["index_option", "stock_option", "commodity_option", "commodity_future", "future"]);
const DELIVERY = new Set(["eq_delivery", "eq_mtf"]);

/**
 * THE per-trade classification.
 *
 * Three things changed in v4.5.0 and each of them moves money on the CAPITAL
 * GAINS buckets only — no stored column is touched and a trade's own net P&L is
 * unchanged everywhere else in the app:
 *
 *  1. The head comes from `resolveCgHead` (asset class × transfer date), not
 *     from the segment. A gold ETF is no longer a 112A gain.
 *  2. STT is ADDED BACK. `netPnl` is net of every charge including STT, but the
 *     proviso to S.48 forbids deducting STT against a capital gain. It remains
 *     deductible for the speculative and F&O heads, which is why the add-back is
 *     inside the capital-gains branch only.
 *  3. MTF INTEREST and PLEDGE CHARGES are added back for the same kind of
 *     reason: they are financing costs, not transfer expenditure.
 */
export function classifyGain(t: CapitalGainsTrade): ClassifiedGain | null {
  if (DELIVERY.has(t.segment)) {
    const head = resolveCgHead({ assetClass: t.assetClass, acquiredOn: t.buyDate, transferredOn: t.sellDate });
    // Grandfathering only raises the cost basis (never lowers it), so subtract
    // the resulting cost delta straight from the net (post-charge) P&L to keep
    // charges netted.
    const cost = head.grandfatherEligible
      ? grandfatheredCost(t.buyValue, t.fmv31Jan2018 ?? null, t.sellValue)
      : t.buyValue;
    const addedBackStt = r2(Math.max(0, t.sttCtt ?? 0));
    const addedBackMtf = r2(Math.max(0, t.mtfInterest ?? 0) + Math.max(0, t.pledgeCharges ?? 0));
    return {
      bucket: bucketFor(head.head),
      head,
      taxableGain: r2(t.netPnl - (cost - t.buyValue) + addedBackStt + addedBackMtf),
      addedBackStt,
      addedBackMtf,
    };
  }
  if (t.segment === "eq_intraday")
    return { bucket: "speculative", head: null, taxableGain: r2(t.netPnl), addedBackStt: 0, addedBackMtf: 0 };
  if (NON_SPECULATIVE.has(t.segment))
    return { bucket: "nonSpeculative", head: null, taxableGain: r2(t.netPnl), addedBackStt: 0, addedBackMtf: 0 };
  return null;
}

/** The sentence that MUST travel with any "not deducted" figure. */
export const MTF_NOT_DEDUCTED_NOTE =
  "MTF interest and pledge/unpledge charges are NOT deducted from these capital-gains figures. No court has held either to be expenditure incurred wholly and exclusively in connection with the transfer, and the High Courts are SPLIT on whether interest on borrowed money forms part of the cost of acquisition — there is no Supreme Court ruling. Your own trade P&L everywhere else in Vyuha is unchanged and still nets them. The figure is a FLOOR: GST charged on those lines is not separable from the trade's single GST total, so that part is still netted.";

/** The sentence that MUST travel with any STT add-back figure. */
export const STT_ADDED_BACK_NOTE =
  "STT is ADDED BACK into the capital-gains figures above: the proviso to S.48 (s.72(3)(b) of the 2025 Act) excludes securities transaction tax from cost and from transfer expenditure. The same rupees ARE an allowable expense for the speculative (intraday) and non-speculative (F&O) heads, which are unchanged.";

/**
 * Aggregate classified trades into per-FY totals. FY 2024-25 straddles the
 * 23-Jul-2024 cut-over, so one FY-end rate would tax pre-cut-over gains at the
 * new (higher) rate. Each rated bucket therefore keeps its GAINS per rate
 * (`gainsByRate`; loss rows are pooled whatever their date, ruling F2), and
 * the set-off taxes what survives from them: one rate → that rate; several and
 * nothing reduced → each gain at its own rate; several and something reduced
 * → the split is the taxpayer's, so no total (v4.9.0 fix wave, audit MA-F1).
 * The weighted `stcgRate` / `ltcg…Rate` fields weight GAIN rows only and are a
 * fallback for hand-built rows; a loss row never enters a weight.
 */
export function aggregateTradesByFy(
  trades: CapitalGainsTrade[],
  fyStartMonth: number,
  fallbackFy: string,
): FyGrossGains[] {
  interface Acc {
    stcg111A: number; stcgOther: number; ltcg112A: number; ltcg112: number; cgUndetermined: number;
    speculative: number; nonSpeculative: number;
    stcgRateNum: number; stcgRateDen: number; ltcgRateNum: number; ltcgRateDen: number;
    l112ARateNum: number; l112ARateDen: number; l112RateNum: number; l112RateDen: number;
    l112ALoss: number; l112Loss: number;
    exemption: number; notDeductedMtf: number; sttAddedBack: number; blank: Set<string>;
    /** MA-F1 — each rated bucket's GAINS per rate (rate → ₹). */
    gains: Record<RatedBucket, Map<number, number>>;
  }
  const empty = (): Acc => ({
    stcg111A: 0, stcgOther: 0, ltcg112A: 0, ltcg112: 0, cgUndetermined: 0,
    speculative: 0, nonSpeculative: 0,
    stcgRateNum: 0, stcgRateDen: 0, ltcgRateNum: 0, ltcgRateDen: 0,
    l112ARateNum: 0, l112ARateDen: 0, l112RateNum: 0, l112RateDen: 0,
    l112ALoss: 0, l112Loss: 0,
    exemption: 0, notDeductedMtf: 0, sttAddedBack: 0, blank: new Set<string>(),
    gains: { st: new Map(), A: new Map(), B: new Map() },
  });
  const ratedBucket = (b: string): RatedBucket | null =>
    b === "stcg111A" ? "st" : b === "ltcg112A" ? "A" : b === "ltcg112" ? "B" : null;
  const map = new Map<string, Acc>();
  for (const t of trades) {
    const g = classifyGain(t);
    if (!g) continue;
    const fy = fyOf(t.fyDate, fyStartMonth, fallbackFy);
    const row = map.get(fy) ?? empty();
    if (g.bucket === "speculative") row.speculative += g.taxableGain;
    else if (g.bucket === "nonSpeculative") row.nonSpeculative += g.taxableGain;
    else {
      row[g.bucket] += g.taxableGain;
      // A long-term LOSS row may meet either long-term bucket's gain (s.70(3)),
      // so it is kept apart from the bucket's own gains for the set-off.
      if (g.taxableGain < 0 && g.bucket === "ltcg112A") row.l112ALoss -= g.taxableGain;
      else if (g.taxableGain < 0 && g.bucket === "ltcg112") row.l112Loss -= g.taxableGain;
      row.notDeductedMtf += g.addedBackMtf;
      row.sttAddedBack += g.addedBackStt;
      const head = g.head;
      if (head) {
        // v4.9.0 D1 — the exemption is s.112A's (s.198's) alone, so only a
        // 112A-bucket head may set it; an s.112 head's `exemption` is null.
        if (g.bucket === "ltcg112A" && head.exemption != null) row.exemption = Math.max(row.exemption, head.exemption);
        // Weight ONLY the rows that carry a rate: a slab row has no rate to
        // average in, and averaging it in as 0 would understate the whole year.
        // …and only GAIN rows (MA-F1): a loss row is pooled against the year's
        // gains whatever its date, so it has no rate of its own to weigh in.
        if (head.ratePct != null) {
          const gain = Math.max(0, g.taxableGain);
          if (head.term === "LT") { row.ltcgRateNum += gain * head.ratePct; row.ltcgRateDen += gain; }
          else { row.stcgRateNum += gain * head.ratePct; row.stcgRateDen += gain; }
          // …and PER long-term bucket, so 112A and s.112 are each taxed at their own rate.
          if (g.bucket === "ltcg112A") { row.l112ARateNum += gain * head.ratePct; row.l112ARateDen += gain; }
          else if (g.bucket === "ltcg112") { row.l112RateNum += gain * head.ratePct; row.l112RateDen += gain; }
          const rb = ratedBucket(g.bucket);
          if (rb && gain > 0) row.gains[rb].set(head.ratePct, (row.gains[rb].get(head.ratePct) ?? 0) + gain);
        } else {
          // ONE blank rate blanks the YEAR's tax total — never a partial total
          // that reads as complete (invariant 6, owner answer T3).
          for (const r of head.reasons) row.blank.add(r);
        }
      }
    }
    map.set(fy, row);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([fy, r]) => {
      const fallbackRates = capitalGainsRatesFor(fallbackDateForFy(fy));
      return {
        fy,
        stcg111A: r2(r.stcg111A),
        stcgOther: r2(r.stcgOther),
        ltcg112A: r2(r.ltcg112A),
        ltcg112: r2(r.ltcg112),
        cgUndetermined: r2(r.cgUndetermined),
        speculative: r2(r.speculative),
        nonSpeculative: r2(r.nonSpeculative),
        // Gain-weighted average rate over the rows that HAVE a rate; falls back
        // to the FY's own end-of-year schedule when none does (e.g. a loss FY).
        stcgRate: r.stcgRateDen !== 0 ? r.stcgRateNum / r.stcgRateDen : fallbackRates.stcgPct,
        ltcgRate: r.ltcgRateDen !== 0 ? r.ltcgRateNum / r.ltcgRateDen : fallbackRates.ltcgPct,
        ltcg112ARate: r.l112ARateDen !== 0 ? r.l112ARateNum / r.l112ARateDen : fallbackRates.ltcgPct,
        // No gain-weighted s.112 rate (no rated s.112 row) → null: a rate this
        // year cannot cite is never borrowed from the share schedule.
        ltcg112Rate: r.l112RateDen !== 0 ? r.l112RateNum / r.l112RateDen : null,
        ltcg112ALoss: r2(r.l112ALoss),
        ltcg112Loss: r2(r.l112Loss),
        // v4.9.0 D1 (audit M3) — `||` turned a year with NO 112A gain (0) into
        // the share schedule's ₹1.25 L and exempted a gold ETF's whole LTCG. 0
        // means "no exemption"; there is no fallback.
        ltcgExemption: r.exemption,
        notDeductedMtf: r2(r.notDeductedMtf),
        sttAddedBack: r2(r.sttAddedBack),
        blankReasons: [...r.blank],
        gainsByRate: {
          st: rateGains(r.gains.st),
          A: rateGains(r.gains.A),
          B: rateGains(r.gains.B),
        },
      };
    });
}

/** A bucket's gains per rate, highest rate first, rounded to the paisa. */
function rateGains(m: Map<number, number>): RateGain[] {
  return [...m.entries()].map(([ratePct, gain]) => ({ ratePct, gain: r2(gain) })).sort((a, b) => b.ratePct - a.ratePct);
}

/** The three buckets that carry a flat rate: s.111A, s.112A, s.112. */
type RatedBucket = "st" | "A" | "B";
/** One rate's share of a bucket's GAINS (loss rows excluded — MA-F1). */
export interface RateGain { ratePct: number; gain: number }


/** A representative date near the end of an FY, for rate lookups when no trade date applies. */
function fallbackDateForFy(fy: string): string {
  return `${fyYearStart(fy) + 1}-03-31`;
}

// ---------------------------------------------------------------------------
// IND-2 — same-FY set-off + carry-forward across FYs
// ---------------------------------------------------------------------------

export interface FyGrossGains {
  fy: string;
  // v4.5.0 — `stcg` and `ltcg` are GONE from this shape on purpose. One "STCG"
  // number merged a 111A gain (a flat concessional rate) with a slab-rate gain
  // and an s.50AA-deemed gain, and one "LTCG" merged a 112A gain with an s.112
  // gain that needs an indexed cost this release cannot compute. Removing them
  // makes every consumer fail to COMPILE until it says which it meant.
  /** s.111A / s.196 — concessional-rate short-term. May be negative. */
  stcg111A: number;
  /** Slab-rate short-term: an ordinary unit and every s.50AA-deemed gain. */
  stcgOther: number;
  /** s.112A / s.198 — including the exempt S.10(38) years, at a zero rate. */
  ltcg112A: number;
  /** s.112 / s.197 — a non-equity-oriented unit. */
  ltcg112: number;
  /** Gains whose head this journal cannot determine. Never merged into a total. */
  cgUndetermined: number;
  speculative: number; // may be negative
  nonSpeculative: number; // may be negative
  /** ₹ of MTF interest + pledge charges added back into the buckets above. */
  notDeductedMtf: number;
  /** ₹ of STT added back into the buckets above (proviso to S.48). */
  sttAddedBack: number;
  /** Why this FY can state NO capital-gains tax total. Empty ⇒ a total is stated. */
  blankReasons: string[];
  // Average rate over this FY's GAIN rows (loss rows never weigh in — MA-F1).
  // The tax total reads `gainsByRate`; this is the fallback for a hand-built row.
  stcgRate: number;
  /** Gain-weighted over BOTH long-term buckets — kept for display only; the tax
   *  total reads the two per-bucket rates below (v4.9.0 D1). */
  ltcgRate: number;
  /** v4.9.0 D1 — the s.112A / s.198 rate. Absent on a hand-built row → `ltcgRate`. */
  ltcg112ARate?: number;
  /** v4.9.0 D1 — the s.112 / s.197 rate; null when no rated s.112 row exists.
   *  Absent on a hand-built row → `ltcgRate`. */
  ltcg112Rate?: number | null;
  /** v4.9.0 D1 — the magnitude of the LOSS rows already netted into
   *  `ltcg112A` / `ltcg112`: such a loss may meet either bucket's gain, so the
   *  set-off re-separates it. Absent on a hand-built row → 0 (net buckets). */
  ltcg112ALoss?: number;
  ltcg112Loss?: number;
  /** v4.9.0 fix wave (MA-F1) — each rated bucket's GAINS per rate (s.111A
   *  `st`, s.112A `A`, s.112 `B`). The set-off taxes a bucket from these, not
   *  from a weighted rate. Absent on a hand-built row → the weighted rate. */
  gainsByRate?: Record<"st" | "A" | "B", RateGain[]>;
  /** The s.112A exemption THIS year can claim: 0 when it holds no 112A gain.
   *  Applied to the 112A bucket only, after set-off — never to an s.112 gain. */
  ltcgExemption: number;
}

/** One unabsorbed-loss vintage still available to set off in later years. */
export interface CarryForwardLot {
  bucket: LossBucket;
  fyIncurred: string;
  amount: number; // positive magnitude remaining
}

export interface FySetOffResult {
  fy: string;
  rates: CapitalGainsRates;
  /** The per-bucket gross figures this result was computed from — the page still
   *  shows every bucket even when the YEAR's total is blank (owner answer T3). */
  gross: FyGrossGains;
  // Taxable amount per bucket AFTER same-year set-off and brought-forward absorption.
  taxableStcg: number;
  taxableLtcg: number;
  taxableSpeculative: number; // business income, taxed at slab rate — no rate applied here
  taxableNonSpeculative: number; // business income, taxed at slab rate — no rate applied here
  /**
   * STCG + LTCG(after exemption) tax only — business income is slab-rate, not
   * computed here. **null** whenever the year holds a slab-rate bucket, an
   * undetermined head, or an s.112 cell whose indexed figure this release cannot
   * compute: the per-bucket AMOUNTS still show, but a total would be a figure the
   * app has not derived (invariant 6). `taxDueBlankReasons` names every input.
   */
  taxDue: number | null;
  /** Why `taxDue` is null. Empty when it is a number. */
  taxDueBlankReasons: string[];
  /** Losses generated (or still unabsorbed) this FY, to carry out — under the
   *  DEFAULT set-off order. When `carryForwardBlankReason` is set the true
   *  figure depends on the taxpayer's choice: render it blank, never this. */
  newCarryForward: CarryForwardLot[];
  /** v4.9.0 D2 — each distinct outcome when a loss had more than one lawful
   *  target (empty otherwise). `taxDue` is null whenever this has ≥ 2 entries. */
  taxDueAlternatives: SetOffAlternative[];
  /** v4.9.0 D2 — non-null when this FY's carry-out (or an earlier FY's, which
   *  it inherits) depends on a set-off choice: the carry-forward is BLANK. */
  carryForwardBlankReason: string | null;
  usedCarryForward: { bucket: LossBucket; fyIncurred: string; amount: number }[]; // brought-forward lots consumed this FY
}

const CARRY_WINDOW: Record<LossBucket, number> = { speculative: 4, nonSpeculative: 8, stcl: 8, ltcl: 8 };

function fyYearStart(fy: string): number {
  return Number(fy.slice(0, 4));
}

/** Drop lots whose carry-forward window has expired by the given FY. */
function pruneExpired(lots: CarryForwardLot[], asOfFy: string): CarryForwardLot[] {
  const asOfYear = fyYearStart(asOfFy);
  return lots.filter((l) => asOfYear - fyYearStart(l.fyIncurred) <= CARRY_WINDOW[l.bucket]);
}

/**
 * The LAST FY in which a loss vintage can still be set off — it expires AFTER
 * this FY. Mirrors pruneExpired exactly (a lot survives while
 * fyStart(asOf) − fyStart(incurred) <= window), so the two can never disagree;
 * tests/loss-ledger.test.ts pins the agreement in both directions.
 */
export function lossExpiryFy(bucket: LossBucket, fyIncurred: string): string {
  const y = fyYearStart(fyIncurred) + CARRY_WINDOW[bucket];
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

/** A capital-gains target a loss may meet: short-term, s.112A or s.112. */
type CgTarget = "st" | "A" | "B";
/** One lawful allocation of the losses that have more than one target. */
interface SetOffOrder {
  /** The order this year's net business (F&O) loss meets the capital-gains targets (s.71). */
  fno: CgTarget[];
  /** Which long-term bucket a capital loss meets first when both hold a gain (s.70). */
  ltFirst: "A" | "B";
  /** MA-F1 — inside ONE bucket holding gains at two rates (FY 2024-25), which
   *  rate's gains a reduction meets first. */
  rateFirst: "high" | "low";
}
const DEFAULT_ORDER: SetOffOrder = { fno: ["st", "A", "B"], ltFirst: "A", rateFirst: "high" };
const permutations = <T,>(xs: T[]): T[][] =>
  xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
const allOrders = (rates: readonly ("high" | "low")[]): SetOffOrder[] =>
  permutations<CgTarget>(["st", "A", "B"]).flatMap((fno) =>
    (["A", "B"] as const).flatMap((ltFirst) => rates.map((rateFirst) => ({ fno, ltFirst, rateFirst }))),
  );
/** The text ruling F2 gives a rate fork (MA-F1). */
const RATE_FORK_REASON = "how the reduction splits between the pre- and post-23-Jul-2024 rates is yours, in the return";
const TARGET_NAME: Record<CgTarget, string> = { st: "short-term gains", A: "S.112A gains", B: "S.112 gains" };

/** One alternative result when a loss has more than one lawful target. */
export interface SetOffAlternative {
  label: string;
  taxDue: number | null;
  newCarryForward: CarryForwardLot[];
}

/**
 * Process one FY: same-year intra/inter-head set-off per sections 70/71, then
 * absorb still-available brought-forward losses (oldest vintage first, since it
 * expires soonest), then emit whatever remains as new carry-forward lots.
 *
 * v4.9.0 D2 (owner ruling F2) — where a loss has MORE THAN ONE lawful target
 * and the choices differ in tax or carry-out, the year states no total: `taxDue`
 * is null and `taxDueAlternatives` lists each distinct outcome. Where the
 * carry-outs differ too, `carryForwardBlankReason` says so and
 * `computeTaxTimeline` blanks every later year. The ITR-3 validation rules for
 * AY 2026-27 (CYLA 550-583, BFLA 584-606) fix the schedule sums, not the order.
 */
export function computeFySetOff(
  gross: FyGrossGains,
  broughtForward: CarryForwardLot[],
): FySetOffResult {
  const base = settleFy(gross, broughtForward, DEFAULT_ORDER);
  const none = { ...base.result, taxDueAlternatives: [], carryForwardBlankReason: null };
  // MA-F1 — a rate fork can arise under ANY lawful head allocation (it never
  // depends on the rate order itself, which moves the tax and nothing else).
  const rateForked = base.rateForked
    || (base.forks.length > 0 && allOrders(["high"]).some((o) => settleFy(gross, broughtForward, o).rateForked));
  if (base.forks.length === 0 && !rateForked) return none;
  const fnoForked = base.forks.some((f) => f.includes("F&O"));
  const capForked = base.forks.some((f) => !f.includes("F&O"));
  const seen = new Map<string, SetOffAlternative>();
  const orders = base.forks.length === 0
    ? (["high", "low"] as const).map((rateFirst) => ({ ...DEFAULT_ORDER, rateFirst }))
    : allOrders(rateForked ? ["high", "low"] : ["high"]);
  for (const order of orders) {
    const r = settleFy(gross, broughtForward, order).result;
    const key = `${r.taxDue}|${JSON.stringify(r.newCarryForward)}`;
    if (!seen.has(key)) {
      // Name only the choices this year actually has.
      const parts = [
        fnoForked ? `F&O loss against ${order.fno.map((t) => TARGET_NAME[t]).join(", then ")}` : "",
        capForked ? `capital losses against ${TARGET_NAME[order.ltFirst]} first` : "",
        rateForked ? `reductions against the ${order.rateFirst === "high" ? "higher" : "lower"} rate's gains first` : "",
      ].filter(Boolean);
      seen.set(key, {
        label: parts.join("; "),
        taxDue: r.taxDue,
        newCarryForward: r.newCarryForward,
      });
    }
  }
  // Every lawful choice gives the same tax AND carry-out: not a fork.
  if (seen.size <= 1) return none;
  const alternatives = [...seen.values()];
  const money = (n: number | null) => (n == null ? "no total" : `₹${n.toLocaleString("en-IN")}`);
  const carryDiffers = new Set(alternatives.map((a) => JSON.stringify(a.newCarryForward))).size > 1;
  const listed = `No total is stated; the alternatives are: ${alternatives.map((a) => `${a.label} → ${money(a.taxDue)}`).join(" · ")}.`;
  const headFork = base.forks.length > 0
    ? `${base.forks.join("; ")} could be set off against more than one capital-gains head, and the choice — yours, in the return — changes the tax.`
    : "";
  const rateFork = rateForked
    ? `the year's gains sit at two rates and something reduces them: ${RATE_FORK_REASON}, and it changes the tax.`
    : "";
  return {
    ...base.result,
    taxDue: null,
    taxDueBlankReasons: [
      ...base.result.taxDueBlankReasons,
      `FY ${gross.fy}: ${[headFork, rateFork].filter(Boolean).join(" Also, ")} ${listed}`,
    ],
    taxDueAlternatives: alternatives,
    carryForwardBlankReason: carryDiffers
      ? `FY ${gross.fy}: the losses carried out of this year depend on which set-off you choose, so no carry-forward is stated for it or for any later year.`
      : null,
  };
}

function settleFy(
  gross: FyGrossGains,
  broughtForward: CarryForwardLot[],
  order: SetOffOrder,
): { result: Omit<FySetOffResult, "taxDueAlternatives" | "carryForwardBlankReason">; forks: string[]; rateForked: boolean } {
  // Gain-weighted rates from the FY aggregation — the fallback for a hand-built
  // row without `gainsByRate`. Exemption is the single FY-level annual threshold.
  const fallback = capitalGainsRatesFor(`${fyYearStart(gross.fy) + 1}-03-31`);
  const rates: CapitalGainsRates = {
    stcgPct: gross.stcgRate,
    // The 112A rate — the bucket the exemption belongs to (v4.9.0 D1).
    ltcgPct: gross.ltcg112ARate ?? gross.ltcgRate,
    ltcgExemption: gross.ltcgExemption,
    stcgBlank: fallback.stcgBlank,
    ltcgBlank: fallback.ltcgBlank,
  };
  // Clone every lot before absorb() mutates .amount — broughtForward's elements may be
  // the SAME object references stored in a previous FY's returned newCarryForward (via
  // computeTaxTimeline's carry-forward chaining), so mutating in place would silently
  // corrupt an already-returned prior result.
  const bf = pruneExpired(broughtForward, gross.fy).map((l) => ({ ...l })).sort((a, b) => a.fyIncurred.localeCompare(b.fyIncurred));
  const usedCarryForward: FySetOffResult["usedCarryForward"] = [];

  // ---- Same-year set-off (sections 70/71) ----
  // STCL → STCG then LTCG. LTCL → LTCG only. These interact, so compute together.
  // The SET-OFF itself runs on aggregate short-term and long-term capital gains,
  // because that is what sections 70/71 do: a short-term capital LOSS meets any
  // short-term capital gain, concessional or slab. What is UNVERIFIED — and what
  // the owner ruled (T3, 2026-09-22) must therefore produce NO total — is the
  // ORDER in which a loss is allotted BETWEEN the 111A and slab buckets, which
  // changes the tax but never the taxable amount. ITR-2 Schedule CG validation
  // rule 164 does NOT settle it (read 2026-12-09: a Sch CG sum check); the
  // AY 2026-27 CYLA/BFLA rules fix the schedule sums, not the order.
  // `cgUndetermined` is deliberately OUTSIDE both totals: a gain whose head is
  // unknown cannot be known to be short- or long-term either.
  let stcg = r2(gross.stcg111A + gross.stcgOther);
  // v4.9.0 D1 — the long-term side is TWO buckets, never one merged figure:
  // s.112A (exemption, its own rate) and s.112 (no exemption, its own rate).
  // The buckets' GAINS; their own loss rows are re-separated and set off below.
  const ltLossA = gross.ltcg112ALoss ?? 0;
  const ltLossB = gross.ltcg112Loss ?? 0;
  let ltA = gross.ltcg112A + ltLossA;
  let ltB = gross.ltcg112 + ltLossB;
  // s.70(3): a long-term loss in one bucket meets the other bucket's gain —
  // ONE lawful target, so no choice arises.
  if (ltA < 0 && ltB > 0) { const m = Math.min(-ltA, ltB); ltA += m; ltB -= m; }
  else if (ltB < 0 && ltA > 0) { const m = Math.min(-ltB, ltA); ltB += m; ltA -= m; }
  /** Losses that could meet BOTH a 112A and an s.112 gain: the allocation is
   *  the taxpayer's (it moves the tax, never the taxable amount), so the year
   *  states no total (owner ruling F2: blank, never a guessed order). */
  const forks = new Set<string>();
  /** Apply `amount` of loss to the long-term gains; returns what is left. */
  function meetLt(amount: number, source: string): number {
    if (amount <= 0) return amount;
    if (ltA > 0 && ltB > 0) forks.add(source);
    let left = amount;
    for (const t of order.ltFirst === "A" ? ["A", "B"] : ["B", "A"]) left = meetTarget(t as CgTarget, left);
    return left;
  }
  /** Apply `amount` of loss to ONE capital-gains target; returns what is left. */
  function meetTarget(t: CgTarget, amount: number): number {
    const gain = Math.max(0, t === "st" ? stcg : t === "A" ? ltA : ltB);
    const used = Math.min(amount, gain);
    if (t === "st") stcg -= used;
    else if (t === "A") ltA -= used;
    else ltB -= used;
    return amount - used;
  }
  // This year's long-term loss rows meet the long-term gains (either bucket);
  // what is left is a net LTCL, kept negative so it carries forward as "ltcl".
  const ltLossLeft = meetLt(ltLossA + ltLossB, "a long-term capital loss of this year");
  if (ltLossLeft > 0) ltA -= ltLossLeft;
  if (stcg < 0) {
    // remaining STCL (still negative) carries forward as "stcl"
    stcg = -meetLt(-stcg, "a short-term capital loss of this year");
  }

  // Speculative: strictly isolated — a same-year loss here can ONLY be reduced by
  // brought-forward speculative losses being used against a same-year GAIN (i.e. if
  // gross.speculative is a gain, absorb brought-forward speculative losses into it).
  let speculative = gross.speculative;

  // Non-speculative (F&O) — v4.9.0 D2 (audit M2). s.70(1) first: the loss
  // meets the SAME head's speculative profit (both are business income; only
  // s.73 restricts a speculative LOSS). Only the business head's NET loss then
  // reaches capital gains under s.71(2) — never salary (not modelled here).
  let nonSpeculative = gross.nonSpeculative;
  if (nonSpeculative < 0) {
    let loss = -nonSpeculative;
    const vsSpeculative = Math.min(loss, Math.max(0, speculative));
    speculative -= vsSpeculative;
    loss -= vsSpeculative;
    // More than one capital-gains target holding a gain = a choice (F2).
    const targets = (["st", "A", "B"] as const).filter((t) => (t === "st" ? stcg : t === "A" ? ltA : ltB) > 0);
    if (loss > 0 && targets.length > 1) forks.add("this year's net F&O (non-speculative business) loss");
    for (const t of order.fno) loss = meetTarget(t, loss);
    nonSpeculative = -loss;
  }

  // ---- Absorb brought-forward losses against this year's remaining gains ----
  function absorb(bucket: LossBucket, gain: number): number {
    let remaining = gain;
    for (const lot of bf) {
      if (lot.bucket !== bucket || remaining <= 0 || lot.amount <= 0) continue;
      const use = Math.min(lot.amount, remaining);
      if (use <= 0) continue;
      lot.amount -= use;
      remaining -= use;
      usedCarryForward.push({ bucket, fyIncurred: lot.fyIncurred, amount: rupee(use) });
    }
    return remaining;
  }
  // Order matches how the same-year set-off resolved: stcl b/f -> stcg then ltcg;
  // ltcl b/f -> ltcg only; speculative b/f -> speculative gain ONLY (S.73);
  // nonSpeculative b/f -> any BUSINESS income — non-speculative first, then
  // speculative (S.72(1): a carried-forward business loss meets profits of any
  // business; only the speculative→non-speculative direction is barred).
  /** A brought-forward lot against the two long-term buckets (same fork rule). */
  function absorbLt(bucket: LossBucket) {
    const gains = Math.max(0, ltA) + Math.max(0, ltB);
    if (gains <= 0) return;
    const used = gains - absorb(bucket, gains);
    if (used > 0) meetLt(used, `a brought-forward ${bucket === "ltcl" ? "long" : "short"}-term capital loss`);
  }
  if (stcg > 0) stcg = absorb("stcl", stcg);
  absorbLt("ltcl");
  absorbLt("stcl"); // remaining b/f STCL can still reach LTCG
  if (speculative > 0) speculative = absorb("speculative", speculative);
  if (nonSpeculative > 0) nonSpeculative = absorb("nonSpeculative", nonSpeculative);
  if (speculative > 0) speculative = absorb("nonSpeculative", speculative);

  // ---- New carry-forward: unabsorbed b/f lots + any new loss generated this FY ----
  const newCarryForward: CarryForwardLot[] = bf.filter((l) => l.amount > 0.5).map((l) => ({ ...l, amount: rupee(l.amount) }));
  if (stcg < 0) newCarryForward.push({ bucket: "stcl", fyIncurred: gross.fy, amount: rupee(-stcg) });
  const ltcl = -(Math.min(0, ltA) + Math.min(0, ltB));
  if (ltcl > 0) newCarryForward.push({ bucket: "ltcl", fyIncurred: gross.fy, amount: rupee(ltcl) });
  if (speculative < 0) newCarryForward.push({ bucket: "speculative", fyIncurred: gross.fy, amount: rupee(-speculative) });
  if (nonSpeculative < 0) newCarryForward.push({ bucket: "nonSpeculative", fyIncurred: gross.fy, amount: rupee(-nonSpeculative) });

  const taxableStcg = Math.max(0, stcg);
  const taxable112A = Math.max(0, ltA);
  const taxable112 = Math.max(0, ltB);
  const taxableLtcgGross = taxable112A + taxable112;
  // The exemption meets the 112A bucket only, AFTER set-off (s.112A(2)).
  const taxable112AAfterExemption = Math.max(0, taxable112A - rates.ltcgExemption);
  // Per-bucket rates; a hand-built row without them reads the blended `ltcgRate`.
  const rate112A = gross.ltcg112ARate ?? gross.ltcgRate;
  const rate112 = gross.ltcg112Rate === undefined ? gross.ltcgRate : gross.ltcg112Rate;

  // ---- Can this year state a capital-gains TAX total at all? ----
  // `?? []` is a runtime belt over the type's braces: `blankReasons` is
  // REQUIRED on FyGrossGains and tsc enforces it at every call site, but this
  // function is also handed objects built by hand in tests and by
  // `lib/queries/bf-losses.ts`, and a missing array must not throw inside a
  // tax computation.
  const taxDueBlankReasons: string[] = [...(gross.blankReasons ?? [])];
  if (gross.stcgOther !== 0) {
    taxDueBlankReasons.push(
      `FY ${gross.fy} holds ₹${rupee(Math.abs(gross.stcgOther)).toLocaleString("en-IN")} of SLAB-rate short-term capital gain (an ordinary unit, or one deemed short-term by S.50AA). It is taxed at your personal slab rate, which this journal does not know, and the ORDER in which a loss is set off between the slab and S.111A buckets is not settled here — so no capital-gains total is stated for the year. The per-bucket amounts above are complete.`,
    );
  }
  if (gross.cgUndetermined !== 0) {
    taxDueBlankReasons.push(
      `FY ${gross.fy} holds ₹${rupee(Math.abs(gross.cgUndetermined)).toLocaleString("en-IN")} of realised gain whose capital-gains head this journal cannot determine. Fix the symbols or ISINs Data Quality names, and the year computes.`,
    );
  }

  if (taxable112 > 0 && rate112 == null && taxDueBlankReasons.length === 0) {
    taxDueBlankReasons.push(`FY ${gross.fy} holds an S.112 long-term gain whose rate this release cannot cite.`);
  }

  // MA-F1 — each bucket is taxed from its GAINS per rate. R = Σ gains − the
  // bucket's post-set-off taxable (for 112A, after the exemption) is everything
  // that reduced it: this year's losses, b/f losses, the F&O loss, the
  // exemption. Gains at ONE rate → taxable × that rate. Several rates and R = 0
  // → each gain at its own rate. Several and R > 0 → which rate's gains R met
  // is the taxpayer's (F2): the order decides, and the caller forks on it.
  let rateForked = false;
  function bucketTax(rows: RateGain[] | undefined, taxable: number, fallbackRate: number): number {
    const held = (rows ?? []).filter((r) => r.gain > 0);
    if (held.length === 0) return taxable * fallbackRate;
    if (held.length === 1) return taxable * held[0].ratePct;
    let reduction = held.reduce((s, r) => s + r.gain, 0) - taxable;
    if (reduction <= 0.005) return held.reduce((s, r) => s + r.gain * r.ratePct, 0);
    rateForked = true;
    const ordered = [...held].sort((a, b) => (order.rateFirst === "high" ? b.ratePct - a.ratePct : a.ratePct - b.ratePct));
    let tax = 0;
    for (const r of ordered) {
      const cut = Math.min(r.gain, reduction);
      reduction -= cut;
      tax += (r.gain - cut) * r.ratePct;
    }
    return tax;
  }
  const byRate = gross.gainsByRate;
  const taxStcg = bucketTax(byRate?.st, taxableStcg, rates.stcgPct);
  const tax112A = bucketTax(byRate?.A, taxable112AAfterExemption, rate112A);
  const tax112 = bucketTax(byRate?.B, taxable112, rate112 ?? 0);

  const taxDue = taxDueBlankReasons.length > 0
    ? null
    : rupee(taxStcg + tax112A + tax112);

  return {
    result: {
      fy: gross.fy,
      rates,
      gross,
      taxableStcg: rupee(taxableStcg),
      taxableLtcg: rupee(taxableLtcgGross), // both buckets, pre-exemption, for display; taxDue nets the 112A exemption
      taxableSpeculative: rupee(Math.max(0, speculative)),
      taxableNonSpeculative: rupee(Math.max(0, nonSpeculative)),
      taxDue,
      taxDueBlankReasons,
      newCarryForward,
      usedCarryForward,
    },
    forks: [...forks],
    // A rate fork only matters when the year states a total at all.
    rateForked: rateForked && taxDueBlankReasons.length === 0,
  };
}

/**
 * Chain computeFySetOff across FYs in chronological order, carrying losses forward.
 *
 * @param seed pre-journal loss vintages (e.g. losses incurred before the first
 * journalled FY, entered by hand). They enter the first FY exactly as brought-
 * forward lots: computeFySetOff prunes expired vintages on entry (8y capital/
 * non-spec, 4y speculative — a seed whose window closed before the first FY is
 * never applied) and absorbs the rest oldest-first under the usual set-off
 * rules. Defaults to [] so existing callers are byte-identical.
 */
export function computeTaxTimeline(byFy: FyGrossGains[], seed: CarryForwardLot[] = []): FySetOffResult[] {
  const sorted = [...byFy].sort((a, b) => a.fy.localeCompare(b.fy));
  const results: FySetOffResult[] = [];
  let carry: CarryForwardLot[] = seed;
  /** v4.9.0 D2 — the first FY whose carry-out forked; every later year blanks. */
  let forkedFy: string | null = null;
  for (const fy of sorted) {
    let res = computeFySetOff(fy, carry);
    if (forkedFy != null) {
      const why = `The losses brought into FY ${res.fy} depend on the set-off choice made in FY ${forkedFy}, so no total is stated.`;
      res = {
        ...res,
        taxDue: null,
        taxDueBlankReasons: [...res.taxDueBlankReasons, why],
        carryForwardBlankReason: res.carryForwardBlankReason ?? why,
      };
    } else if (res.carryForwardBlankReason != null) {
      forkedFy = res.fy;
    }
    results.push(res);
    carry = res.newCarryForward;
  }
  return results;
}
