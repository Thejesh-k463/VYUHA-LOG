/**
 * Arjun's Eye — the trader's cockpit.
 *
 * ZERO DB and ZERO React imports; pure functions over plain data.
 *
 * Every other report in Vyuha answers "how did my money do". This one answers
 * a different question: **what kind of trader am I, and where does my edge
 * actually come from?** It looks for structural patterns in behaviour rather
 * than totals — when you trade well, what you hold too long, and whether a
 * loss changes how you act next.
 *
 * ── The honesty rules this module keeps ───────────────────────────────────
 *
 * 1. NEVER report a finding below `MIN_SAMPLE` trades. "Tuesdays are your best
 *    day" off four trades is noise dressed as insight, and a journal that says
 *    it once will not be believed again.
 * 2. NEVER invent a session. Time-of-day analysis needs `entryTime`, which
 *    only tradebook imports carry. Trades without it are counted separately
 *    and reported as a coverage gap, not silently bucketed into 09:15.
 * 3. Findings are DESCRIPTIVE. "Your losers are held 3.1x longer than your
 *    winners" is an observation. It is never phrased as "you should".
 */

import { casContinuousEndOn, tradingBandsOn } from "@/lib/domain/market-calendar";
import { runRules } from "@/lib/intelligence/insight";
import { COCKPIT_RULES, toFinding, type CockpitRuleInput } from "@/lib/intelligence/rules/cockpit";
import {
  behaviourEvents,
  entrySessionKey,
  trustedTimes,
  priorOutcomes,
  priorCoverage,
  sameDayReentries,
} from "@/lib/analytics/behaviour-events";
import { clusterBootstrapPairGaps, EVIDENCE_MIN_CLUSTERS } from "@/lib/analytics/evidence";
import { benjaminiYekutieli } from "@/lib/analytics/inference";

export const MIN_SAMPLE = 15;

export interface CockpitTrade {
  id: number;
  symbol: string;
  segment: string;
  netPnl: number;
  buyValue: number;
  sellValue: number;
  buyDate: string | null;
  sellDate: string | null;
  entryTime: string | null;
  exitTime: string | null;
  isOpen: boolean;
  rMultiple: number | null;
  /**
   * Set when the stock was acquired outside the imported window, so the
   * purchase price is not in the data (see lib/analytics/acquisition.ts).
   */
  acquisition?: string | null;
  acquisitionPrice?: number | null;
  /**
   * v4.9.0 FE-12 — what the behaviour event model (lib/analytics/behaviour-events.ts)
   * reads to tell which side OPENED the row (`sideOf`: quantities, then the stored
   * column, then the dates / intraday-short note) and whose book it belongs to.
   * Absent quantities read as a flat row; an absent `sequenceKey` is one book.
   */
  buyQty?: number;
  sellQty?: number;
  side?: string | null;
  importNotes?: string | null;
  /** `trades.broker` — what the FX-PAIR time guard (`trustedTimes`) reads. */
  broker?: string | null;
  /** The tax person of the trade's account, else the account (never pooled across people). */
  sequenceKey?: string | null;
}

/**
 * Whether this trade can contribute to an EDGE statistic.
 *
 * A sale with no purchase on record has `buyValue = 0`, which reads as a 100%
 * win. Arjun's Eye is entirely built from expectancy and win rate, so letting
 * those through would corrupt every panel on the page at once — the session
 * bars, the segment scorecard, the sizing quartiles and the tilt comparison
 * alike. They are dropped here, once, at the entry point.
 */
