/**
 * ONE BEHAVIOUR EVENT MODEL (v4.9.0 W3, FE-12) — PURE: no DB, no React.
 *
 * Arjun's Eye, the cockpit rules and the Edge Clinic each used to decide for
 * themselves what "the trade after a loss", "a same-day re-entry", "how long it
 * was held" and "how big it was" meant — and they disagreed (audit 42 U1, U2,
 * U4, B2): tilt sorted by EXIT (`sellDate ?? buyDate`, which for a short is the
 * ENTRY), re-entry compared two exit dates, hold was whole days floored at 1
 * (an intraday book read "1d / 1d / 1×"), and size was `buyValue` (a short's
 * COVER leg). This module answers each question ONCE, side-aware, and every
 * surface reads it.
 *
 * THE RULES (design review W3-REVISE, B-BEHAV):
 *   - entry / exit are SIDE-AWARE (`lib/domain/side.ts`): a short opens on its
 *     sale. `entryTime` / `exitTime` are the first opening fill and the last
 *     closing fill for the pair-legs parsers (lib/import/pair-legs.ts), so only
 *     the DATES need a side — EXCEPT rows from a side-blind time writer, which
 *     `trustedTimes` refuses (v4.9.0 FX-PAIR, CC-F1).
 *   - A trade's PRIOR OUTCOME is the outcome of the latest trade whose EXIT is
 *     at or before this trade's ENTRY, within the same `sequenceKey` (the tax
 *     person of the account, else the account — never two people's books
 *     interleaved). A trade still open when this one was entered is not "before".
 *   - A same-day comparison without BOTH time stamps cannot be ordered: the
 *     event is UNORDERED — refused and counted, never guessed. So is a tie at the
 *     latest exit whose members disagree on win / loss / flat.
 *   - A same-day re-entry after a loss = the prior outcome is a loss whose exit
 *     date is this trade's entry date (and so, by the rule above, entry time >=
 *     its exit time). ONE function for the tilt panel, the Clinic re-entry arm
 *     and `revenge-reentry-minutes`.
 *   - Hold: minutes when entry and exit share a date and both times exist;
 *     calendar days when the dates differ; UNKNOWN for an untimed same-day trade.
 *     Intraday minutes and multi-day days are two figures, never pooled.
 *   - Size = the OPENING leg's value (long: buyValue, short: sellValue) — a short
 *     bought back at ₹0 is a real, sized trade.
 *
 * Behaviour (prior-outcome) checks use the rule above; descriptive series
 * (run lengths, CUSUM) use EXIT order (`byExit`).
 */

import { isShortSide, sideOf, type Side } from "@/lib/domain/side";
import { taxPersonKey, type TaxPersonAccount } from "@/lib/domain/tax-person";
import { normalizeDate } from "@/lib/domain/trading-day";

/** The slice of a trade row the event model reads. Structural on purpose: a
 *  CockpitTrade, a ClinicTrade or a fixture satisfies it. Quantities default to
 *  0 (a flat row), where the stored `side` / dates / notes decide. */
export interface BehaviourInput {
  id: number;
  netPnl: number;
  /** Absent (the Clinic sizes on risk, not value) → opening value 0. */
  buyValue?: number;
  sellValue?: number;
  buyDate: string | null;
  sellDate: string | null;
  entryTime: string | null;
  exitTime: string | null;
  isOpen: boolean;
  buyQty?: number;
  sellQty?: number;
  side?: string | null;
  importNotes?: string | null;
  /** The broker the row was imported from (`trades.broker`). Absent = the
   *  side-blind-writer arm of the time guard is off (see `trustedTimes`). */
  broker?: string | null;
  /** The book this trade's sequence belongs to — the tax person, else the
   *  account. Absent = one sequence (a single-account caller). */
  sequenceKey?: string | null;
}

/**
 * The import note a parser writes when its `entryTime` / `exitTime` are the
 * first OPENING fill and the last CLOSING fill (v4.9.0 FX-PAIR, CC-F1). Before
 * it, the Angel One / Upstox tradebook stamped entry = first BUY and exit =
 * last SELL whatever the side, so a closed short's two times were swapped. The
 * dedup hash ignores times (lib/import/dedup.ts), so re-importing never
 * rewrites a stored row: a stored short from those writers WITHOUT this note
 * is read untimed (`trustedTimes`).
 */
export const TIMES_BY_SIDE_NOTE =
  "times-by-side: entry time is the first opening fill and exit time the last closing fill, in execution order.";

