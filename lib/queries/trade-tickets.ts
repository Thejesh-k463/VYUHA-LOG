import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { foContractMarks, mtmPrices, tradeLegs, tradeTickets, trades, type TradeTicketRow } from "@/lib/db/schema";
import { buildAliasMap, resolveTicker } from "@/lib/analytics/aliases";
import { getAliases } from "./aliases";
import { getSelectedAccountId, getWriteAccountId } from "./accounts";
import { normalizeDate, todayIstIso } from "@/lib/domain/trading-day";
import { contractKeyOf } from "@/lib/domain/contract-key";
import {
  actualKeyCanon,
  decisionGap,
  fillOf,
  formatLead,
  isFoTicket,
  leadMs,
  matchTickets,
  provenPlanned,
  secondsOfTime,
  ticketStatus,
  verdictFor,
  type ExpiryPairRow,
  type FillInstant,
  type MatchDeps,
  type TicketForMatch,
  type TicketLink,
  type TradeForMatch,
} from "@/lib/domain/trade-ticket";

/**
 * Trade Tickets (v4.9.0 W2, FE-01) — the ONE reader/writer of `trade_tickets`
 * besides the lifecycle sites (account-delete, delete, Trash, backup).
 *
 * Scoping (invariants 8/9): reads go through getSelectedAccountId(); a write is
 * REFUSED under All accounts (0 is a view) and otherwise lands on
 * getWriteAccountId(). Server-owned fields: `created_at` (DB default, UTC,
 * immutable), `valid_through` (default today IST, never in the past),
 * `decision_price` (a stored quote for today or NULL — never the typed entry).
 * Levels are IMMUTABLE after the write; only the link, the grade, the thesis and
 * the cancel stamp change (an editable level would forge "planned").
 *
 * The matcher (`runTicketMatcher`) is registered on lib/import/after-commit.ts;
 * it is account-wide, idempotent and reads no clock.
 */

export const THESIS_GRADES = ["right", "partly", "wrong"] as const;
export type ThesisGrade = (typeof THESIS_GRADES)[number];

export type TicketResult<T = object> = ({ ok: true } & T) | { ok: false; message: string; forbidden?: boolean };

const ALL_VIEW_REFUSAL = "Pick an account — a ticket belongs to ONE book; the All-accounts view is a view, never a write target.";

/** The selected account's tickets, newest first (All accounts: every account's). */
export function listTickets(): TradeTicketRow[] {
  const accountId = getSelectedAccountId();
  const q = db.select().from(tradeTickets);
  return (accountId > 0 ? q.where(eq(tradeTickets.accountId, accountId)) : q)
    .orderBy(desc(tradeTickets.createdAt), desc(tradeTickets.id))
    .all();
}

export interface NewTicketInput {
  symbol: string;
  isin?: string | null;
  segment: string;
  exchange?: string | null;
  side: "long" | "short";
  contractExpiry?: string | null;
  strike?: number | null;
  optionType?: string | null;
  plannedEntry?: number | null;
  plannedSl?: number | null;
  plannedTarget?: number | null;
  plannedQty?: number | null;
  /** Rupees; only when the user typed a ₹ budget (null is not 0). */
  riskAmount?: number | null;
  validThrough?: string | null;
  thesis?: string | null;
}

const posOrNull = (v: number | null | undefined): number | null | "bad" =>
  v == null ? null : Number.isFinite(v) && v > 0 ? v : "bad";

/** Today's stored quote for the symbol, or null ("— no quote"). Never the typed entry. */
export function decisionQuote(symbol: string, today = todayIstIso()): { price: number; at: string } | null {
  const row = db
    .select({ price: mtmPrices.price, at: mtmPrices.updatedAt })
    .from(mtmPrices)
    .where(and(eq(sql`upper(${mtmPrices.symbol})`, symbol.trim().toUpperCase()), eq(mtmPrices.asOfDate, today)))
    .orderBy(desc(mtmPrices.updatedAt))
    .get();
  return row && row.price > 0 ? { price: row.price, at: row.at } : null;
}