export function edgeMeasurable(t: CockpitTrade): boolean {
  if (!t.acquisition) return true;
  if (t.buyValue > 0) return true;
  return t.acquisitionPrice != null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Expectancy = average net P&L per trade. The single most honest edge number. */
function expectancy(rows: CockpitTrade[]): number | null {
  if (rows.length === 0) return null;
  return r2(rows.reduce((s, t) => s + t.netPnl, 0) / rows.length);
}

function winRate(rows: CockpitTrade[]): number | null {
  if (rows.length === 0) return null;
  return r2((rows.filter((t) => t.netPnl > 0).length / rows.length) * 100);
}

export interface Bucket {
  key: string;
  label: string;
  trades: number;
  netPnl: number;
  expectancy: number | null;
  winRate: number | null;
  /** True when the sample is too small to draw any conclusion from. */
  thin: boolean;
}

function bucket(key: string, label: string, rows: CockpitTrade[]): Bucket {
  return {
    key,
    label,
    trades: rows.length,
    netPnl: r2(rows.reduce((s, t) => s + t.netPnl, 0)),
    expectancy: expectancy(rows),
    winRate: winRate(rows),
    thin: rows.length < MIN_SAMPLE,
  };
}

// ── Time of day ────────────────────────────────────────────────────────────

/** One analytics session band. `from`/`to` are IST "HH:MM", half-open. */
export interface SessionBand {
  key: string;
  label: string;
  from: string;
  to: string;
  note: string;
}

/**
 * Indian market sessions ON A DATE, chosen because they behave differently
 * rather than because they divide the clock evenly.
 *
 * The exchange edges — pre-open, the end of continuous trading, the closing
 * auction and the post-close — come from the MARKET CALENDAR for that date
 * (v4.6.0 W1); the behavioural cuts in between (09:45, 11:30, 14:00, 15:00) are
 * this module's own. Before SEBI's Closing Auction Session (2026-08-03) a fill
 * after 15:30 was not a market trade; since then the F&O extension to 15:40,
 * CAS prints and the 15:50–16:00 post-close are real, legal trades, and filing
 * them as "outside the session … worth checking the import" was wrong (R4
 * "the worst three", 2).
 *
 * `auction` is a UNION band — CAS prints of F&O stocks and the F&O extension —
 * because a fill row does not always say which it is (R4 rule 2).
 *
 * The band names the FILL time. NSE's pre-open call auction (and an IPO
 * listing's discovery call) prints fills stamped 09:00–09:14; a pre-open order
 * that fills at 09:15:00 exactly is indistinguishable from a regular opening
 * fill and lands in "open".
 */
/**
 * The closing-hour note, from the calendar: while a CAS stock's continuous
 * trading ended BEFORE everyone else's (15:15, 2026-08-03 .. 2026-12-06) the
 * note says so; from 2026-12-07 every stock trades continuously to the same end.
 */
function closeNote(date: string | null, continuousEnd: string): string {
  const cas = casContinuousEndOn(date);
  return cas && cas < continuousEnd
    ? `squaring off; F&O stocks trade continuously only to ${cas}, then the closing auction`
    : "squaring off before the close";
}

export function sessionsOn(date: string | null): SessionBand[] {
  const b = tradingBandsOn(date);
  const bands: SessionBand[] = [
    { key: "preopen", label: "Pre-open", from: b.preopen.from, to: b.preopen.to, note: "call-auction and listing fills; a 09:15:00 fill reads as a regular open" },
    { key: "open", label: "Opening drive", from: b.preopen.to, to: "09:45", note: "overnight gaps resolving" },
    { key: "morning", label: "Morning trend", from: "09:45", to: "11:30", note: "the cleanest trending window" },
    { key: "midday", label: "Midday chop", from: "11:30", to: "14:00", note: "lowest volume, widest noise" },
    { key: "afternoon", label: "Afternoon push", from: "14:00", to: "15:00", note: "positioning for the close" },
    { key: "close", label: "Closing hour", from: "15:00", to: b.continuousEnd, note: closeNote(date, b.continuousEnd) },
  ];
  if (b.auction) {
    bands.push({ key: "auction", label: "Closing auction / F&O close", from: b.auction.from, to: b.auction.to, note: `closing-auction prints of F&O stocks and F&O trading to ${b.auction.to}` });
  }
  if (b.postclose) {
    bands.push({ key: "postclose", label: "Post-close", from: b.postclose.from, to: b.postclose.to, note: "trades at the day's closing price" });
  }
  return bands;
}

/** The bands in force NOW — for labels and legends. A fill is bucketed by `sessionOf(time, date)`. */
export const SESSIONS: SessionBand[] = sessionsOn(null);

/**
 * Which session an HH:MM falls in, under the rules of `date` (null = the rules
 * in force now). Null outside every band. The end of continuous trading is
 * INCLUSIVE — a fill stamped exactly at the close is a closing fill.
 */
export function sessionOf(time: string | null, date: string | null = null): string | null {
  if (!time) return null;
  const bands = sessionsOn(date);
  const close = bands.find((s) => s.key === "close");
  if (close && time === close.to) return "close";
  for (const s of bands) {
    if (time >= s.from && time < s.to) return s.key;
  }
  return null;
}

/**
 * The day a timed ENTRY happened: the OPENING leg's date, side-aware and
 * normalised (`entrySessionKey`, lib/domain/side.ts's rule) — the same leg
 * `entryTime` stamps. It used to be "the earlier of the two stated dates",
 * which agrees on every row whose side follows its dates and disagrees on a
 * lopsided row whose quantities say the other side opened (v4.9.0 FX-PAIR).
 */
export function entryDateOf(t: { buyDate: string | null; sellDate: string | null; buyQty?: number; sellQty?: number; side?: string | null; importNotes?: string | null }): string | null {
  return entrySessionKey(t);
}

/**
 * The time the bands cover, as the "outside … belongs to no session" copy states
 * it: contiguous runs joined — "09:00–15:45 or 15:50–16:00" from 2026-12-07,
 * "09:00–15:40 or 15:50–16:00" from CAS's start (the transition to 15:50 belongs
 * to no band), "09:00–15:30" before it.
 */
export function sessionSpanLabel(date: string | null = null): string {
  const runs: { from: string; to: string }[] = [];
  for (const b of sessionsOn(date)) {
    const last = runs[runs.length - 1];
    if (last && last.to === b.from) last.to = b.to;
    else runs.push({ from: b.from, to: b.to });
  }
  return runs.map((r) => `${r.from}–${r.to}`).join(" or ");
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function weekdayOf(date: string | null): number | null {
  if (!date) return null;
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.getDay();
}

export interface TimeEdge {
  bySession: Bucket[];
  byWeekday: Bucket[];
  /** Closed trades that carry an entry time — the analysable population. */
  withTime: number;
  /** Closed trades missing an entry time, i.e. imported from a P&L file. */
  withoutTime: number;
  /**
   * Timed trades whose entry falls OUTSIDE the SESSIONS span (first band's
   * `from` to last band's `to`) and so belong to no session. Reported rather than dropped: `bySession` must reconcile against
   * `withTime`, and a pile of off-hours stamps means the broker column was
   * misread, which is exactly the failure worth surfacing.
   */
  offHours: number;
  /** True when there is simply not enough timed data to say anything. */
  insufficient: boolean;
  /**
   * v4.9.0 LB-19: is the best session really better than the worst? Tested
   * separately for same-day (intraday) trades and for trades held overnight or
   * longer — never pooled. Null when fewer than two sessions clear MIN_SAMPLE.
   */
  sessionEdge: { intraday: SessionEdgeTest | null; delivery: SessionEdgeTest | null };
}

/**
 * LB-19: the best-vs-worst session gap, with a day-clustered bootstrap interval
 * (lib/analytics/evidence.ts) and Benjamini–Yekutieli control at the Clinic's q
 * over the WHOLE family — every pair of tested session buckets, because "best"
 * and "worst" are picked after looking at all of them.
 */
export interface SessionEdgeTest {
  population: "intraday" | "delivery";
  best: Bucket;
  worst: Bucket;
  /** best − worst expectancy, ₹ per trade. */
  gap: number;
  /** 95% bounds of the gap; NaN-free: null when the sessions give no spread. */
  lo: number | null;
  hi: number | null;
  p: number | null;
  /** Pairs tested (the BY family). */
  family: number;
  /** Distinct entry sessions (days) behind the two buckets. */
  days: number;
  /** The gap survives BY at SESSION_EDGE_Q with at least EVIDENCE_MIN_CLUSTERS days. */
  survives: boolean;
}

/** The Edge Clinic's default q (`ClinicOptions.q`), so "established" means one thing app-wide. */
export const SESSION_EDGE_Q = 0.05;

function sessionEdgeTest(population: SessionEdgeTest["population"], rows: { t: CockpitTrade; session: string; day: string }[]): SessionEdgeTest | null {
  const byKey = new Map<string, typeof rows>();
  for (const r of rows) {
    const arr = byKey.get(r.session) ?? [];
    arr.push(r);
    byKey.set(r.session, arr);
  }
  const tested = SESSIONS.filter((s) => (byKey.get(s.key)?.length ?? 0) >= MIN_SAMPLE).map((s) => ({
    bucket: bucket(s.key, s.label, byKey.get(s.key)!.map((r) => r.t)),
    rows: byKey.get(s.key)!,
  }));
  if (tested.length < 2) return null;

  // Every pair's clustered gap from ONE shared day resample (per-day sums per bucket).
  const k = tested.length;
  const dayIdx = new Map<string, { sums: number[]; counts: number[] }>();
  tested.forEach((b, a) => {
    for (const r of b.rows) {
      const d = dayIdx.get(r.day) ?? { sums: new Array<number>(k).fill(0), counts: new Array<number>(k).fill(0) };
      d.sums[a] += r.t.netPnl;
      d.counts[a]++;
      dayIdx.set(r.day, d);
    }
  });
  const days = [...dayIdx.keys()].sort().map((d) => dayIdx.get(d)!);
  const gaps = clusterBootstrapPairGaps(days, k);

  const pairs: { key: string; a: number; b: number; p: number }[] = [];
  const results = new Map<string, { res: NonNullable<(typeof gaps)[number][number]>; days: number }>();
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const key = `${i}|${j}`;
      const res = gaps[i][j]!;
      const g = { res, days: res.clusters };
      results.set(key, g);
      pairs.push({ key, a: i, b: j, p: Number.isFinite(res.p) && g.days >= EVIDENCE_MIN_CLUSTERS ? res.p : 1 });
    }
  }
  const sig = new Set(benjaminiYekutieli(pairs.map((x) => ({ item: x.key, p: x.p })), SESSION_EDGE_Q).filter((r) => r.significant).map((r) => r.item));

  const ranked = tested.map((x, i) => ({ ...x, i })).sort((x, y) => (y.bucket.expectancy ?? 0) - (x.bucket.expectancy ?? 0));
  const best = ranked[0], worst = ranked[ranked.length - 1];
  const [lo, hi] = best.i < worst.i ? [best.i, worst.i] : [worst.i, best.i];
  const key = `${lo}|${hi}`;
  const g = results.get(key)!;
  // The stored gap is (later − earlier); orient it as best − worst.
  const sign = best.i === hi ? 1 : -1;
  const fin = (x: number) => Number.isFinite(x);
  const bLo = fin(g.res.lo) ? sign * (sign === 1 ? g.res.lo : g.res.hi) : null;
  const bHi = fin(g.res.hi) ? sign * (sign === 1 ? g.res.hi : g.res.lo) : null;
  const gap = r2((best.bucket.expectancy ?? 0) - (worst.bucket.expectancy ?? 0));
  return {
    population,
    best: best.bucket,
    worst: worst.bucket,
    gap,
    lo: bLo == null ? null : r2(bLo),
    hi: bHi == null ? null : r2(bHi),
    p: fin(g.res.p) ? g.res.p : null,
    family: pairs.length,
    days: g.days,
    survives: gap > 0 && sig.has(key) && g.days >= EVIDENCE_MIN_CLUSTERS,
  };
}