/**
 * Brokers whose time writers stamped buy/sell rather than opening/closing:
 * the Angel One / Upstox tradebook (angelone-upstox.ts) and their API syncs
 * (lib/import/api/{angelone,upstox}.ts). Zerodha is NOT here: its tradebook
 * path is side-aware (`fillSidesOf`) and its Console tax P&L stamps the sheet's
 * own Entry / Exit cells, which are the opening / closing legs by name — a
 * broker-wide arm would only blank correct times.
 */
const SIDE_BLIND_TIME_BROKERS = new Set(["angelone", "upstox"]);

function notesCarry(notes: string | null | undefined, marker: string): boolean {
  return !!notes && notes.includes(marker);
}

export type Outcome = "win" | "loss" | "flat";

export type Hold =
  | { kind: "minutes"; minutes: number }
  | { kind: "days"; days: number }
  | { kind: "unknown" };

export interface BehaviourEvent<T extends BehaviourInput = BehaviourInput> {
  trade: T;
  side: Side;
  /** ISO day of the opening leg (side-aware), normalised. */
  entryDate: string | null;
  entryMin: number | null;
  /** ISO day of the closing leg (side-aware), normalised. */
  exitDate: string | null;
  exitMin: number | null;
  /** Opening leg value: long buyValue, short sellValue. */
  openingValue: number;
  hold: Hold;
  outcome: Outcome;
  sequenceKey: string;
}

/** "HH:MM" / "HH:MM:SS" → minutes after midnight (seconds as a fraction), else null. */
export function minuteOfDay(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi + (m[3] ? Number(m[3]) / 60 : 0);
}

/**
 * The behaviour sequence of each account: its TAX PERSON (`taxPersonKey` —
 * `accounts.tax_identity`, else `account:<id>`). One person trading two
 * accounts has one behaviour; two people's books are never interleaved (a loss
 * in A's book is not "before" a trade in B's — invariant 8's point, applied to
 * order). An account missing from the list keys on its own id.
 */
export function sequenceKeyFor(accounts: readonly TaxPersonAccount[]): (accountId: number | null | undefined) => string {
  const byId = new Map(accounts.map((a) => [a.id, taxPersonKey(a)]));
  return (accountId) => (accountId == null ? "" : (byId.get(accountId) ?? `account:${accountId}`));
}

const DAY_MS = 86_400_000;
function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

const outcomeOf = (pnl: number): Outcome => (pnl > 0 ? "win" : pnl < 0 ? "loss" : "flat");

const sideInput = (t: BehaviourInput) => ({
  buyQty: t.buyQty ?? 0,
  sellQty: t.sellQty ?? 0,
  side: t.side ?? null,
  buyDate: t.buyDate,
  sellDate: t.sellDate,
  importNotes: t.importNotes ?? null,
});

function holdOf(entryDate: string | null, entryMin: number | null, exitDate: string | null, exitMin: number | null): Hold {
  if (!entryDate || !exitDate) return { kind: "unknown" };
  if (entryDate !== exitDate) {
    const days = dayDiff(entryDate, exitDate);
    return days > 0 ? { kind: "days", days } : { kind: "unknown" };
  }
  if (entryMin == null || exitMin == null || exitMin < entryMin) return { kind: "unknown" };
  return { kind: "minutes", minutes: Math.round((exitMin - entryMin) * 100) / 100 };
}

/**
 * The IST session a trade was ENTERED in (side-aware, normalised) — the cluster
 * key of FE-13's day-clustered bootstrap (lib/analytics/evidence.ts). Null when
 * the opening leg states no date.
 */
export function entrySessionKey(t: Pick<BehaviourInput, "buyQty" | "sellQty" | "side" | "buyDate" | "sellDate" | "importNotes">): string | null {
  const si = { buyQty: t.buyQty ?? 0, sellQty: t.sellQty ?? 0, side: t.side ?? null, buyDate: t.buyDate, sellDate: t.sellDate, importNotes: t.importNotes ?? null };
  return normalizeDate(isShortSide(si) ? t.sellDate : t.buyDate);
}