export function createTicket(input: NewTicketInput, now = new Date()): TicketResult<{ id: number }> {
  if (getSelectedAccountId() === 0) return { ok: false, message: ALL_VIEW_REFUSAL, forbidden: true };
  let accountId: number;
  try {
    accountId = getWriteAccountId();
  } catch {
    return { ok: false, message: ALL_VIEW_REFUSAL, forbidden: true };
  }
  const symbol = input.symbol.trim().toUpperCase();
  if (!symbol) return { ok: false, message: "A ticket needs a symbol." };
  const today = todayIstIso(now);
  const validThrough = input.validThrough?.trim() || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validThrough)) return { ok: false, message: "Valid through must be YYYY-MM-DD." };
  if (validThrough < today) return { ok: false, message: "Valid through cannot be before today." };
  const fo = isFoTicket({ segment: input.segment, contractExpiry: input.contractExpiry ?? null, optionType: input.optionType ?? null });
  if (fo && !input.contractExpiry) return { ok: false, message: "An F&O ticket needs the contract expiry." };
  const levels = [input.plannedEntry, input.plannedSl, input.plannedTarget, input.plannedQty, input.riskAmount, input.strike].map(posOrNull);
  if (levels.includes("bad")) return { ok: false, message: "Levels, quantity and risk budget must be positive numbers or blank." };
  const [plannedEntry, plannedSl, plannedTarget, plannedQty, riskAmount, strike] = levels as (number | null)[];
  const quote = fo ? null : decisionQuote(symbol, today);
  const row = db
    .insert(tradeTickets)
    .values({
      accountId,
      symbol,
      isin: input.isin?.trim().toUpperCase() || null,
      segment: input.segment,
      exchange: input.exchange ?? null,
      side: input.side,
      contractExpiry: input.contractExpiry ?? null,
      strike,
      optionType: input.optionType ?? null,
      plannedEntry,
      plannedSl,
      plannedTarget,
      plannedQty,
      decisionPrice: quote?.price ?? null,
      decisionPriceAt: quote?.at ?? null,
      riskAmount,
      validThrough,
      thesis: input.thesis?.trim() || null,
    })
    .returning({ id: tradeTickets.id })
    .get();
  return { ok: true, id: row.id };
}

/** A ticket of the SELECTED account (writes never reach another book). */
function ownTicket(id: number): TradeTicketRow | TicketResult {
  const accountId = getSelectedAccountId();
  if (accountId === 0) return { ok: false, message: ALL_VIEW_REFUSAL, forbidden: true };
  const row = db.select().from(tradeTickets).where(and(eq(tradeTickets.id, id), eq(tradeTickets.accountId, accountId))).get();
  return row ?? { ok: false, message: "No such ticket in this account." };
}

const isRow = (x: TradeTicketRow | TicketResult): x is TradeTicketRow => "id" in x && "accountId" in x;
const stamp = () => sql`datetime('now')`;

export function cancelTicket(id: number): TicketResult {
  const k = ownTicket(id);
  if (!isRow(k)) return k;
  if (k.matchedTradeId != null) return { ok: false, message: "A matched ticket cannot be cancelled — unlink it first." };
  db.update(tradeTickets).set({ cancelledAt: stamp(), updatedAt: stamp() }).where(eq(tradeTickets.id, id)).run();
  return { ok: true };
}

export function gradeTicket(id: number, grade: ThesisGrade, note: string | null): TicketResult {
  const k = ownTicket(id);
  if (!isRow(k)) return k;
  if (k.matchedTradeId == null) return { ok: false, message: "Grade a ticket once it is matched to a closed trade." };
  const t = db.select({ isOpen: trades.isOpen }).from(trades).where(eq(trades.id, k.matchedTradeId)).get();
  if (!t || t.isOpen) return { ok: false, message: "Grade the thesis once the trade is closed." };
  db.update(tradeTickets)
    .set({ grade, gradeNote: note?.trim() || null, gradedAt: stamp(), updatedAt: stamp() })
    .where(eq(tradeTickets.id, id))
    .run();
  return { ok: true };
}

/**
 * The grade note on its own (v4.9.0, owner 2026-12-10: "Yes, allow it (Recommended)", UB-F5):
 * the same preconditions as gradeTicket, but `grade` and `gradedAt` are left as they are, so a
 * note never invents a grade and never re-stamps one. Like a grade, the note stays with the
 * ticket across an unlink / relink (existing behaviour, unchanged).
 */
export function setGradeNote(id: number, note: string | null): TicketResult {
  const k = ownTicket(id);
  if (!isRow(k)) return k;
  if (k.matchedTradeId == null) return { ok: false, message: "Add a note once the ticket is matched to a closed trade." };
  const t = db.select({ isOpen: trades.isOpen }).from(trades).where(eq(trades.id, k.matchedTradeId)).get();
  if (!t || t.isOpen) return { ok: false, message: "Add a note once the trade is closed." };
  db.update(tradeTickets).set({ gradeNote: note?.trim() || null, updatedAt: stamp() }).where(eq(tradeTickets.id, id)).run();
  return { ok: true };
}