export function timeEdge(trades: CockpitTrade[]): TimeEdge {
  const closed = trades.filter((t) => !t.isOpen);
  // FX-PAIR (D8): the entry stamp the event model trusts — a refused one
  // (side-blind writer short, or an entry after its same-day exit) is untimed.
  const entryTimeOf = (t: CockpitTrade) => trustedTimes(t).entryTime;
  const timed = closed.filter((t) => !!entryTimeOf(t));

  const bySession = SESSIONS.map((s) =>
    bucket(s.key, s.label, timed.filter((t) => sessionOf(entryTimeOf(t), entryDateOf(t)) === s.key)),
  ).filter((b) => b.trades > 0);

  // Weekday works off the exit date, so it functions even for P&L imports —
  // deliberately a wider population than the session analysis.
  //
  // All SEVEN days are built, not just Mon–Fri. NSE does run occasional
  // Saturday live sessions (disaster-recovery drills, and Muhurat has fallen
  // on a Saturday), and a hand-entered trade can carry any date. Weekend
  // buckets are dropped below only when genuinely empty, so the weekday
  // counts always reconcile against the closed-trade total instead of
  // quietly discarding rows that do not fit the expected week.
  const dated = closed.filter((t) => weekdayOf(t.sellDate ?? t.buyDate) != null);
  const byWeekday = [1, 2, 3, 4, 5, 6, 0]
    .map((d) => bucket(String(d), WEEKDAYS[d], dated.filter((t) => weekdayOf(t.sellDate ?? t.buyDate) === d)))
    .filter((b) => b.trades > 0);

  // LB-19: same-day and overnight trades are tested apart (never pooled), each
  // trade clustered on its side-aware entry session.
  const intra: { t: CockpitTrade; session: string; day: string }[] = [];
  const deliv: typeof intra = [];
  for (const e of behaviourEvents(timed)) {
    const session = sessionOf(entryTimeOf(e.trade), entryDateOf(e.trade));
    if (!session || !e.entryDate || !e.exitDate) continue;
    (e.entryDate === e.exitDate ? intra : deliv).push({ t: e.trade, session, day: e.entryDate });
  }

  return {
    bySession,
    byWeekday,
    withTime: timed.length,
    withoutTime: closed.length - timed.length,
    offHours: timed.filter((t) => sessionOf(entryTimeOf(t), entryDateOf(t)) == null).length,
    insufficient: timed.length < MIN_SAMPLE,
    sessionEdge: { intraday: sessionEdgeTest("intraday", intra), delivery: sessionEdgeTest("delivery", deliv) },
  };
}