/**
 * The row's entry / exit times as the event model may read them (v4.9.0
 * FX-PAIR, design review D8) — REFUSED (both null), never swapped, when:
 *   1. the row is a SHORT from a side-blind time writer
 *      (`SIDE_BLIND_TIME_BROKERS`) and carries no `TIMES_BY_SIDE_NOTE`: its
 *      stamps may be the buy-back as "entry" and the sale as "exit";
 *   2. the entry and exit share a (side-aware) date and the entry stamp is
 *      AFTER the exit stamp: the two cannot both be right, and which one is
 *      wrong is not knowable (a same-day short stored flat reads long, so this
 *      is the only trace the reversal leaves on it).
 * A multi-day short from those writers before the note is caught by (1) only
 * when the caller passes `broker`.
 */
export function trustedTimes(t: Pick<BehaviourInput, "entryTime" | "exitTime" | "buyDate" | "sellDate" | "buyQty" | "sellQty" | "side" | "importNotes" | "broker">): {
  entryTime: string | null;
  exitTime: string | null;
} {
  const none = { entryTime: null, exitTime: null };
  const si = { buyQty: t.buyQty ?? 0, sellQty: t.sellQty ?? 0, side: t.side ?? null, buyDate: t.buyDate, sellDate: t.sellDate, importNotes: t.importNotes ?? null };
  const short = isShortSide(si);
  if (short && t.broker && SIDE_BLIND_TIME_BROKERS.has(t.broker) && !notesCarry(t.importNotes, TIMES_BY_SIDE_NOTE)) return none;
  const entryDate = normalizeDate(short ? t.sellDate : t.buyDate);
  const exitDate = normalizeDate(short ? t.buyDate : t.sellDate);
  const entryMin = minuteOfDay(t.entryTime);
  const exitMin = minuteOfDay(t.exitTime);
  if (entryDate && entryDate === exitDate && entryMin != null && exitMin != null && entryMin > exitMin) return none;
  return { entryTime: t.entryTime ?? null, exitTime: t.exitTime ?? null };
}

/** The hold of one row under the event model's rule (minutes same-day with both
 *  trusted stamps, calendar days across dates, else unknown) — for a surface
 *  that reads one row without building the whole event list. */
export function holdOfTrade(t: Pick<BehaviourInput, "entryTime" | "exitTime" | "buyDate" | "sellDate" | "buyQty" | "sellQty" | "side" | "importNotes" | "broker">): Hold {
  const si = { buyQty: t.buyQty ?? 0, sellQty: t.sellQty ?? 0, side: t.side ?? null, buyDate: t.buyDate, sellDate: t.sellDate, importNotes: t.importNotes ?? null };
  const short = isShortSide(si);
  const times = trustedTimes(t);
  return holdOf(
    normalizeDate(short ? t.sellDate : t.buyDate),
    minuteOfDay(times.entryTime),
    normalizeDate(short ? t.buyDate : t.sellDate),
    minuteOfDay(times.exitTime),
  );
}

/** One event per CLOSED trade (open positions have no outcome). Returned in EXIT order. */
export function behaviourEvents<T extends BehaviourInput>(trades: readonly T[]): BehaviourEvent<T>[] {
  const out: BehaviourEvent<T>[] = [];
  for (const t of trades) {
    if (t.isOpen) continue;
    const si = sideInput(t);
    const side = sideOf(si);
    const short = isShortSide(si);
    const entryDate = normalizeDate(short ? t.sellDate : t.buyDate);
    const exitDate = normalizeDate(short ? t.buyDate : t.sellDate);
    const times = trustedTimes(t);
    const entryMin = minuteOfDay(times.entryTime);
    const exitMin = minuteOfDay(times.exitTime);
    out.push({
      trade: t,
      side,
      entryDate,
      entryMin,
      exitDate,
      exitMin,
      openingValue: (short ? t.sellValue : t.buyValue) ?? 0,
      hold: holdOf(entryDate, entryMin, exitDate, exitMin),
      outcome: outcomeOf(t.netPnl),
      sequenceKey: t.sequenceKey ?? "",
    });
  }
  return byExit(out);
}

/** EXIT order: exit date, exit time (untimed first within a day), then id. The
 *  order for descriptive series (run lengths, CUSUM) — never for "after X". */
export function byExit<E extends BehaviourEvent>(events: readonly E[]): E[] {
  return [...events].sort(
    (a, b) =>
      (a.exitDate ?? "").localeCompare(b.exitDate ?? "") ||
      (a.exitMin ?? -1) - (b.exitMin ?? -1) ||
      a.trade.id - b.trade.id,
  );
}

export type Prior<E extends BehaviourEvent = BehaviourEvent> =
  /** No trade of this sequence had closed by this trade's entry. */
  | { kind: "none" }
  /** A same-day comparison without both stamps, or a tie that disagrees. */
  | { kind: "unordered" }
  | { kind: "ordered"; outcome: Outcome; prior: E };

