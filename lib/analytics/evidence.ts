/**
 * EVIDENCE ON A KPI — the interval a headline estimate deserves (v4.9.0 W2 FE-07).
 *
 * ZERO DB and ZERO React imports (invariant 2); pure functions over plain rows.
 *
 * ── Why not plain Wilson / plain t ─────────────────────────────────────────
 *
 * `lib/analytics/inference.ts` treats every trade as an independent draw. Trades
 * of one trader are not: ten trades taken in one session share that session's
 * market, mood and size, so they move together. Forty trades over three days are
 * closer to three observations than to forty, and an interval that counts forty
 * is far too narrow — it claims a precision the book does not have.
 *
 * So trades are CLUSTERED by their IST entry session (the earlier of the row's
 * two dates on a closed row: a long opens on its buy, a short on its sale — the
 * same reading `lib/domain/side.ts` gives a flat row with two dates):
 *
 *  - a MEAN (expectancy, average P&L) uses the cluster-robust (CR1, ratio
 *    estimator) variance  V = G/(G-1) · Σ_g (Σ_{i∈g} (y_i − ȳ))² / n²
 *    and a Student-t quantile on G − 1 degrees of freedom;
 *  - a RATE (win rate) uses Wilson on an EFFECTIVE n: n_eff = n / deff, where the
 *    design effect deff = V_cluster / (p(1−p)/n), FLOORED at 1 — a chip is never
 *    narrower than the plain Wilson interval (negative within-day correlation is
 *    not evidence we will bank).
 *  - G < 10 sessions → NO chip ("too few days"): with under ten clusters the
 *    variance estimate itself is unreliable, and no interval is better than a
 *    confident wrong one.
 *  - a priced closed row with NO usable date cannot be placed in a session; it is
 *    neither dropped (the chip would then describe a different number than the
 *    card) nor made its own cluster (that invents independence). The chip is
 *    withheld and the reason counts them.
 *
 * Population = exactly `computeKpis`'s ratio population (lib/analytics/metrics.ts):
 * closed AND `edgeMeasurable`. A success is netPnl > 0; a zero-P&L row stays in
 * the denominator. So the chip's point IS the card's number.
 *
 * Grade: a mean's interval either sits wholly above 0, wholly below 0, or spans
 * it. A win rate has no natural null (a 40% rate with 2:1 winners is an edge), so
 * it carries no grade — never an invented 50%. The Clinic's "established" (which
 * carries an imperative) is never emitted here.
 *
 * Every field is finite or null — NaN and Infinity do not survive JSON, and a
 * chip crosses the RSC boundary.
 *
 * W3 FE-13's day-clustered bootstrap lives in this module too (one home).
 */

import { tQuantile95, wilsonInterval } from "./inference";
import { studentTCdf } from "./edge-clinic-stats";
import { mulberry32 } from "./monte-carlo";
import { edgeMeasurable, type AnalyticsTrade } from "./metrics";
import { normalizeDate } from "@/lib/domain/trading-day";

/** Under this many entry sessions there is no chip. */
export const EVIDENCE_MIN_CLUSTERS = 10;

/** A mean interval's position against zero; null on a rate. */
export type EvidenceChipGrade = "above-zero" | "below-zero" | "spans-zero";

/** Serialisable — crosses the RSC boundary onto `KpiCard`. */
export interface KpiEvidence {
  /** 95% bounds, in the KPI's own unit (rupees, or a 0–1 rate). */
  lo: number;
  hi: number;
  grade: EvidenceChipGrade | null;
  /** Trades in the population. */
  n: number;
  /** Distinct entry sessions. */
  clusters: number;
  /** "rate" → bounds are a 0–1 share; "mean" → rupees per trade. */
  kind: "rate" | "mean";
}

/** Why there is no chip — carried instead of NaN bounds. */
export type NoEvidence =
  | { none: "too-few-days"; n: number; clusters: number }
  | { none: "undated"; n: number; undated: number }
  | { none: "no-trades" };

export type EvidenceResult = KpiEvidence | NoEvidence;

export const isEvidence = (e: EvidenceResult | null | undefined): e is KpiEvidence =>
  e != null && !("none" in e);

/** One observation and the session it belongs to. */
export interface ClusteredValue {
  value: number;
  cluster: string;
}

