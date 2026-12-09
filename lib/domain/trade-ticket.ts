// Trade Ticket (v4.9.0 W2, FE-01) — the PURE half: when a plan written down
// before the fill is PROVEN to be before it, and which fill a ticket belongs to.
//
// No DB, no React, NO CLOCK (invariant 2). The matcher reads only the ticket's
// own stored `created_at`, the trade's own fill date/time and (F&O, fix lane D1)
// the expiry pairs of the stored bhavcopy rows, so a re-import of the same book
// over the same stored market data makes the same links whatever day it runs.
//
// THE VERDICT IS DERIVED, never stored (W2-A design review):
//   planned   — the ticket was written STRICTLY BEFORE the first entry fill;
//   unproven  — written on the fill's IST day and the fill states no time: the
//               order of the two cannot be shown, so it is never "planned";
//   after     — written after the fill: never auto-linked; a manual link reads
//               "written after the fill" forever.
//
// Identity (W2-A): same account, same side, same instrument CLASS first (the
// trade's `symbol` is the UNDERLYING, so a RELIANCE option must never match a
// RELIANCE equity ticket), then ISIN when both carry one, else the canonical
// ticker through the caller's alias chain (never the raw string). F&O matches
// only through the injected `contractKeyOf` (lib/domain/contract-key.ts, B-MKT's,
// injected by lib/queries/trade-tickets.ts); without it, without a ticket expiry,
// or for a contract the key cannot identify (null), an F&O ticket never auto-links.
// A holiday-shifted contract's scheduled and actual days are ONE contract only
// when a stored bhavcopy row states that pair (`actualKeyCanon`, fix lane D1).
//
// The staged first entry: the parent row's opening date + `entryTime` ARE the
// seq-1 entry leg (lib/domain/staged.ts parentAggregate), so a pyramid add is
// never a fill a ticket can claim (invariant 4/5 — the parent is the aggregate).

import { canonicalIsin } from "./isin";
import { foRowContractKeys, type FoRowIdentity } from "./contract-key";
import { entryDateOf, sideOf } from "./side";
import { istWallClockIso, normalizeDate, todayIstIso } from "./trading-day";

export type TicketVerdict = "planned" | "unproven" | "after";

export interface TicketForMatch {
  id: number;
  accountId: number;
  /** UTC `datetime('now')` text: `YYYY-MM-DD HH:MM:SS` (no zone). */
  createdAt: string;
  symbol: string;
  isin: string | null;
  segment: string;
  exchange?: string | null;
  side: "long" | "short";
  contractExpiry: string | null;
  strike: number | null;
  optionType: string | null;
  /** IST date `YYYY-MM-DD`, inclusive. */
  validThrough: string;
  matchedTradeId: number | null;
  cancelledAt: string | null;
  autoMatchOff: boolean;
}

export interface TradeForMatch {
  id: number;
  accountId: number;
  symbol: string;
  isin: string | null;
  instrumentType: string;
  side: string | null;
  buyQty: number;
  sellQty: number;
  buyDate: string | null;
  sellDate: string | null;
  entryTime: string | null;
  /** The closing fill's time; read only to prove a short's entry time is its sale's. */
  exitTime?: string | null;
  expiry: string | null;
  strike: number | null;
  optionType: string | null;
  exchange?: string | null;
  importNotes?: string | null;
}

export interface ContractFacts {
  symbol: string;
  /** option | future (the trade's own column; a ticket states it by its option type). */
  instrumentType: string;
  exchange: string | null;
  expiry: string | null;
  strike: number | null;
  optionType: string | null;
}

export interface MatchDeps {
  /** Canonical ticker of an equity identity (user alias chain, then the bundled ISIN map). */
  canonTicker: (x: { symbol: string; isin: string | null }) => string;
  /** B-MKT's contract key; absent = F&O never matches. Null = the contract is not identified. */
  contractKeyOf?: (c: ContractFacts) => string | null;
  /**
   * A contract key → the key of the SAME contract under its ACTUAL expiry (fix lane D1). A holiday-shifted
   * contract has two days (NSE's scheduled XpryDt and actual FininstrmActlXpryDt) and a journal row may carry
   * either; only a stored bhavcopy row states the pair (`actualKeyCanon`). Absent = keys compare as written.
   */
  actualKeyOf?: (key: string) => string;
}

