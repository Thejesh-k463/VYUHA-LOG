import "server-only";
import { and, asc, desc, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { foContractMarks, priceHistory } from "@/lib/db/schema";
import { contractKeyOf, foRowContractKeys, type ContractKeyInput } from "@/lib/domain/contract-key";
import { GAP_MIN_SESSIONS, type GapBar } from "@/lib/live/heat";

/**
 * v4.9.0 W2 FE-05 — each open row's OWN overnight-gap series for the heat
 * triple (`gapHeat` in lib/live/heat.ts), read ONCE for the desk and /risk.
 *
 *   equity      price_history: this session's open vs the previous stored
 *               session's close, the newest GAP_SESSIONS pairs;
 *   derivative  its OWN contract only (fo_contract_marks, keyed by
 *               `contractKeyOf`): NSE's opn_pric vs prvs_clsg_pric, per stored
 *               day (the job keeps 60). Never the underlying's series — a
 *               premium does not gap like its index.
 * A row without enough of its own series gets fewer than GAP_MIN_SESSIONS gaps
 * and `gapHeat` reports it as not measured. MARKET DATA only (no account_id):
 * the ROWS come from the caller's account-scoped read.
 */
export const GAP_SESSIONS = 60;

export interface GapSeriesRow extends ContractKeyInput {
  id: number;
  symbol: string;
}

export function getGapSeries(rows: readonly GapSeriesRow[]): Map<number, GapBar[]> {
  const out = new Map<number, GapBar[]>();
  const equities = rows.filter((r) => r.instrumentType === "equity");
  const contracts = rows
    .map((r) => ({ r, key: r.instrumentType === "equity" ? null : contractKeyOf(r) }))
    .filter((x): x is { r: GapSeriesRow; key: string } => x.key !== null);

  if (equities.length > 0) {
    const symbols = [...new Set(equities.map((r) => r.symbol.trim().toUpperCase()))];
    const bars = db
      .select({ symbol: priceHistory.symbol, open: priceHistory.open, close: priceHistory.close })
      .from(priceHistory)
      .where(inArray(priceHistory.symbol, symbols))
      .orderBy(asc(priceHistory.symbol), asc(priceHistory.date))
      .all();
    const bySymbol = new Map<string, GapBar[]>();
    let prev: { symbol: string; close: number | null } | null = null;
    for (const b of bars) {
      const sym = b.symbol.toUpperCase();
      if (prev && prev.symbol === sym && prev.close !== null && b.open !== null) {
        const arr = bySymbol.get(sym) ?? [];
        arr.push({ open: b.open, prevClose: prev.close });
        bySymbol.set(sym, arr);
      }
      prev = { symbol: sym, close: b.close };
    }
    for (const r of equities) out.set(r.id, (bySymbol.get(r.symbol.trim().toUpperCase()) ?? []).slice(-GAP_SESSIONS));
  }

  if (contracts.length > 0) {
    const underlyings = [...new Set(contracts.map((c) => c.r.symbol.trim().toUpperCase()))];
    const expiries = [...new Set(contracts.map((c) => c.r.expiry as string))];
    const strikes = [...new Set(contracts.map((c) => c.r.strike).filter((s): s is number => s != null).map((s) => Math.round(s * 100)))];
    const marks = db
      .select({
        tradDt: foContractMarks.tradDt,
        tckrSymb: foContractMarks.tckrSymb,
        instr: foContractMarks.instr,
        xpryDt: foContractMarks.xpryDt,
        actlXpryDt: foContractMarks.actlXpryDt,
        strikePaise: foContractMarks.strikePaise,
        optnTp: foContractMarks.optnTp,
        opnPric: foContractMarks.opnPric,
        prvsClsgPric: foContractMarks.prvsClsgPric,
      })
      .from(foContractMarks)
      .where(
        and(
          inArray(foContractMarks.tckrSymb, underlyings),
          or(inArray(foContractMarks.actlXpryDt, expiries), inArray(foContractMarks.xpryDt, expiries)),
          strikes.length ? or(isNull(foContractMarks.strikePaise), inArray(foContractMarks.strikePaise, strikes)) : isNull(foContractMarks.strikePaise),
        ),
      )
      .orderBy(desc(foContractMarks.tradDt))
      .all();
    const byKey = new Map<string, GapBar[]>();
    for (const m of marks) {
      if (m.opnPric == null || m.prvsClsgPric == null) continue;
      for (const k of foRowContractKeys(m)) {
        const arr = byKey.get(k) ?? [];
        if (arr.length < GAP_SESSIONS) arr.push({ open: m.opnPric, prevClose: m.prvsClsgPric });
        byKey.set(k, arr);
      }
    }
    for (const c of contracts) out.set(c.r.id, (byKey.get(c.key) ?? []).slice().reverse());
  }
  return out;
}

export { GAP_MIN_SESSIONS };