// ── Holding period ─────────────────────────────────────────────────────────

/** Same-day (intraday) holds, in MINUTES — never pooled with the multi-day figure. */
export interface IntradayHold {
  avgWinMinutes: number | null;
  avgLossMinutes: number | null;
  /** Loss hold ÷ win hold. >1 means losers are held longer than winners. */
  ratio: number | null;
  winners: number;
  losers: number;
  insufficient: boolean;
}

/**
 * The days fields are the MULTI-DAY figure only (entry and exit on different
 * dates, calendar days — no 1-day floor since v4.9.0 FE-12); same-day trades are
 * `intraday`, in minutes. An untimed same-day trade has no knowable hold and is
 * counted in `untimedSameDay`, never floored to "1 day" (audit 42 U4: an intraday
 * book read "1d / 1d / 1×").
 */
export interface HoldingBehaviour {
  avgWinDays: number | null;
  avgLossDays: number | null;
  /** Loss hold ÷ win hold. >1 means losers are held longer than winners. */
  ratio: number | null;
  winners: number;
  losers: number;
  insufficient: boolean;
  intraday: IntradayHold;
  /** Closed same-day trades without both time stamps: hold unknown, excluded. */
  untimedSameDay: number;
}

function holdFigure(wins: number[], losses: number[]) {
  const avgWin = wins.length ? r2(wins.reduce((s, x) => s + x, 0) / wins.length) : null;
  const avgLoss = losses.length ? r2(losses.reduce((s, x) => s + x, 0) / losses.length) : null;
  return {
    avgWin,
    avgLoss,
    ratio: avgWin && avgLoss && avgWin > 0 ? r2(avgLoss / avgWin) : null,
    winners: wins.length,
    losers: losses.length,
    insufficient: wins.length < MIN_SAMPLE || losses.length < MIN_SAMPLE,
  };
}