/**
 * Each event's prior outcome (index-aligned with `events`). O(n log n) per
 * sequence plus the same-day candidates, which are few.
 */
export function priorOutcomes<E extends BehaviourEvent>(events: readonly E[]): Prior<E>[] {
  const bySeq = new Map<string, E[]>();
  for (const e of events) {
    if (!e.exitDate) continue;
    const arr = bySeq.get(e.sequenceKey) ?? [];
    arr.push(e);
    bySeq.set(e.sequenceKey, arr);
  }
  // Per sequence, sorted by exit date, so "every exit on or before day D" is a prefix.
  for (const arr of bySeq.values()) arr.sort((a, b) => (a.exitDate as string).localeCompare(b.exitDate as string) || a.trade.id - b.trade.id);

  return events.map((e): Prior<E> => {
    if (!e.entryDate) return { kind: "unordered" };
    const seq = bySeq.get(e.sequenceKey) ?? [];
    // Last index whose exitDate <= entryDate.
    let lo = 0, hi = seq.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((seq[mid].exitDate as string) <= (e.entryDate as string)) lo = mid + 1;
      else hi = mid;
    }
    // Same-day exits (exitDate === entryDate): ordered only with both stamps.
    const sameDayOrdered: E[] = [];
    let i = lo - 1;
    for (; i >= 0 && seq[i].exitDate === e.entryDate; i--) {
      const p = seq[i];
      if (p === e) continue;
      if (p.exitMin == null || e.entryMin == null) return { kind: "unordered" };
      if (p.exitMin <= e.entryMin) sameDayOrdered.push(p);
    }
    let tied: E[];
    if (sameDayOrdered.length > 0) {
      const latest = Math.max(...sameDayOrdered.map((p) => p.exitMin as number));
      tied = sameDayOrdered.filter((p) => p.exitMin === latest);
    } else {
      // The latest EARLIER day: every exit that day; if any lacks a time the
      // whole day is one tie (their order within it is unknown). The trade
      // itself is never its own prior (a row whose dates are inverted).
      if (i >= 0 && seq[i] === e) i--;
      if (i < 0) return { kind: "none" };
      const day = seq[i].exitDate;
      const dayRows: E[] = [];
      for (let j = i; j >= 0 && seq[j].exitDate === day; j--) if (seq[j] !== e) dayRows.push(seq[j]);
      if (dayRows.some((p) => p.exitMin == null)) tied = dayRows;
      else {
        const latest = Math.max(...dayRows.map((p) => p.exitMin as number));
        tied = dayRows.filter((p) => p.exitMin === latest);
      }
    }
    const outcome = tied[0].outcome;
    if (tied.some((p) => p.outcome !== outcome)) return { kind: "unordered" };
    const prior = tied.reduce((a, b) => (b.trade.id > a.trade.id ? b : a));
    return { kind: "ordered", outcome, prior };
  });
}

export interface Reentry<E extends BehaviourEvent = BehaviourEvent> {
  loss: E;
  reentry: E;
  /** Minutes from the loss's exit to this entry (both stamps exist by construction). */
  gapMin: number;
}

/**
 * Same-day re-entries after a loss: the prior outcome is a LOSS that exited on
 * this trade's entry date. Ordered by construction (a same-day prior needs both
 * stamps), so the gap is real.
 */
export function sameDayReentries<E extends BehaviourEvent>(events: readonly E[], priors?: readonly Prior<E>[]): Reentry<E>[] {
  const ps = priors ?? priorOutcomes(events);
  const out: Reentry<E>[] = [];
  events.forEach((e, k) => {
    const p = ps[k];
    if (p.kind !== "ordered" || p.outcome !== "loss") return;
    if (p.prior.exitDate !== e.entryDate) return;
    out.push({ loss: p.prior, reentry: e, gapMin: Math.round(((e.entryMin as number) - (p.prior.exitMin as number)) * 100) / 100 });
  });
  return out;
}

/** {ordered, unordered} coverage of the prior-outcome question ("none" = first of its sequence). */
export function priorCoverage(priors: readonly Prior[]): { ordered: number; unordered: number; none: number } {
  let ordered = 0, unordered = 0, none = 0;
  for (const p of priors) {
    if (p.kind === "ordered") ordered++;
    else if (p.kind === "unordered") unordered++;
    else none++;
  }
  return { ordered, unordered, none };
}
