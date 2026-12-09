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
  priorOutcomes,
  priorCoverage,
  sameDayReentries,
} from "@/lib/analytics/behaviour-events";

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

/** The day a timed ENTRY happened: the earlier of the two stated dates. */
export function entryDateOf(t: { buyDate: string | null; sellDate: string | null }): string | null {
  const ds = [t.buyDate, t.sellDate].filter((d): d is string => !!d).sort();
  return ds[0] ?? null;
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
}

export function timeEdge(trades: CockpitTrade[]): TimeEdge {
  const closed = trades.filter((t) => !t.isOpen);
  const timed = closed.filter((t) => !!t.entryTime);

  const bySession = SESSIONS.map((s) =>
    bucket(s.key, s.label, timed.filter((t) => sessionOf(t.entryTime, entryDateOf(t)) === s.key)),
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

  return {
    bySession,
    byWeekday,
    withTime: timed.length,
    withoutTime: closed.length - timed.length,
    offHours: timed.filter((t) => sessionOf(t.entryTime, entryDateOf(t)) == null).length,
    insufficient: timed.length < MIN_SAMPLE,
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