/**
 * Cutting winners early while holding losers is the most common structural
 * leak in retail trading, and it is invisible in a P&L total.
 */
export function holdingBehaviour(trades: CockpitTrade[]): HoldingBehaviour {
  const events = behaviourEvents(trades);
  const dayW: number[] = [], dayL: number[] = [], minW: number[] = [], minL: number[] = [];
  let untimedSameDay = 0;
  for (const e of events) {
    if (e.hold.kind === "unknown") {
      if (e.entryDate && e.entryDate === e.exitDate) untimedSameDay++;
      continue;
    }
    if (e.outcome === "flat") continue;
    const win = e.outcome === "win";
    if (e.hold.kind === "days") (win ? dayW : dayL).push(e.hold.days);
    else (win ? minW : minL).push(e.hold.minutes);
  }
  const d = holdFigure(dayW, dayL);
  const m = holdFigure(minW, minL);
  return {
    avgWinDays: d.avgWin,
    avgLossDays: d.avgLoss,
    ratio: d.ratio,
    winners: d.winners,
    losers: d.losers,
    insufficient: d.insufficient,
    intraday: {
      avgWinMinutes: m.avgWin,
      avgLossMinutes: m.avgLoss,
      ratio: m.ratio,
      winners: m.winners,
      losers: m.losers,
      insufficient: m.insufficient,
    },
    untimedSameDay,
  };
}

// ── Position sizing ────────────────────────────────────────────────────────

export interface SizingBehaviour {
  /** Quartiles of position size (the OPENING leg's value), smallest first. */
  quartiles: Bucket[];
  /**
   * True when bigger positions actually performed better; null when there is
   * no size difference to speak of (the largest quartile's smallest position is
   * no bigger than the smallest quartile's largest — e.g. a book of equal sizes).
   */
  biggerIsBetter: boolean | null;
  insufficient: boolean;
  /**
   * True when the largest quartile's smallest position is no bigger than the
   * smallest quartile's largest: the sizes do not differ, so there are no
   * quartiles to draw (a tie-broken split of equal sizes would draw bars that
   * are really an outcome sort — audit 42 B2's exact picture).
   */
  sizesFlat: boolean;
}