export function setThesis(id: number, thesis: string | null): TicketResult {
  const k = ownTicket(id);
  if (!isRow(k)) return k;
  db.update(tradeTickets).set({ thesis: thesis?.trim() || null, updatedAt: stamp() }).where(eq(tradeTickets.id, id)).run();
  return { ok: true };
}

/** Manual link: same account, trade not linked by another ticket. The verdict stays derived ("written after the fill" when it was). */
export function linkTicket(id: number, tradeId: number): TicketResult {
  const k = ownTicket(id);
  if (!isRow(k)) return k;
  const t = db.select({ id: trades.id, accountId: trades.accountId }).from(trades).where(eq(trades.id, tradeId)).get();
  if (!t || t.accountId !== k.accountId) return { ok: false, message: "That trade is not in this ticket's account." };
  const other = db.select({ id: tradeTickets.id }).from(tradeTickets).where(eq(tradeTickets.matchedTradeId, tradeId)).get();
  if (other && other.id !== id) return { ok: false, message: "That trade is already linked to another ticket." };
  db.update(tradeTickets)
    .set({ matchedTradeId: tradeId, matchSource: "manual", matchedAt: stamp(), cancelledAt: null, updatedAt: stamp() })
    .where(eq(tradeTickets.id, id))
    .run();
  return { ok: true };
}

/** Unlink; auto-match is switched OFF for this ticket so the matcher never re-links what the user undid. */
export function unlinkTicket(id: number): TicketResult {
  const k = ownTicket(id);
  if (!isRow(k)) return k;
  db.update(tradeTickets)
    .set({ matchedTradeId: null, matchSource: null, matchedAt: null, autoMatchOff: true, updatedAt: stamp() })
    .where(eq(tradeTickets.id, id))
    .run();
  return { ok: true };
}

/**
 * Fix lane D1: the stored bhavcopy rows that state a holiday-shifted contract's TWO expiries, for the open F&O
 * tickets' underlyings only, plus every row whose ACTUAL day is one of those scheduled days (so `actualKeyCanon`
 * can refuse to join a real contract expiring on that day). No open F&O ticket or no shifted row → no query / [].
 */
function expiryPairRows(underlyings: readonly string[]): ExpiryPairRow[] {
  if (underlyings.length === 0) return [];
  const cols = {
    tckrSymb: foContractMarks.tckrSymb,
    instr: foContractMarks.instr,
    xpryDt: foContractMarks.xpryDt,
    actlXpryDt: foContractMarks.actlXpryDt,
    strikePaise: foContractMarks.strikePaise,
    optnTp: foContractMarks.optnTp,
  };
  const inChains = inArray(sql`upper(${foContractMarks.tckrSymb})`, [...underlyings]);
  const shifted = db
    .selectDistinct(cols)
    .from(foContractMarks)
    .where(and(inChains, ne(foContractMarks.xpryDt, foContractMarks.actlXpryDt)))
    .all();
  if (shifted.length === 0) return [];
  const scheduledDays = [...new Set(shifted.map((r) => r.xpryDt))];
  const onThoseDays = db
    .selectDistinct(cols)
    .from(foContractMarks)
    .where(and(inChains, inArray(foContractMarks.actlXpryDt, scheduledDays)))
    .all();
  return [...shifted, ...onThoseDays] as ExpiryPairRow[];
}

/** The matcher's identity deps for `open` (also the Trash relink gate's — lib/trash.ts, SA-F3). */
export function matchDeps(open: readonly TicketForMatch[]): MatchDeps {
  const aliases = buildAliasMap(getAliases());
  const foUnderlyings = [...new Set(open.filter(isFoTicket).map((k) => k.symbol.trim().toUpperCase()))].sort();
  // F&O identity = B-MKT's NSE contract key (lib/domain/contract-key.ts); a contract it cannot key never links.
  // D1: a key is compared at the contract's ACTUAL expiry when a stored bhavcopy row states the pair.
  return {
    canonTicker: ({ symbol }) => resolveTicker(symbol.trim(), aliases),
    contractKeyOf,
    actualKeyOf: actualKeyCanon(expiryPairRows(foUnderlyings)),
  };
}