/** One stored bhavcopy row's identity — the slice `actualKeyCanon` reads (`FoRowIdentity`). */
export type ExpiryPairRow = FoRowIdentity;

/**
 * Fix lane D1 — the canonicaliser `MatchDeps.actualKeyOf` wants, from stored bhavcopy rows (`fo_contract_marks`).
 * A row whose scheduled day differs from its actual day maps its SCHEDULED key to its ACTUAL key; every other key
 * maps to itself. Two different contracts are never joined:
 *   - a key that is itself some row's ACTUAL key stays itself (a real contract expiring that day exists — the
 *     22-Dec weekly is never re-read as the 28-Dec contract);
 *   - a scheduled key that two rows map to two different actual keys stays itself (ambiguous → no twin).
 * The trade row alone cannot tell (it carries one day): without the row, the two days are two contracts.
 */
export function actualKeyCanon(rows: readonly ExpiryPairRow[]): (key: string) => string {
  const actual = new Set<string>();
  const twins = new Map<string, Set<string>>();
  for (const r of rows) {
    const keys = foRowContractKeys(r);
    if (keys.length === 0) continue;
    actual.add(keys[0]); // foRowContractKeys lists the ACTUAL day first
    if (keys.length === 2) {
      const s = twins.get(keys[1]) ?? new Set<string>();
      s.add(keys[0]);
      twins.set(keys[1], s);
    }
  }
  return (key) => {
    const s = twins.get(key);
    return !s || s.size !== 1 || actual.has(key) ? key : [...s][0];
  };
}

export interface TicketLink {
  ticketId: number;
  tradeId: number;
}

/** Parse SQLite's UTC `datetime('now')` text as UTC (a bare `new Date` reads it as LOCAL). */
export function parseSqliteUtc(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = s.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) {
    const d = s.trim().match(/^\d{4}-\d{2}-\d{2}$/) ? new Date(`${s.trim()}T00:00:00Z`) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  }
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4] ?? "00"}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The IST calendar day an instant falls on. */
export function istDayOf(d: Date): string {
  return todayIstIso(d);
}

/** `HH:MM` or `HH:MM:SS` (optionally longer) → seconds after midnight; anything else → null (no time). */
export function secondsOfTime(t: string | null | undefined): number | null {
  if (!t) return null;
  const m = t.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [h, mi, se] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (h > 23 || mi > 59 || se > 59) return null;
  return h * 3600 + mi * 60 + se;
}

export interface FillInstant {
  /** ISO IST day of the first entry fill, or null when the row states none. */
  date: string | null;
  /** Seconds after IST midnight, or null when the row states no (readable) time. */
  seconds: number | null;
}

/**
 * The FIRST entry fill of a trade (a short opens on its sale).
 *
 * A SHORT's `entryTime` is trusted only when it is PROVABLY the opening sale's:
 * a same-day round trip whose entry time is not after its exit time. One
 * importer path (lib/import/parsers/zerodha.ts tradewise sheet, `entryTime` =
 * first BUY time) stores the COVER's time there for a short, and a ticket
 * written between the sale and the cover would then read "planned". Untrusted
 * reads as no time: on the fill's own day the verdict is "unproven", never
 * "planned" (a question is better than a confident wrong answer).
 */
export function fillOf(t: TradeForMatch): FillInstant {
  const date = normalizeDate(entryDateOf(t) ?? null);
  if (!date) return { date, seconds: null };
  const en = secondsOfTime(t.entryTime);
  if (sideOf(t) !== "short") return { date, seconds: en };
  const ex = secondsOfTime(t.exitTime ?? null);
  const sameDay = normalizeDate(t.buyDate ?? null) === normalizeDate(t.sellDate ?? null);
  return { date, seconds: sameDay && en != null && ex != null && en <= ex ? en : null };
}