/**
 * Do your larger positions actually earn more? Conviction that is not
 * rewarded is a sizing problem, not a selection problem.
 *
 * Size is the OPENING leg (v4.9.0 FE-12, audit 42 B2): a short's `buyValue` is
 * its cover, so sorting shorts on it sorted them by OUTCOME, and a short bought
 * back at ₹0 (expired worthless) dropped out entirely.
 */
export function sizingBehaviour(trades: CockpitTrade[]): SizingBehaviour {
  const sized = behaviourEvents(trades)
    .filter((e) => e.openingValue > 0)
    .sort((a, b) => a.openingValue - b.openingValue || a.trade.id - b.trade.id);
  const closed = sized.map((e) => e.trade);

  if (closed.length < MIN_SAMPLE * 2) {
    return { quartiles: [], biggerIsBetter: null, insufficient: true, sizesFlat: false };
  }

  const q = Math.floor(closed.length / 4);
  // No size difference between the end quartiles = no conviction to judge, and
  // no quartiles to draw.
  if (!(sized[3 * q].openingValue > sized[q - 1].openingValue)) {
    return { quartiles: [], biggerIsBetter: null, insufficient: false, sizesFlat: true };
  }
  const labels = ["Smallest 25%", "2nd quartile", "3rd quartile", "Largest 25%"];
  const quartiles = labels.map((label, i) => {
    const from = i * q;
    const to = i === 3 ? closed.length : (i + 1) * q;
    return bucket(`q${i + 1}`, label, closed.slice(from, to));
  });

  const smallest = quartiles[0].expectancy;
  const largest = quartiles[3].expectancy;

  return {
    quartiles,
    biggerIsBetter: smallest != null && largest != null ? largest > smallest : null,
    insufficient: false,
    sizesFlat: false,
  };
}

// ── Streaks and tilt ───────────────────────────────────────────────────────

export interface TiltBehaviour {
  afterWin: Bucket;
  afterLoss: Bucket;
  longestWinStreak: number;
  longestLossStreak: number;
  /** Trades entered on the same day as, and after, a loss's exit — did you immediately re-enter. */
  sameDayReentryAfterLoss: number;
  /**
   * Trades whose prior outcome cannot be ordered (a same-day comparison without
   * both time stamps, or a disagreeing tie) — refused, never guessed. Counted so
   * the panel can say how much of the book the comparison covers.
   */
  unordered: number;
  insufficient: boolean;
}

/**
 * Does a loss change how you trade next? Revenge trading shows up as a worse
 * expectancy immediately after a losing trade, and as same-day re-entries.
 *
 * "After a loss" = the latest trade (same book) whose EXIT came at or before
 * this trade's ENTRY was a loss (v4.9.0 FE-12; lib/analytics/behaviour-events.ts).
 * Exit order alone counted a trade ENTERED before the loss as "after" it (audit
 * 42 U1). The run lengths are DESCRIPTIVE, by exit order (ruling B9: no streak
 * mechanic anywhere; a longest run is a fact about the record).
 */
export function tiltBehaviour(trades: CockpitTrade[]): TiltBehaviour {
  const events = behaviourEvents(trades.filter((t) => t.sellDate ?? t.buyDate));
  const priors = priorOutcomes(events);

  const afterWin: CockpitTrade[] = [];
  const afterLoss: CockpitTrade[] = [];
  events.forEach((e, k) => {
    const p = priors[k];
    if (p.kind !== "ordered") return;
    if (p.outcome === "win") afterWin.push(e.trade);
    else if (p.outcome === "loss") afterLoss.push(e.trade);
  });

  let winRun = 0, lossRun = 0, bestWin = 0, bestLoss = 0;
  for (const e of events) {
    if (e.outcome === "win") { winRun++; lossRun = 0; bestWin = Math.max(bestWin, winRun); }
    else if (e.outcome === "loss") { lossRun++; winRun = 0; bestLoss = Math.max(bestLoss, lossRun); }
  }

  return {
    afterWin: bucket("afterWin", "After a win", afterWin),
    afterLoss: bucket("afterLoss", "After a loss", afterLoss),
    longestWinStreak: bestWin,
    longestLossStreak: bestLoss,
    sameDayReentryAfterLoss: sameDayReentries(events, priors).length,
    unordered: priorCoverage(priors).unordered,
    insufficient: afterWin.length < MIN_SAMPLE || afterLoss.length < MIN_SAMPLE,
  };
}