const ticketForMatch = (r: TradeTicketRow): TicketForMatch => ({
  id: r.id,
  accountId: r.accountId,
  createdAt: r.createdAt,
  symbol: r.symbol,
  isin: r.isin,
  segment: r.segment,
  exchange: r.exchange,
  side: r.side,
  contractExpiry: r.contractExpiry,
  strike: r.strike,
  optionType: r.optionType,
  validThrough: r.validThrough,
  matchedTradeId: r.matchedTradeId,
  cancelledAt: r.cancelledAt,
  autoMatchOff: r.autoMatchOff,
});

const TRADE_COLS = {
  id: trades.id,
  accountId: trades.accountId,
  symbol: trades.symbol,
  isin: trades.isin,
  instrumentType: trades.instrumentType,
  side: trades.side,
  buyQty: trades.buyQty,
  sellQty: trades.sellQty,
  buyDate: trades.buyDate,
  sellDate: trades.sellDate,
  entryTime: trades.entryTime,
  exitTime: trades.exitTime,
  expiry: trades.expiry,
  strike: trades.strike,
  optionType: trades.optionType,
  exchange: trades.exchange,
};

/**
 * Auto-link open tickets to their fills. `accountId` null = every account
 * (manual entry passes none) — each ticket still matches only its own account's
 * trades. Idempotent: a second run returns []. Reads no clock.
 */
export function runTicketMatcher(accountId: number | null): TicketLink[] {
  const where = and(
    isNull(tradeTickets.matchedTradeId),
    isNull(tradeTickets.cancelledAt),
    eq(tradeTickets.autoMatchOff, false),
    accountId != null && accountId > 0 ? eq(tradeTickets.accountId, accountId) : undefined,
  );
  const open = db.select().from(tradeTickets).where(where).all();
  if (open.length === 0) return [];
  const accounts = [...new Set(open.map((k) => k.accountId))];
  const book: TradeForMatch[] = db.select(TRADE_COLS).from(trades).where(inArray(trades.accountId, accounts)).all();
  const linked = new Set(
    db
      .select({ id: tradeTickets.matchedTradeId })
      .from(tradeTickets)
      .where(isNotNull(tradeTickets.matchedTradeId))
      .all()
      .map((r) => r.id as number),
  );
  const forMatch = open.map(ticketForMatch);
  const links = matchTickets(forMatch, book, linked, matchDeps(forMatch));
  if (links.length === 0) return [];
  db.transaction((tx) => {
    for (const l of links) {
      tx.update(tradeTickets)
        .set({ matchedTradeId: l.tradeId, matchSource: "auto", matchedAt: stamp(), updatedAt: stamp() })
        .where(and(eq(tradeTickets.id, l.ticketId), isNull(tradeTickets.matchedTradeId)))
        .run();
    }
  });
  return links;
}

/**
 * One ticket as the list renders it — every figure DERIVED at read time
 * (verdict, lead, status, decision gap); nothing here is stored. No
 * counterfactual P&L (invariant 6): levels planned vs fill, the per-unit and %
 * gap fill vs decision price, the trade's OWN R, the user's grade.
 */
export interface TicketView {
  id: number;
  createdAt: string;
  symbol: string;
  segment: string;
  side: "long" | "short";
  contractExpiry: string | null;
  strike: number | null;
  optionType: string | null;
  plannedEntry: number | null;
  plannedSl: number | null;
  plannedTarget: number | null;
  plannedQty: number | null;
  /** Rupees, or null when no budget was typed (null is not 0). */
  riskAmount: number | null;
  decisionPrice: number | null;
  decisionPriceAt: string | null;
  validThrough: string;
  thesis: string | null;
  status: "waiting" | "matched" | "expired" | "cancelled";
  matchSource: "auto" | "manual" | null;
  grade: string | null;
  gradeNote: string | null;
  trade: {
    id: number;
    symbol: string;
    fillDate: string | null;
    fillPrice: number;
    isOpen: boolean;
    rMultiple: number | null;
    verdict: "planned" | "unproven" | "after" | null;
    /** "2h 13m" when the ticket preceded a timed fill; null otherwise. */
    lead: string | null;
    gap: { perUnit: number; pct: number } | null;
  } | null;
}

/**
 * The earliest kind='entry' leg per trade, by (tradeDate, seq, id) — `seq` is the
 * execution order across BOTH kinds and a tranche's date can be edited, so the
 * day decides first. Trades with no legs are absent (the caller reads the parent).
 */