/** The fill as an instant, when both its day and time are stated. */
export function fillInstantMs(f: FillInstant): number | null {
  if (!f.date || f.seconds == null) return null;
  return Date.parse(istWallClockIso(f.date, "00:00")) + f.seconds * 1000;
}

/**
 * planned / unproven / after for a ticket written at `createdAtUtc` against a fill.
 * Null when either side states no day (nothing can be said).
 */
export function verdictFor(createdAtUtc: string, fill: FillInstant): TicketVerdict | null {
  const created = parseSqliteUtc(createdAtUtc);
  if (!created || !fill.date) return null;
  const day = istDayOf(created);
  if (day < fill.date) return "planned";
  if (day > fill.date) return "after";
  const at = fillInstantMs(fill);
  if (at == null) return "unproven";
  return created.getTime() < at ? "planned" : "after";
}

/** Milliseconds the ticket preceded the fill ("before the fill by 2h 13m"); null without a fill instant. */
export function leadMs(createdAtUtc: string, fill: FillInstant): number | null {
  const created = parseSqliteUtc(createdAtUtc);
  const at = fillInstantMs(fill);
  return created && at != null ? at - created.getTime() : null;
}

/** "2h 13m" / "3d 4h" / "45m" — a positive lead only. */
export function formatLead(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ${min % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** F&O when the segment is not an `eq_*` one or a contract field is set. */
export function isFoTicket(t: Pick<TicketForMatch, "segment" | "contractExpiry" | "optionType">): boolean {
  return !t.segment.startsWith("eq_") || t.contractExpiry != null || t.optionType != null;
}

const isFoTrade = (t: TradeForMatch): boolean => t.instrumentType !== "equity";

/** Whether the ticket and the trade name the same instrument (class first). */
export function sameInstrument(k: TicketForMatch, t: TradeForMatch, deps: MatchDeps): boolean {
  const fo = isFoTicket(k);
  if (fo !== isFoTrade(t)) return false;
  if (fo) {
    if (!deps.contractKeyOf || !k.contractExpiry) return false;
    const a = deps.contractKeyOf({
      symbol: k.symbol,
      instrumentType: k.optionType ? "option" : "future",
      exchange: k.exchange ?? null,
      expiry: k.contractExpiry,
      strike: k.strike,
      optionType: k.optionType,
    });
    const b = deps.contractKeyOf({
      symbol: t.symbol,
      instrumentType: t.instrumentType,
      exchange: t.exchange ?? null,
      expiry: t.expiry,
      strike: t.strike,
      optionType: t.optionType,
    });
    if (a == null || b == null) return false;
    // D1: either of the contract's two expiries agrees — both keys read at the contract's ACTUAL day.
    const canon = deps.actualKeyOf ?? ((k: string) => k);
    return canon(a) === canon(b);
  }
  const ia = canonicalIsin(k.isin);
  const ib = canonicalIsin(t.isin);
  if (ia && ib) return ia === ib;
  return deps.canonTicker({ symbol: k.symbol, isin: k.isin }) === deps.canonTicker({ symbol: t.symbol, isin: t.isin });
}

/** Whether `k` may AUTO-link to `t` (identity, side, open ticket, timing, validity). */
export function autoEligible(k: TicketForMatch, t: TradeForMatch, deps: MatchDeps): boolean {
  if (k.accountId !== t.accountId) return false;
  if (k.matchedTradeId != null || k.cancelledAt != null || k.autoMatchOff) return false;
  if (k.side !== sideOf(t)) return false;
  const fill = fillOf(t);
  if (!fill.date || fill.date > k.validThrough) return false;
  const v = verdictFor(k.createdAt, fill);
  if (v == null || v === "after") return false;
  return sameInstrument(k, t, deps);
}

/**
 * THE MATCHER. Fills in time order (day, then stated time — an untimed fill
 * first on its day —, then trade id); each takes the LATEST eligible ticket
 * (latest `created_at`; a tie goes to the HIGHER id, the later written).
 * One-to-one: a trade already in `linkedTradeIds` (or linked here) and a
 * ticket already linked are both out. Idempotent: run on its own output it
 * returns no new link.
 */
export function matchTickets(
  tickets: readonly TicketForMatch[],
  trades: readonly TradeForMatch[],
  linkedTradeIds: ReadonlySet<number>,
  deps: MatchDeps,
): TicketLink[] {
  const open = tickets.filter((k) => k.matchedTradeId == null && k.cancelledAt == null && !k.autoMatchOff);
  if (open.length === 0) return [];
  const taken = new Set<number>();
  const usedTrades = new Set<number>(linkedTradeIds);
  const order = trades
    .filter((t) => !usedTrades.has(t.id))
    .map((t) => ({ t, f: fillOf(t) }))
    .filter((x) => x.f.date != null)
    .sort((a, b) =>
      a.f.date! < b.f.date! ? -1 : a.f.date! > b.f.date! ? 1 : (a.f.seconds ?? -1) - (b.f.seconds ?? -1) || a.t.id - b.t.id,
    );
  const links: TicketLink[] = [];
  for (const { t } of order) {
    let best: TicketForMatch | null = null;
    let bestAt = -Infinity;
    for (const k of open) {
      if (taken.has(k.id) || !autoEligible(k, t, deps)) continue;
      const at = parseSqliteUtc(k.createdAt)?.getTime() ?? -Infinity;
      if (best == null || at > bestAt || (at === bestAt && k.id > best.id)) {
        best = k;
        bestAt = at;
      }
    }
    if (best) {
      taken.add(best.id);
      usedTrades.add(t.id);
      links.push({ ticketId: best.id, tradeId: t.id });
    }
  }
  return links;
}

/** The fill-vs-decision gap: per unit and %, signed so POSITIVE = worse for the side. Null without a decision price. */
export function decisionGap(side: "long" | "short", fillPrice: number, decisionPrice: number | null): { perUnit: number; pct: number } | null {
  if (decisionPrice == null || !(decisionPrice > 0) || !Number.isFinite(fillPrice)) return null;
  const raw = side === "long" ? fillPrice - decisionPrice : decisionPrice - fillPrice;
  return { perUnit: Math.round(raw * 100) / 100, pct: Math.round((raw / decisionPrice) * 10000) / 100 };
}

export type TicketStatus = "waiting" | "matched" | "expired" | "cancelled";

/** The list chip. `today` is the caller's IST day (the clock lives outside). */
export function ticketStatus(k: Pick<TicketForMatch, "matchedTradeId" | "cancelledAt" | "validThrough">, today: string): TicketStatus {
  if (k.cancelledAt != null) return "cancelled";
  if (k.matchedTradeId != null) return "matched";
  return k.validThrough < today ? "expired" : "waiting";
}

/**
 * LB-08 — provenPlanned: K of N CLOSED trades whose linked ticket was written
 * before the fill (verdict "planned"). `coverage` = linked / closed. "Planned"
 * is reserved for this figure; the process score's plannedComponent keeps its
 * own (unchanged) numerator.
 */
export function provenPlanned(
  closed: readonly TradeForMatch[],
  tickets: readonly Pick<TicketForMatch, "matchedTradeId" | "createdAt">[],
): { planned: number; linked: number; closed: number; coverage: number | null } {
  const byTrade = new Map<number, string>();
  for (const k of tickets) if (k.matchedTradeId != null) byTrade.set(k.matchedTradeId, k.createdAt);
  let planned = 0;
  let linked = 0;
  for (const t of closed) {
    const at = byTrade.get(t.id);
    if (at == null) continue;
    linked++;
    if (verdictFor(at, fillOf(t)) === "planned") planned++;
  }
  return { planned, linked, closed: closed.length, coverage: closed.length > 0 ? linked / closed.length : null };
}