/** The IST entry session of a CLOSED row: the earlier of its two stated days. */
export function entrySessionOf(t: Pick<AnalyticsTrade, "buyDate" | "sellDate">): string | null {
  const days = [normalizeDate(t.buyDate), normalizeDate(t.sellDate)].filter((d): d is string => d != null);
  if (days.length === 0) return null;
  days.sort();
  return days[0];
}

function groupSums(obs: readonly ClusteredValue[], mean: number): Map<string, number> {
  const g = new Map<string, number>();
  for (const o of obs) g.set(o.cluster, (g.get(o.cluster) ?? 0) + (o.value - mean));
  return g;
}

/** CR1 variance of the sample mean under clustering. Needs G ≥ 2. */
export function clusterRobustVarianceOfMean(obs: readonly ClusteredValue[]): { mean: number; variance: number; clusters: number } {
  const n = obs.length;
  const mean = obs.reduce((s, o) => s + o.value, 0) / n;
  const sums = groupSums(obs, mean);
  const G = sums.size;
  let ss = 0;
  for (const v of sums.values()) ss += v * v;
  const variance = G < 2 ? Number.NaN : ((G / (G - 1)) * ss) / (n * n);
  return { mean, variance, clusters: G };
}

function gradeOf(lo: number, hi: number): EvidenceChipGrade {
  if (lo > 0) return "above-zero";
  if (hi < 0) return "below-zero";
  return "spans-zero";
}

/** Cluster-robust 95% interval for a mean; no chip under EVIDENCE_MIN_CLUSTERS sessions. */
export function clusteredMeanEvidence(obs: readonly ClusteredValue[]): EvidenceResult {
  const n = obs.length;
  if (n === 0) return { none: "no-trades" };
  const { mean, variance, clusters } = clusterRobustVarianceOfMean(obs);
  if (clusters < EVIDENCE_MIN_CLUSTERS) return { none: "too-few-days", n, clusters };
  const half = tQuantile95(clusters - 1) * Math.sqrt(variance);
  const lo = mean - half;
  const hi = mean + half;
  return { lo, hi, grade: gradeOf(lo, hi), n, clusters, kind: "mean" };
}

/** Design-effect-adjusted Wilson 95% interval for a rate; no chip under EVIDENCE_MIN_CLUSTERS sessions. */
export function clusteredRateEvidence(obs: readonly { success: boolean; cluster: string }[]): EvidenceResult {
  const n = obs.length;
  if (n === 0) return { none: "no-trades" };
  const asValues = obs.map((o) => ({ value: o.success ? 1 : 0, cluster: o.cluster }));
  const { mean: p, variance, clusters } = clusterRobustVarianceOfMean(asValues);
  if (clusters < EVIDENCE_MIN_CLUSTERS) return { none: "too-few-days", n, clusters };
  const iid = (p * (1 - p)) / n;
  // p = 0 or 1: no binomial variance to inflate — Wilson on n itself.
  const deff = iid > 0 ? Math.max(1, variance / iid) : 1;
  const nEff = n / deff;
  const w = wilsonInterval(p * nEff, nEff);
  return { lo: w.lo, hi: w.hi, grade: null, n, clusters, kind: "rate" };
}

/** The three estimated KPIs' chips, over the SAME rows the KPI band reads. */
export interface KpiEvidenceSet {
  winRate: EvidenceResult;
  /** Expectancy = average net P&L per priced closed trade (one estimate, two cards). */
  expectancy: EvidenceResult;
}

export function kpiEvidence(trades: readonly AnalyticsTrade[]): KpiEvidenceSet {
  const pop = trades.filter((t) => !t.isOpen && edgeMeasurable(t));
  if (pop.length === 0) return { winRate: { none: "no-trades" }, expectancy: { none: "no-trades" } };
  const sessions = pop.map(entrySessionOf);
  const undated = sessions.filter((s) => s == null).length;
  if (undated > 0) {
    const none: NoEvidence = { none: "undated", n: pop.length, undated };
    return { winRate: none, expectancy: none };
  }
  const cl = sessions as string[];
  return {
    winRate: clusteredRateEvidence(pop.map((t, i) => ({ success: t.netPnl > 0, cluster: cl[i] }))),
    expectancy: clusteredMeanEvidence(pop.map((t, i) => ({ value: t.netPnl, cluster: cl[i] }))),
  };
}