// ── Quarterly behaviour trend (B9) ─────────────────────────────────────────

/** One detector's figure in one quarter; null below MIN_SAMPLE (honesty rule 1). */
export interface TrendFigure {
  value: number | null;
  n: number;
}

export interface QuarterTrend {
  /** "2026-Q3" — the IST calendar quarter of the trade's ENTRY. */
  quarter: string;
  closed: number;
  /** Tilt detector: expectancy after a loss and after a win (₹ per trade). */
  afterLoss: TrendFigure;
  afterWin: TrendFigure;
  /** Re-entry detector: % of trades with an ordered prior that were same-day re-entries after a loss. */
  reentryPct: TrendFigure;
  /** Hold detectors: loser ÷ winner hold, same-day (minutes) and overnight+ (days), never pooled. */
  holdRatioIntraday: TrendFigure;
  holdRatioDays: TrendFigure;
  /** Trades whose prior outcome could not be ordered (refused, counted). */
  unordered: number;
}

const quarterOf = (iso: string) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;

/**
 * Ruling B9 (v4.9.0): a per-detector QUARTERLY trend — descriptive figures for
 * each quarter, side by side. No streak mechanic, no "N quarters improved"
 * count, no badge: a quarter's figure is a fact about that quarter. The prior
 * outcome is a WHOLE-BOOK fact (the event model), bucketed by the quarter of
 * the trade's entry; every figure below MIN_SAMPLE is null ("—"), never shown.
 */
export function behaviourTrend(trades: CockpitTrade[]): QuarterTrend[] {
  const events = behaviourEvents(trades.filter(edgeMeasurable));
  const priors = priorOutcomes(events);
  const reentries = new Set(sameDayReentries(events, priors).map((r) => r.reentry.trade.id));
  type Acc = { closed: number; al: number[]; aw: number[]; ordered: number; re: number; un: number; mw: number[]; ml: number[]; dw: number[]; dl: number[] };
  const by = new Map<string, Acc>();
  events.forEach((e, k) => {
    if (!e.entryDate) return;
    const q = quarterOf(e.entryDate);
    const a = by.get(q) ?? { closed: 0, al: [], aw: [], ordered: 0, re: 0, un: 0, mw: [], ml: [], dw: [], dl: [] };
    by.set(q, a);
    a.closed++;
    const p = priors[k];
    if (p.kind === "unordered") a.un++;
    if (p.kind === "ordered") {
      a.ordered++;
      if (reentries.has(e.trade.id)) a.re++;
      if (p.outcome === "loss") a.al.push(e.trade.netPnl);
      else if (p.outcome === "win") a.aw.push(e.trade.netPnl);
    }
    if (e.outcome !== "flat") {
      const win = e.outcome === "win";
      if (e.hold.kind === "minutes") (win ? a.mw : a.ml).push(e.hold.minutes);
      else if (e.hold.kind === "days") (win ? a.dw : a.dl).push(e.hold.days);
    }
  });
  const mean = (xs: number[]): TrendFigure => ({ value: xs.length >= MIN_SAMPLE ? r2(xs.reduce((s, x) => s + x, 0) / xs.length) : null, n: xs.length });
  const ratio = (w: number[], l: number[]): TrendFigure => {
    const n = Math.min(w.length, l.length);
    if (w.length < MIN_SAMPLE || l.length < MIN_SAMPLE) return { value: null, n };
    const aw = w.reduce((s, x) => s + x, 0) / w.length;
    const al = l.reduce((s, x) => s + x, 0) / l.length;
    return { value: aw > 0 ? r2(al / aw) : null, n };
  };
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([quarter, a]) => ({
      quarter,
      closed: a.closed,
      afterLoss: mean(a.al),
      afterWin: mean(a.aw),
      reentryPct: { value: a.ordered >= MIN_SAMPLE ? r2((a.re / a.ordered) * 100) : null, n: a.ordered },
      holdRatioIntraday: ratio(a.mw, a.ml),
      holdRatioDays: ratio(a.dw, a.dl),
      unordered: a.un,
    }));
}

// ── Segment scorecard ──────────────────────────────────────────────────────

