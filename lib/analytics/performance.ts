// Pure quant performance analytics — risk-adjusted returns from the realised
// daily P&L series. Returns are computed on running equity (capital + cumulative
// realised P&L), i.e. a time-weighted approximation. No DB/React deps.
//
// Note: this is "return on capital" using the configured starting capital as the
// base; a true money-weighted return (XIRR) needs the cash ledger (roadmap P0.2).

import * as S from "@/lib/analytics/edge-clinic-stats";
import { MIN_TRL_DISPLAY_CAP, MOMENTS_MIN_N } from "@/lib/analytics/edge-clinic";

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

export interface DailyPoint {
  date: string; // YYYY-MM-DD
  net: number; // realised net P&L that day
}

export interface ReturnPoint {
  date: string;
  net: number;
  equity: number; // equity after this day
  ret: number; // fractional daily return on prior equity
  drawdown: number; // fractional, <= 0
}

export interface MonthlyReturn {
  ym: string; // YYYY-MM
  year: number;
  month: number; // 1-12
  net: number;
  retPct: number;
}

export interface PerformanceStats {
  tradingDays: number;
  calendarDays: number;
  startEquity: number;
  endEquity: number;
  totalReturnPct: number;
  cagrPct: number | null; // null when the window is too short to annualise (<30d)
  volatilityPct: number; // annualised
  sharpe: number | null;
  sortino: number | null;
  maxDrawdownPct: number;
  maxDrawdownAmt: number;
  calmar: number | null;
  bestDayPct: number;
  worstDayPct: number;
  positiveDaysPct: number;
  avgWinDayPct: number;
  avgLossDayPct: number;
  series: ReturnPoint[];
  monthly: MonthlyReturn[];
}

function std(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const v = xs.reduce((a, b) => a + (b - m) * (b - m), 0) / (xs.length - 1);
  return Math.sqrt(v);
}

function daysBetween(a: string, b: string): number {
  return Math.max(0, Math.round((new Date(b + "T00:00:00").getTime() - new Date(a + "T00:00:00").getTime()) / 86400000));
}

export function emptyPerformance(startingCapital: number): PerformanceStats {
  return {
    tradingDays: 0, calendarDays: 0, startEquity: startingCapital, endEquity: startingCapital,
    totalReturnPct: 0, cagrPct: null, volatilityPct: 0, sharpe: null, sortino: null,
    maxDrawdownPct: 0, maxDrawdownAmt: 0, calmar: null, bestDayPct: 0, worstDayPct: 0,
    positiveDaysPct: 0, avgWinDayPct: 0, avgLossDayPct: 0, series: [], monthly: [],
  };
}

/**
 * @param daily            realised net P&L per day (any order)
 * @param startingCapital  equity base at the start of the window
 * @param riskFreeAnnual   annual risk-free rate as a fraction (e.g. 0.07 for 7%)
 * @param tradingDaysPerYear  annualisation basis — REQUIRED, no silent 252 (v4.4.0 D4):
 *                   callers pass `annualisationBasis(lastDate).days` (245 for NSE 2026).
 *                   Moves volatility, Sharpe and Sortino; CAGR and Calmar use calendar
 *                   days ÷ 365 and do not read it.
 */
