/**
 * SIGNAL SHORTFALL LEDGER (v4.9.0 W2 FE-09) — PURE, no DB / React (invariant 2).
 *
 * For a signal trade that exited on a stated level, the gap between the level
 * the signal named and the price actually filled, in rupees — set beside the
 * fee line the trade actually paid. It answers "how much did execution cost me
 * against the signal, compared with what the exchange and broker charged?".
 *
 * Rules (W2-B review):
 *  * the signal's level comes ONLY from the parsed signal (`parseSignal`,
 *    lib/domain/signal.ts — the column's one reader); the expected exit per
 *    status is block A's (`ruleAdherence`): T1_HIT → t1, T2_HIT → (t1 + t2) / 2
 *    (the scale-out ruling), SL_HIT → sl;
 *  * fees are the row's STORED charges (`trades.charges_total`), read AS STATED
 *    and never recomputed (invariant 3's reader). The column is NOT NULL
 *    DEFAULT 0, so a row whose charges were never recorded reads ₹0 and is
 *    measured with ₹0 of fees — this ledger cannot tell that 0 from a genuine
 *    one, and does not pretend to (v4.9.0 fix wave, audit MA-F4: the old
 *    "no stored charges — excluded and counted" branch tested for a null the
 *    column never holds, so it could never fire, and its claim is gone);
 *  * a trade with no level to compare (no status, an EOD status, the level
 *    missing, no price) is EXCLUDED AND COUNTED — never a zero slip;
 *  * long only, like block A: a short's exit is a buy-back and the signal
 *    ladder is written for longs; shorts are counted, not judged.
 *
 * Sign: slip = (fill − level) × quantity sold. Negative = filled worse than the
 * signal (a cost); positive = filled better.
 */

import { sideOf } from "@/lib/analytics/rom";
import { normalizeDate } from "@/lib/domain/trading-day";
import type { SignalTradeRow } from "@/lib/analytics/signal-book";

export type ShortfallRow = SignalTradeRow & {
  /** The row's STORED charges total (rupees) — the column defaults to 0. */
  chargesTotal: number;
};

export interface ShortfallLedger {
  /** Trades with a level and a fill. */
  measured: number;
  /** Σ (fill − level) × qty over `measured`, rupees. */
  slip: number;
  /** Σ stored charges over the SAME `measured` rows, rupees. */
  fees: number;
  /** Closed long signal trades with no level to compare (EOD status, missing level or price). */
  noLevel: number;
  /** Closed short signal trades — counted, not judged. */
  excludedShort: number;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

function side(t: SignalTradeRow): "long" | "short" {
  return sideOf({ buyQty: t.buyQty, sellQty: t.sellQty, buyDate: normalizeDate(t.buyDate), sellDate: normalizeDate(t.sellDate), side: t.side, importNotes: t.importNotes });
}

/** The level a status names (block A's rule), or null. */
export function signalExitLevel(t: Pick<SignalTradeRow, "signal">): number | null {
  const s = t.signal;
  switch (s.exitStatus) {
    case "T1_HIT":
      return s.t1;
    case "T2_HIT":
      return s.t1 != null && s.t2 != null ? (s.t1 + s.t2) / 2 : null;
    case "SL_HIT":
      return s.sl;
    default:
      return null;
  }
}

export function shortfallLedger(rows: readonly ShortfallRow[]): ShortfallLedger {
  const out: ShortfallLedger = { measured: 0, slip: 0, fees: 0, noLevel: 0, excludedShort: 0 };
  for (const t of rows) {
    if (t.isOpen) continue;
    if (side(t) === "short") { out.excludedShort++; continue; }
    const level = signalExitLevel(t);
    if (level == null || !(t.avgSellPrice > 0) || !(t.sellQty > 0)) { out.noLevel++; continue; }
    out.measured++;
    out.slip = r2(out.slip + (t.avgSellPrice - level) * t.sellQty);
    out.fees = r2(out.fees + t.chargesTotal);
  }
  return out;
}

/** What the ledger left out, counted — never folded in as a zero slip. Pure. */
export function shortfallExcludedLine(l: ShortfallLedger): string {
  const parts: string[] = [];
  if (l.noLevel > 0) parts.push(`${l.noLevel} without a T1/T2/SL level to compare`);
  return parts.length ? `Not measured: ${parts.join("; ")}.` : "";
}

/** The ledger's one line. Pure. */
export function shortfallLine(l: ShortfallLedger, inr: (n: number) => string): string {
  if (l.measured === 0) return "No signal exit to measure yet: a trade needs a T1, T2 or SL exit status with its level.";
  const dir = l.slip < 0 ? "worse than" : l.slip > 0 ? "better than" : "exactly at";
  const amount = l.slip === 0 ? "" : `${inr(Math.abs(l.slip))} `;
  return `On ${l.measured} signal exit${l.measured === 1 ? "" : "s"}, fills came ${amount}${dir} the signal's levels; the same trades paid ${inr(l.fees)} in charges.`;
}