export interface SegmentRow extends Bucket {
  charges: number;
  /** Charges as a share of gross — the leak that hides inside a small edge. */
  chargeDragPct: number | null;
  /** Multi-day trades only, calendar days (no 1-day floor since v4.9.0 FE-12); null when none. */
  avgDaysHeld: number | null;
  /** Timed same-day trades only, minutes; null when none. Never pooled with the days. */
  avgIntradayMinutes: number | null;
}

export function segmentScorecard(
  trades: CockpitTrade[],
  chargesById: Record<number, number>,
  labels: Record<string, string> = {},
): SegmentRow[] {
  const closed = trades.filter((t) => !t.isOpen);
  const bySeg = new Map<string, CockpitTrade[]>();
  for (const t of closed) {
    const arr = bySeg.get(t.segment) ?? [];
    arr.push(t);
    bySeg.set(t.segment, arr);
  }
  const holdById = new Map(behaviourEvents(closed).map((e) => [e.trade.id, e.hold]));
  const avg = (xs: number[]) => (xs.length ? r2(xs.reduce((s, x) => s + x, 0) / xs.length) : null);

  return [...bySeg.entries()]
    .map(([seg, rows]) => {
      const b = bucket(seg, labels[seg] ?? seg, rows);
      const charges = r2(rows.reduce((s, t) => s + (chargesById[t.id] ?? 0), 0));
      const gross = rows.reduce((s, t) => s + t.netPnl, 0) + charges;
      const days: number[] = [], mins: number[] = [];
      for (const t of rows) {
        const h = holdById.get(t.id);
        if (h?.kind === "days") days.push(h.days);
        else if (h?.kind === "minutes") mins.push(h.minutes);
      }
      return {
        ...b,
        charges,
        // Only meaningful against a positive gross — dividing by a negative
        // gross produces a "drag" figure that reads backwards.
        chargeDragPct: gross > 0 ? r2((charges / gross) * 100) : null,
        avgDaysHeld: avg(days),
        avgIntradayMinutes: avg(mins),
      };
    })
    .sort((a, b) => (b.expectancy ?? -Infinity) - (a.expectancy ?? -Infinity));
}

// ── Findings ───────────────────────────────────────────────────────────────

export type FindingTone = "good" | "warn" | "info";

export interface Finding {
  tone: FindingTone;
  title: string;
  detail: string;
}

/**
 * Turn the analysis into plain statements a trader can act on — every one
 * gated behind MIN_SAMPLE, and every one phrased as an observation rather
 * than an instruction.
 *
 * Since v3.5.0 this is a thin adapter over the COCKPIT_RULES registry
 * (lib/intelligence/rules/cockpit.ts), which holds the same six rules —
 * thresholds and prose unchanged — under the insight contract. The registry's
 * trade-level rules need `input.trades` and refuse on the empty array passed
 * here; a caller holding the trade rows runs the registry directly.
 */
export function findings(
  time: TimeEdge,
  hold: HoldingBehaviour,
  sizing: SizingBehaviour,
  tilt: TiltBehaviour,
  segments: SegmentRow[],
): Finding[] {
  const input: CockpitRuleInput = { time, holding: hold, sizing, tilt, segments, trades: [] };
  return runRules(COCKPIT_RULES, input).map(toFinding);
}

export interface CockpitReport {
  time: TimeEdge;
  holding: HoldingBehaviour;
  sizing: SizingBehaviour;
  tilt: TiltBehaviour;
  segments: SegmentRow[];
  findings: Finding[];
  closedTrades: number;
  /** Trades held out for want of a cost basis — reported, never silent. */
  excludedUnpriced: number;
}

export function cockpitReport(
  tradesIn: CockpitTrade[],
  chargesById: Record<number, number> = {},
  segmentLabels: Record<string, string> = {},
): CockpitReport {
  // Every panel below is an expectancy or a win rate, so unpriced sales are
  // excluded once here rather than defended against five times downstream.
  const trades = tradesIn.filter(edgeMeasurable);
  const excludedUnpriced = tradesIn.length - trades.length;
  const time = timeEdge(trades);
  const holding = holdingBehaviour(trades);
  const sizing = sizingBehaviour(trades);
  const tilt = tiltBehaviour(trades);
  const segments = segmentScorecard(trades, chargesById, segmentLabels);

  return {
    time,
    holding,
    sizing,
    tilt,
    segments,
    findings: findings(time, holding, sizing, tilt, segments),
    closedTrades: trades.filter((t) => !t.isOpen).length,
    excludedUnpriced,
  };
}