export function computePerformance(
  daily: DailyPoint[],
  startingCapital: number,
  riskFreeAnnual: number,
  tradingDaysPerYear: number,
): PerformanceStats {
  const base = startingCapital > 0 ? startingCapital : 1;
  const days = daily.filter((d) => d.date).slice().sort((a, b) => a.date.localeCompare(b.date));
  if (days.length === 0) return emptyPerformance(startingCapital);

  // Build the equity + return series.
  const series: ReturnPoint[] = [];
  let equity = base;
  let peak = base;
  let maxDdFrac = 0;
  let maxDdAmt = 0;
  for (const d of days) {
    const prev = equity;
    equity = equity + d.net;
    const ret = prev !== 0 ? d.net / prev : 0;
    if (equity > peak) peak = equity;
    const ddFrac = peak !== 0 ? (equity - peak) / peak : 0;
    if (ddFrac < maxDdFrac) maxDdFrac = ddFrac;
    if (equity - peak < maxDdAmt) maxDdAmt = equity - peak;
    series.push({ date: d.date, net: r2(d.net), equity: r2(equity), ret, drawdown: r4(ddFrac) });
  }

  const rets = series.map((s) => s.ret);
  const startEquity = base;
  const endEquity = equity;
  const totalReturn = endEquity / startEquity - 1;

  const sd = std(rets);
  const volAnnual = sd * Math.sqrt(tradingDaysPerYear);
  const rfDaily = riskFreeAnnual / tradingDaysPerYear;
  const excess = rets.map((r) => r - rfDaily);
  const meanExcess = excess.reduce((a, b) => a + b, 0) / excess.length;
  const downside = rets.filter((r) => r < 0);
  const downsideDev =
    downside.length > 0 ? Math.sqrt(downside.reduce((a, b) => a + b * b, 0) / rets.length) : 0;

  const sharpe = sd > 0 ? (meanExcess * tradingDaysPerYear) / volAnnual : null;
  const sortino =
    downsideDev > 0 ? (meanExcess * tradingDaysPerYear) / (downsideDev * Math.sqrt(tradingDaysPerYear)) : null;

  const calendarDays = daysBetween(days[0].date, days[days.length - 1].date) || 1;
  const years = calendarDays / 365;
  const cagr = calendarDays >= 30 && totalReturn > -1 ? Math.pow(1 + totalReturn, 1 / years) - 1 : null;
  const maxDdPct = Math.abs(maxDdFrac) * 100;
  const calmar = cagr != null && maxDdPct > 0 ? (cagr * 100) / maxDdPct : null;

  const wins = rets.filter((r) => r > 0);
  const losses = rets.filter((r) => r < 0);

  return {
    tradingDays: days.length,
    calendarDays,
    startEquity: r2(startEquity),
    endEquity: r2(endEquity),
    totalReturnPct: r2(totalReturn * 100),
    cagrPct: cagr == null ? null : r2(cagr * 100),
    volatilityPct: r2(volAnnual * 100),
    sharpe: sharpe == null ? null : r2(sharpe),
    sortino: sortino == null ? null : r2(sortino),
    maxDrawdownPct: r2(maxDdPct),
    maxDrawdownAmt: r2(Math.abs(maxDdAmt)),
    calmar: calmar == null ? null : r2(calmar),
    bestDayPct: rets.length ? r2(Math.max(...rets) * 100) : 0,
    worstDayPct: rets.length ? r2(Math.min(...rets) * 100) : 0,
    positiveDaysPct: rets.length ? r2((wins.length / rets.length) * 100) : 0,
    avgWinDayPct: wins.length ? r2((wins.reduce((a, b) => a + b, 0) / wins.length) * 100) : 0,
    avgLossDayPct: losses.length ? r2((losses.reduce((a, b) => a + b, 0) / losses.length) * 100) : 0,
    series,
    monthly: monthlyReturns(series),
  };
}

// ---------------------------------------------------------------------------
// Time-weighted return (TWR) — chains daily sub-period returns while neutralising
// the effect of external cashflows (deposits/withdrawals). Unlike XIRR (money-
// weighted), TWR measures the manager's *skill* independent of when capital was
// added or removed: a deposit grows the base but is NOT counted as a return.
// ---------------------------------------------------------------------------

export interface CashFlowR {
  date: string; // YYYY-MM-DD
  amount: number; // rupees; deposit +, withdrawal − (adds/removes capital, never a "return")
}

export interface TwrResult {
  twrPct: number; // cumulative chained return over the window
  annualizedPct: number | null; // null when the window is too short to annualise (<30d)
  days: number; // calendar days spanned
  periods: number; // number of daily sub-returns chained
}

/**
 * @param daily            realised net P&L per day (any order)
 * @param startingCapital  equity base at the start of the window
 * @param flows            external cashflows (deposits +, withdrawals −) by date
 */
export function timeWeightedReturn(
  daily: DailyPoint[],
  startingCapital: number,
  flows: CashFlowR[] = [],
): TwrResult | null {
  const days = daily.filter((d) => d.date).slice().sort((a, b) => a.date.localeCompare(b.date));
  if (days.length === 0) return null;

  const flowByDate = new Map<string, number>();
  for (const f of flows) {
    if (!f.date || !Number.isFinite(f.amount)) continue;
    flowByDate.set(f.date, (flowByDate.get(f.date) ?? 0) + f.amount);
  }

  // Walk the union of P&L dates and flow dates in chronological order. A flow is
  // applied at the start of its day (joins the base for that day) but is excluded
  // from the return numerator; only realised P&L drives each daily return.
  const allDates = [...new Set([...days.map((d) => d.date), ...flowByDate.keys()])].sort((a, b) => a.localeCompare(b));
  const netByDate = new Map<string, number>();
  for (const d of days) netByDate.set(d.date, (netByDate.get(d.date) ?? 0) + d.net);

  let equity = startingCapital > 0 ? startingCapital : 1;
  let growth = 1;
  let periods = 0;
  for (const date of allDates) {
    equity += flowByDate.get(date) ?? 0; // capital in/out — not a return
    const net = netByDate.get(date) ?? 0;
    if (net !== 0 && equity > 0) {
      growth *= 1 + net / equity;
      periods++;
    }
    equity += net;
  }

  const twr = growth - 1;
  const calendarDays = daysBetween(allDates[0], allDates[allDates.length - 1]) || 1;
  const years = calendarDays / 365;
  const annualized = calendarDays >= 30 && twr > -1 ? Math.pow(1 + twr, 1 / years) - 1 : null;

  return {
    twrPct: r2(twr * 100),
    annualizedPct: annualized == null ? null : r2(annualized * 100),
    days: calendarDays,
    periods,
  };
}