function firstEntryLegs(tradeIds: readonly number[]): Map<number, { tradeDate: string; tradeTime: string | null; price: number }> {
  const out = new Map<number, { tradeDate: string; tradeTime: string | null; price: number; seq: number; id: number; day: string }>();
  for (let i = 0; i < tradeIds.length; i += 500) {
    const legs = db
      .select({ id: tradeLegs.id, tradeId: tradeLegs.tradeId, seq: tradeLegs.seq, tradeDate: tradeLegs.tradeDate, tradeTime: tradeLegs.tradeTime, price: tradeLegs.price })
      .from(tradeLegs)
      .where(and(inArray(tradeLegs.tradeId, tradeIds.slice(i, i + 500)), eq(tradeLegs.kind, "entry")))
      .all();
    for (const l of legs) {
      const day = normalizeDate(l.tradeDate) ?? l.tradeDate;
      const cur = out.get(l.tradeId);
      const earlier = !cur || day < cur.day || (day === cur.day && (l.seq < cur.seq || (l.seq === cur.seq && l.id < cur.id)));
      if (earlier) out.set(l.tradeId, { ...l, day });
    }
  }
  return out;
}

/** The selected account's tickets with their derived read (All accounts: every account's, read-only). */
export function listTicketViews(today = todayIstIso()): TicketView[] {
  const rows = listTickets();
  const ids = rows.map((r) => r.matchedTradeId).filter((x): x is number => x != null);
  const byId = new Map(
    ids.length === 0
      ? []
      : db
          .select({ ...TRADE_COLS, isOpen: trades.isOpen, avgBuyPrice: trades.avgBuyPrice, avgSellPrice: trades.avgSellPrice, rMultiple: trades.rMultiple })
          .from(trades)
          .where(inArray(trades.id, ids))
          .all()
          .map((r) => [r.id, r] as const),
  );
  const firstEntry = firstEntryLegs(ids);
  return rows.map((k) => {
    const t = k.matchedTradeId != null ? byId.get(k.matchedTradeId) : undefined;
    let trade: TicketView["trade"] = null;
    if (t) {
      // D9 / MA-F2: a ticket plans the FIRST fill, so a staged ladder's fill is its
      // earliest entry tranche — price, day AND time — not the parent's weighted
      // average of every tranche; no legs → the parent's average for the side.
      const leg = firstEntry.get(t.id);
      const fill: FillInstant = leg
        ? { date: normalizeDate(leg.tradeDate), seconds: secondsOfTime(leg.tradeTime) }
        : fillOf(t);
      const fillPrice = leg ? leg.price : k.side === "short" ? t.avgSellPrice : t.avgBuyPrice;
      const ms = leadMs(k.createdAt, fill);
      trade = {
        id: t.id,
        symbol: t.symbol,
        fillDate: fill.date,
        fillPrice,
        isOpen: t.isOpen,
        rMultiple: t.rMultiple,
        verdict: verdictFor(k.createdAt, fill),
        lead: ms != null && ms > 0 ? formatLead(ms) : null,
        gap: decisionGap(k.side, fillPrice, k.decisionPrice),
      };
    }
    return {
      id: k.id,
      createdAt: k.createdAt,
      symbol: k.symbol,
      segment: k.segment,
      side: k.side,
      contractExpiry: k.contractExpiry,
      strike: k.strike,
      optionType: k.optionType,
      plannedEntry: k.plannedEntry,
      plannedSl: k.plannedSl,
      plannedTarget: k.plannedTarget,
      plannedQty: k.plannedQty,
      riskAmount: k.riskAmount,
      decisionPrice: k.decisionPrice,
      decisionPriceAt: k.decisionPriceAt,
      validThrough: k.validThrough,
      thesis: k.thesis,
      status: ticketStatus(k, today),
      matchSource: k.matchSource,
      grade: k.grade,
      gradeNote: k.gradeNote,
      trade,
    };
  });
}

/**
 * LB-08 — provenPlanned over a window's CLOSED trades (already account-scoped by
 * the caller's read): K planned before the fill, of N closed, plus coverage.
 * Tickets are read by the trades' own ids, so the scope is the caller's.
 */
export function provenPlannedFor(closed: readonly TradeForMatch[]): ReturnType<typeof provenPlanned> {
  const ids = closed.map((t) => t.id);
  const links: { matchedTradeId: number | null; createdAt: string }[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    links.push(
      ...db
        .select({ matchedTradeId: tradeTickets.matchedTradeId, createdAt: tradeTickets.createdAt })
        .from(tradeTickets)
        .where(inArray(tradeTickets.matchedTradeId, ids.slice(i, i + 500)))
        .all(),
    );
  }
  return provenPlanned(closed, links);
}

export { fillOf };