// ── W3 FE-13: the day-clustered bootstrap (the Edge Clinic's intervals) ─────
//
// The Clinic graded every cell with an iid t-interval and p (and a two-sample
// iid bootstrap for gaps / the hold ratio) — forty trades over three sessions
// counted as forty draws. Here the SESSIONS are resampled (with replacement, all
// of a session's trades together), so the spread of the statistic is the spread
// a new set of days would show. CI and p come from the SAME procedure: the
// bootstrap standard error with a Student-t on G − 1 degrees of freedom, so the
// interval excludes 0 exactly when p < 1 − conf. (A percentile p over 2,000
// resamples bottoms out at 1/2001 ≈ 0.0005, which no cell could ever take past
// Benjamini–Yekutieli at the Clinic's m — the SE form has no such floor.)

export interface ClusterBootstrapOptions {
  resamples?: number;
  seed?: number;
}

export const CLUSTER_BOOTSTRAP_DEFAULTS = { resamples: 2000, seed: 20261210 } as const;

export interface ClusterBootstrapResult {
  /** The statistic on the observed sample. */
  point: number;
  /** 95% bounds: point ± t(G−1)·SE; NaN when there is no spread to read. */
  lo: number;
  hi: number;
  /** Two-sided p against 0, from the same SE and t; NaN when SE is 0 or not finite. */
  p: number;
  /** Bootstrap standard error of the statistic. */
  se: number;
  /** Observations, and distinct sessions. */
  n: number;
  clusters: number;
  /**
   * Effective n = n / deff, deff = SE² ÷ the iid variance of the statistic
   * (`iidVariance`), floored at 1 — never more than n. Null when the caller gives
   * no iid variance.
   */
  nEff: number | null;
}

/**
 * Day-clustered bootstrap of `stat` over `obs`: the distinct `cluster` values
 * (IST entry sessions) are resampled with replacement and every observation of a
 * drawn session comes along. A resample on which `stat` is NaN (an arm left
 * empty) is skipped. Deterministic for a fixed seed. G < 2 sessions → NaN bounds.
 */
export function clusterBootstrap<O extends { cluster: string }>(
  obs: readonly O[],
  stat: (sample: readonly O[]) => number,
  opts: ClusterBootstrapOptions & { iidVariance?: number | null } = {},
): ClusterBootstrapResult {
  const { resamples, seed } = { ...CLUSTER_BOOTSTRAP_DEFAULTS, ...opts };
  const groups = new Map<string, O[]>();
  for (const o of obs) {
    const g = groups.get(o.cluster);
    if (g) g.push(o);
    else groups.set(o.cluster, [o]);
  }
  const keys = [...groups.keys()].sort();
  const G = keys.length;
  const n = obs.length;
  const point = n > 0 ? stat(obs) : Number.NaN;
  const empty = { point, lo: Number.NaN, hi: Number.NaN, p: Number.NaN, se: Number.NaN, n, clusters: G, nEff: null };
  if (G < 2 || !Number.isFinite(point)) return empty;
  const rnd = mulberry32(seed);
  const stats: number[] = [];
  const buf: O[] = [];
  for (let r = 0; r < resamples; r++) {
    buf.length = 0;
    for (let i = 0; i < G; i++) for (const o of groups.get(keys[Math.floor(rnd() * G)])!) buf.push(o);
    const s = stat(buf);
    if (Number.isFinite(s)) stats.push(s);
  }
  if (stats.length < 2) return empty;
  const m = stats.reduce((a, b) => a + b, 0) / stats.length;
  const se = Math.sqrt(stats.reduce((a, b) => a + (b - m) * (b - m), 0) / (stats.length - 1));
  const iid = opts.iidVariance;
  const nEff = iid != null && iid > 0 && se > 0 ? n / Math.max(1, (se * se) / iid) : null;
  // Every resample gives the same value (e.g. a constant size): a point interval,
  // and no p — a zero SE is not infinite certainty.
  if (se === 0) return { point, lo: point, hi: point, p: Number.NaN, se, n, clusters: G, nEff };
  if (!Number.isFinite(se)) return { ...empty, se, nEff };
  const half = tQuantile95(G - 1) * se;
  const tStat = point / se;
  const p = Math.min(1, 2 * (1 - studentTCdf(Math.abs(tStat), G - 1)));
  return { point, lo: point - half, hi: point + half, p, se, n, clusters: G, nEff };
}