/** Geometric monthly returns (chain daily returns within each month). */
export function monthlyReturns(series: ReturnPoint[]): MonthlyReturn[] {
  const map = new Map<string, { net: number; growth: number }>();
  for (const p of series) {
    const ym = p.date.slice(0, 7);
    const cur = map.get(ym) ?? { net: 0, growth: 1 };
    cur.net += p.net;
    cur.growth *= 1 + p.ret;
    map.set(ym, cur);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([ym, v]) => {
      const [y, m] = ym.split("-").map(Number);
      return { ym, year: y, month: m, net: r2(v.net), retPct: r2((v.growth - 1) * 100) };
    });
}

// ── FE-10 PSR + MinTRL on the daily Sharpe (v4.9.0 W2) ──────────────────────────
//
// The Clinic's PSR / MinTRL (lib/analytics/edge-clinic-stats.ts) take a PER-OBSERVATION
// Sharpe and the population moments of the SAME series. Handing them the ANNUALISED
// Sharpe above prints a PSR of ~1.00 for almost anything, so this helper runs them on
// the daily EXCESS series computePerformance divides (ret − rf/basis), with sr = mean/sd
// per day and n = days. It IMPORTS the Clinic's functions — there is no second psr
// (tests/performance-psr.test.ts scans for one) and no Clinic file is edited (the golden
// hash in tests/edge-clinic-db.test.ts).

/** Under this many daily returns there is no PSR (the Clinic's MOMENTS_MIN_N, CLT > 30). */
export const PSR_MIN_DAYS = MOMENTS_MIN_N;

export interface DailySharpeEvidence {
  /** Daily returns the figures rest on. */
  n: number;
  /** Per-day Sharpe of the excess series (population sd, the Clinic's moments). */
  srDaily: number;
  /** P(true daily Sharpe > 0); null when the variance term is not positive. */
  psr: number | null;
  /** Sessions needed for 95 % confidence the daily Sharpe is above 0; null when none is measured above 0. */
  minTrlSessions: number | null;
}

/** The daily excess-return series computePerformance's Sharpe divides. */
export function dailyExcessReturns(series: readonly ReturnPoint[], riskFreeAnnual: number, tradingDaysPerYear: number): number[] {
  const rfDaily = riskFreeAnnual / tradingDaysPerYear;
  return series.map((s) => s.ret - rfDaily);
}

/** PSR (vs 0) and MinTRL in sessions on the daily excess series; null under PSR_MIN_DAYS or a flat series. */
export function dailySharpeEvidence(excess: readonly number[]): DailySharpeEvidence | null {
  if (excess.length < PSR_MIN_DAYS) return null;
  const mo = S.populationMoments(excess);
  if (!mo) return null;
  const sr = mo.mean / mo.sd;
  const mt = S.minTrl(sr, 0, mo.g3, mo.g4);
  return { n: mo.n, srDaily: sr, psr: S.psr(sr, 0, mo.n, mo.g3, mo.g4), minTrlSessions: mt == null ? null : Math.ceil(mt) };
}

/** The copy line under the Sharpe card. */
export function psrLine(e: DailySharpeEvidence | null, days: number): string {
  if (!e) return `PSR needs ${PSR_MIN_DAYS} daily returns; this window has ${days}`;
  const p = e.psr == null ? "—" : `${Math.round(e.psr * 100)}%`;
  // The Clinic's display cap: past it the figure says "far away", not a count to plan around.
  const mt =
    e.minTrlSessions == null
      ? "no daily Sharpe above 0 measured yet"
      : e.minTrlSessions > MIN_TRL_DISPLAY_CAP
        ? `MinTRL over ${MIN_TRL_DISPLAY_CAP} sessions`
        : `MinTRL ${e.minTrlSessions} sessions`;
  return `${p} chance the true daily Sharpe is above 0, on ${e.n} daily returns · ${mt}`;
}
