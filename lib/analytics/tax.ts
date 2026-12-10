// Pure tax-summary scaffold. INFORMATIONAL ONLY — not filing advice.
// Figures use net (post-charge) realised P&L; charges are generally deductible.
//
// Turnover comes from lib/analytics/turnover.ts — the single method shared with
// /reports/itr. Do not re-derive it here; two screens showing two turnovers for
// the same year is the defect that module was created to end.

import {
  DELIVERY_SEGMENTS,
  FNO_SEGMENTS,
  turnoverContribution,
} from "./turnover";
import { bucketFor, resolveCgHead, type CgAssetClass } from "./cg-heads";
import { grandfatheredCost } from "./capital-gains";
import { entryDateOf, exitDateOf, type SideInput } from "@/lib/domain/side";
import { normalizeDate, fyOf } from "@/lib/domain/trading-day";

export interface TaxTrade {
  segment: string;
  /** REQUIRED from v4.5.0 — see `CapitalGainsTrade.assetClass`. Build it with
   *  `assetClassFor()`, never a literal: a gold ETF is not an equity share. */
  assetClass: CgAssetClass;
  instrumentType: string;
  sellDate: string | null;
  buyDate: string | null;
  /**
   * THE date that files this row in a financial year — REQUIRED and never
   * defaulted (the `assetClass` pattern): the CLOSING leg's day, `fyDateOf(t)`
   * at every boundary. A short's `sellDate` is its ENTRY (it opens on the sale),
   * so filing by `sellDate` put an overnight short sold 30 Mar / covered 1 Apr
   * in the year of the sale (v4.6.0 fix wave, SEAM-V46-2). IPO rows: the exit.
   */
  fyDate: string | null;
  grossPnl: number;
  netPnl: number;
  buyValue: number;
  sellValue: number;
  chargesTotal: number;
  /** Added back in the capital-gains buckets only — proviso to S.48. Null (an
   *  IPO with no charge breakdown) states nothing and adds nothing back. */
  sttCtt?: number | null;
  /** Added back in the capital-gains buckets only — financing cost, not
   *  transfer expenditure (dossier §G2). */
  mtfInterest?: number;
  pledgeCharges?: number;
  /**
   * v4.9.0 W2 — the TOTAL 31-Jan-2018 FMV (`fmvTotalOf`, per-share × qty) for a
   * lot acquired before 01-02-2018; null/absent = none on record. The SAME input
   * `classifyGain` grandfathers with, so this summary and the set-off engine state
   * one LTCG for a pre-2018 lot (s.55(2)(ac)).
   */
  fmv31Jan2018?: number | null;
  isOpen: boolean;
}