/**
 * Every pairwise GAP between k arms (e.g. session buckets) from ONE shared
 * day-clustered resample (LB-19): each draw resamples the days once and every
 * pair's mean difference is read off it, so k(k−1)/2 pairs cost one bootstrap,
 * not one each (measured: 15 + 15 pairs over 1,340 trades went 298 ms → see
 * DECISIONS). Same procedure as `clusterBootstrap`: SE of the draws, Student-t
 * on (days holding either arm − 1). `perDay[d].sums[a]` / `.counts[a]` are arm
 * a's P&L sum and trade count on day d. Result `[i][j]` (i < j) is arm j − arm i.
 */
export function clusterBootstrapPairGaps(
  perDay: readonly { sums: readonly number[]; counts: readonly number[] }[],
  k: number,
  opts: ClusterBootstrapOptions = {},
): (ClusterBootstrapResult | null)[][] {
  const { resamples, seed } = { ...CLUSTER_BOOTSTRAP_DEFAULTS, ...opts };
  const G = perDay.length;
  const totS = new Array<number>(k).fill(0), totN = new Array<number>(k).fill(0);
  for (const d of perDay) for (let a = 0; a < k; a++) { totS[a] += d.sums[a]; totN[a] += d.counts[a]; }
  const out: (ClusterBootstrapResult | null)[][] = Array.from({ length: k }, () => new Array(k).fill(null));
  const rnd = mulberry32(seed);
  const draws: Float64Array[] = Array.from({ length: k }, () => new Float64Array(resamples).fill(Number.NaN));
  const s = new Array<number>(k), c = new Array<number>(k);
  // Under two days there is nothing to resample: every pair gets NaN bounds (below).
  for (let r = 0; G >= 2 && r < resamples; r++) {
    s.fill(0); c.fill(0);
    for (let g = 0; g < G; g++) {
      const d = perDay[Math.floor(rnd() * G)];
      for (let a = 0; a < k; a++) { s[a] += d.sums[a]; c[a] += d.counts[a]; }
    }
    for (let a = 0; a < k; a++) draws[a][r] = c[a] ? s[a] / c[a] : Number.NaN;
  }
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const point = totS[j] / totN[j] - totS[i] / totN[i];
      const days = perDay.filter((d) => d.counts[i] > 0 || d.counts[j] > 0).length;
      const n = totN[i] + totN[j];
      let m = 0, kept = 0;
      for (let r = 0; r < resamples; r++) {
        const x = draws[j][r] - draws[i][r];
        if (Number.isFinite(x)) { m += x; kept++; }
      }
      const empty = { point, lo: Number.NaN, hi: Number.NaN, p: Number.NaN, se: Number.NaN, n, clusters: days, nEff: null };
      if (kept < 2 || days < 2 || !Number.isFinite(point)) { out[i][j] = empty; continue; }
      m /= kept;
      let ss = 0;
      for (let r = 0; r < resamples; r++) {
        const x = draws[j][r] - draws[i][r];
        if (Number.isFinite(x)) ss += (x - m) * (x - m);
      }
      const se = Math.sqrt(ss / (kept - 1));
      if (se === 0) { out[i][j] = { ...empty, lo: point, hi: point, se }; continue; }
      const half = tQuantile95(days - 1) * se;
      const p = Math.min(1, 2 * (1 - studentTCdf(Math.abs(point / se), days - 1)));
      out[i][j] = { point, lo: point - half, hi: point + half, p, se, n, clusters: days, nEff: null };
    }
  }
  return out;
}

/** The dashboard line for the Clinic's whole-book "trades still needed" (its own figure, never computed here). */
export function clinicStillNeededLine(n: number): string {
  return `Whole book: the Edge Clinic needs ${n} more trade${n === 1 ? "" : "s"} to settle its reading.`;
}

/** The one line a screen prints when there is no chip. */
export function noEvidenceLine(e: NoEvidence): string {
  switch (e.none) {
    case "too-few-days":
      return `too few days to read — ${e.n} trade${e.n === 1 ? "" : "s"} over ${e.clusters} day${e.clusters === 1 ? "" : "s"}; an interval needs ${EVIDENCE_MIN_CLUSTERS}`;
    case "undated":
      return `no interval — ${e.undated} trade${e.undated === 1 ? "" : "s"} ${e.undated === 1 ? "carries" : "carry"} no date`;
    case "no-trades":
      return "no closed trades yet";
  }
}
