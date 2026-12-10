import "server-only";
import { cache } from "react";
import { and, eq, gte, inArray, max } from "drizzle-orm";
import { db } from "@/lib/db";
import { foContractMarks } from "@/lib/db/schema";
import { buildContractMarkMap, openFoUnderlyings, type ContractMark, type FoUnderlyingRow } from "@/lib/domain/contract-key";
import { todayIstIso } from "@/lib/domain/trading-day";

/**
 * v4.9.0 W2 FE-02 — the latest NSE F&O bhavcopy mark per contract, keyed by
 * `contractKeyOf` (lib/domain/contract-key.ts). MARKET DATA: the table has no
 * account_id, so there is nothing to scope (invariant 8 does not apply — the
 * TRADES that read it are scoped by their own query). Empty until the user
 * switches the F&O marks job on in Settings.
 *
 * ONE FILE IS READ: the newest stored session (`max(trad_dt)`). NSE lists every
 * live contract in every day's file (untraded ones included, ClsPric carried),
 * so the newest file holds the newest mark of every contract still trading; a
 * contract absent from it has expired. Reading every stored day instead cost
 * 7.4 s per render at 20 stored sessions (795,200 rows; probe 2026-12-10) and
 * grew by ~40,000 rows a day. Rows whose contract has already expired are
 * dropped as well: an expired contract's mark is never read as current.
 */
/**
 * The newest NSE session whose F&O marks are STORED (`max(trad_dt)`), or null
 * with none. What the Settings card shows (design review D6) — not the job's
 * `last_fo_marks_date` stamp, which a restore or a 0-row session can leave
 * pointing at a day the table does not hold. Read with the switch off too
 * (owner A-1: stored marks stay readable).
 */
export function getNewestFoMarksDate(): string | null {
  return db.select({ d: max(foContractMarks.tradDt) }).from(foContractMarks).get()?.d ?? null;
}

export function getContractMarkMap(trades: readonly FoUnderlyingRow[], today?: string): Map<string, ContractMark> {
  return readContractMarks(openFoUnderlyings(trades).join("\u0000"), today);
}

/**
 * Cached per (underlying set, day): the caller's OPEN derivative underlyings
 * only (`inArray`), so a render reads the handful of chains it holds, never the
 * whole file — 402 ms for an unfiltered newest session (39,760 rows) in the
 * box-1 probe. No open derivative → no query at all.
 */
const readContractMarks = cache((joined: string, today?: string): Map<string, ContractMark> => {
  const underlyings = joined ? joined.split("\u0000") : [];
  if (underlyings.length === 0) return new Map();
  // An open row past its expiry (not yet settled by the expiry engine) falls to
  // its close, then its entry — the same rungs as a contract never stored.
  // `today` is injectable for tests only; every page passes nothing.
  const from = today ?? todayIstIso();
  const newest = db.select({ d: max(foContractMarks.tradDt) }).from(foContractMarks).get()?.d ?? null;
  if (!newest) return new Map();
  const rows = db
    .select({
      tradDt: foContractMarks.tradDt,
      tckrSymb: foContractMarks.tckrSymb,
      instr: foContractMarks.instr,
      xpryDt: foContractMarks.xpryDt,
      actlXpryDt: foContractMarks.actlXpryDt,
      strikePaise: foContractMarks.strikePaise,
      optnTp: foContractMarks.optnTp,
      clsPric: foContractMarks.clsPric,
      sttlmPric: foContractMarks.sttlmPric,
      ttlTradgVol: foContractMarks.ttlTradgVol,
    })
    .from(foContractMarks)
    .where(and(eq(foContractMarks.tradDt, newest), gte(foContractMarks.actlXpryDt, from), inArray(foContractMarks.tckrSymb, underlyings)))
    .all();
  return buildContractMarkMap(rows);
});