export interface FySummary {
  fy: string; // e.g. "2026-27"
  // v4.5.0 — one "STCG" column merged three different heads taxed three
  // different ways. See `FyGrossGains` in lib/analytics/capital-gains.ts.
  stcg111A: number;
  stcgOther: number;
  ltcg112A: number;
  ltcg112: number;
  cgUndetermined: number;
  intradaySpeculative: number; // eq_intraday
  fnoBusiness: number; // options + futures
  fnoTurnover: number; // for audit applicability
  charges: number;
  totalRealised: number;
  trades: number;
  /** ₹ of MTF interest + pledge charges NOT deducted from the CG buckets. */
  notDeductedMtf: number;
  /** ₹ of STT added back into the CG buckets (never the business heads). */
  sttAddedBack: number;
  /** v4.9.0 fix wave (MB-F6) — ₹ the 31-Jan-2018 grandfathering raised the
   *  cost of pre-2018 lots by (s.55(2)(ac)), DEDUCTED from the CG buckets. */
  grandfatherUplift: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
// Segment sets and the turnover method live in one place — three modules had
// their own copies and two of them disagreed. See lib/analytics/turnover.ts.
const FNO = FNO_SEGMENTS;
const DELIVERY = DELIVERY_SEGMENTS;


// The 365-day `isLongTerm` copy that stood here is DELETED, not adjusted. The
// holding-period rule lives once, in `lib/analytics/cg-heads.ts`, and it is a
// CALENDAR-MONTH rule (General Clauses Act 1897 s.3(35)). Four copies of a
// day count meant four modules could disagree about one trade's term, and all
// four were wrong by up to two days at every boundary.

// FY containing `today`. The fallback bucket for closed trades with no sell
// date — it must be DERIVED, not a literal: a frozen "2026-27" default filed
// undated trades under a stale year forever once that FY passed.
export function currentFy(fyStartMonth: number, today: Date = new Date()): string {
  const y = today.getFullYear();
  const start = today.getMonth() + 1 >= fyStartMonth ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/**
 * THE date a realised row is filed under for tax: its CLOSING leg (`exitDateOf`
 * — a short closes on its buy-back), else its opening leg when the row states
 * no close. Every boundary that builds a `TaxTrade`, `CapitalGainsTrade`,
 * `ItrTrade` or schedule row fills `fyDate` with this, and the FY windows on
 * /reports/harvest and /reports/advance-tax read it through `closedOnOrAfter`.
 * The holding term, the section cited and the export's "sold" column keep the
 * transfer dates — only the YEAR the income arises in follows the close.
 */
export function fyDateOf(t: SideInput): string | null {
  return exitDateOf(t) ?? entryDateOf(t);
}

/** A realised row whose filing date (`fyDateOf`) falls on or after `fromIso` —
 *  compared as the ISO day it states (`normalizeDate`), never as bytes. */
export function closedOnOrAfter(t: SideInput, fromIso: string): boolean {
  const d = normalizeDate(fyDateOf(t));
  return d != null && d >= fromIso;
}

export function taxByFy(
  trades: TaxTrade[],
  fyStartMonth = 4,
  fallbackFy: string = currentFy(fyStartMonth),
): FySummary[] {
  const map = new Map<string, FySummary>();
  for (const t of trades) {
    // A guard over ALREADY-SHAPED rows, not the definition of "realised":
    // WHICH rows reach here is decided in lib/analytics/realised-rows.ts (a
    // staged ladder arrives as one row per fill, each already `isOpen: false`).
    if (t.isOpen) continue;
    const fy = fyOf(t.fyDate, fyStartMonth, fallbackFy);
    const s = map.get(fy) ?? {
      fy, stcg111A: 0, stcgOther: 0, ltcg112A: 0, ltcg112: 0, cgUndetermined: 0,
      intradaySpeculative: 0, fnoBusiness: 0,
      fnoTurnover: 0, charges: 0, totalRealised: 0, trades: 0,
      notDeductedMtf: 0, sttAddedBack: 0, grandfatherUplift: 0,
    };
    if (DELIVERY.has(t.segment)) {
      const head = resolveCgHead({ assetClass: t.assetClass, acquiredOn: t.buyDate, transferredOn: t.sellDate });
      // STT and the financing charges are added back HERE and nowhere else in
      // this function: the two business heads below keep them as allowable
      // expenses, which is the whole asymmetry (proviso to S.48 vs S.36(1)(xv)).
      const addBackStt = Math.max(0, t.sttCtt ?? 0);
      const addBackMtf = Math.max(0, t.mtfInterest ?? 0) + Math.max(0, t.pledgeCharges ?? 0);
      // v4.9.0 W2 — grandfathering by THE rule classifyGain applies (same
      // eligibility, same `grandfatheredCost`): this branch used to skip it, so a
      // pre-2018 lot read ungrandfathered here and grandfathered in the set-off
      // engine. v4.9.0 fix wave (audit MB-F7) — ONE rounding rule: the row's
      // taxable gain is rounded to the paisa PER ROW, as `classifyGain` (the
      // set-off engine) and `itrPackByFy` round it, so a pre-2018 lot with a
      // > 2-decimal FMV total never reads a paisa apart on two surfaces.
      // (`classifyGain` also rounds each add-back first; the stored STT / MTF /
      // pledge columns are whole paise, so that step is a no-op on real rows.)
      // A book with no FMV is unchanged (every term is already whole paise).
      const cost = head.grandfatherEligible ? grandfatheredCost(t.buyValue, t.fmv31Jan2018 ?? null, t.sellValue) : t.buyValue;
      s[bucketFor(head.head)] += r2(t.netPnl - (cost - t.buyValue) + addBackStt + addBackMtf);
      // MB-F6 — the grandfathering uplift moves the heads too; the First read says so.
      s.grandfatherUplift += r2(cost - t.buyValue);
      s.sttAddedBack += addBackStt;
      s.notDeductedMtf += addBackMtf;
    } else if (t.segment === "eq_intraday") {
      s.intradaySpeculative += t.netPnl;
    } else if (FNO.has(t.segment)) {
      s.fnoBusiness += t.netPnl;
      s.fnoTurnover += turnoverContribution(t);
    }
    s.charges += t.chargesTotal;
    s.totalRealised += t.netPnl;
    s.trades++;
    map.set(fy, s);
  }
  return [...map.values()]
    .map((s) => ({
      ...s,
      stcg111A: r2(s.stcg111A), stcgOther: r2(s.stcgOther),
      ltcg112A: r2(s.ltcg112A), ltcg112: r2(s.ltcg112), cgUndetermined: r2(s.cgUndetermined),
      intradaySpeculative: r2(s.intradaySpeculative),
      fnoBusiness: r2(s.fnoBusiness), fnoTurnover: r2(s.fnoTurnover), charges: r2(s.charges),
      totalRealised: r2(s.totalRealised),
      notDeductedMtf: r2(s.notDeductedMtf), sttAddedBack: r2(s.sttAddedBack),
      grandfatherUplift: r2(s.grandfatherUplift),
    }))
    .sort((a, b) => a.fy.localeCompare(b.fy));
}
