// ITR-3 preparation pack (PURE, no DB/React). INFORMATIONAL ONLY — every number
// here is a preparation aid for you and your CA, not filing advice. Thresholds
// change with Finance Acts; the caution notes are part of the output on purpose.
//
// Head-wise segregation follows how Indian ITRs treat a retail trader's book:
//   - eq_intraday        → SPECULATIVE business income   (S.43(5) → s.66(31))
//   - options/futures    → NON-SPECULATIVE business income (S.43(5) proviso (d)/(e) → s.66(33))
//   - eq_delivery/eq_mtf → CAPITAL GAINS (STCG < 12m, LTCG ≥ 12m)
//
// Section numbers shown to the user are resolved by tax year in
// lib/analytics/statute.ts — the 1961 Act was repealed with effect from
// 1 April 2026, but a report for an earlier year must keep its own citations.
//
// Turnover comes from lib/analytics/turnover.ts, which implements the CURRENT
// ICAI Guidance Note (11th edition, 2026) para 5.11(b): differences PLUS premium
// received on the sale of options.
//
// This file previously used absolute P&L only, no premium, and called the
// premium method "the older 2012 method". Because this figure feeds
// `auditVerdict`, an options seller could be told an audit was not required on a
// book far above the threshold. (v4.9.0 D7, owner ruling A6: the 2026-08-31 note
// that premium was "removed in 2022 and reinstated in 2023" was itself false —
// every edition read includes premium; only the proviso's wording changed. See
// lib/analytics/turnover.ts.)

import {
  BROKER_TURNOVER_BASIS,
  DELIVERY_SEGMENTS,
  FNO_SEGMENTS,
  TURNOVER_BASIS,
  brokerTurnoverContribution,
  turnoverContribution,
} from "./turnover";
import { section, STATUTE_CUTOVER_FY } from "./statute";
import { assetClassFor, bucketFor, resolveCgHead, type CgAssetClass } from "./cg-heads";
import { currentFy, fyDateOf, type TaxTrade } from "./tax";
import { fmvTotalOf, grandfatheredCost, type CapitalGainsTrade } from "./capital-gains";
import type { ItrScheduleTrade } from "./itr-schedule";
import { fyOf } from "@/lib/domain/trading-day";

export { TURNOVER_BASIS, BROKER_TURNOVER_BASIS };

export interface ItrTrade {
  segment: string;
  /** REQUIRED from v4.5.0 — see `CapitalGainsTrade.assetClass`. */
  assetClass: CgAssetClass;
  buyDate: string | null;
  sellDate: string | null;
  /** The date that files this row in an FY — REQUIRED, never defaulted: `fyDateOf(t)`
   *  (lib/analytics/tax.ts), the CLOSING leg's day. See `TaxTrade.fyDate`. */
  fyDate: string | null;
  grossPnl: number;
  netPnl: number;
  /** Sell-side consideration — the option premium half of turnover. Required. */
  sellValue: number;
  chargesTotal: number;
  /** Added back in the capital-gains buckets only — proviso to S.48. */
  sttCtt?: number | null; // v4.9.0 D8: null states nothing, adds nothing back
  /** Added back in the capital-gains buckets only (dossier §G2). */
  mtfInterest?: number;
  pledgeCharges?: number;
  /** v4.9.0 W2 — actual cost and the TOTAL 31-Jan-2018 FMV (`fmvTotalOf`), so a
   *  pre-2018 lot is grandfathered here exactly as `classifyGain` does. Absent =
   *  no adjustment (a business-head row never needs them). */
  buyValue?: number;
  fmv31Jan2018?: number | null;
  isOpen: boolean;
}

export interface HeadSummary {
  trades: number;
  net: number; // post-charge realised P&L for the head
  gross: number;
  turnover: number; // ICAI GN 11th ed. 5.11(b): differences + option premium (business heads only)
  /** Differences only — the figure most broker tax reports print (owner
   *  decision 2026-09-01: BOTH bases are shown, labelled, never one). */
  turnoverBroker: number;
  charges: number; // deductible expenses for business heads; cost-adjusting for CG
}

export interface CapitalGainsSummary {
  trades: number;
  // v4.5.0 — the five heads, never one "STCG"/"LTCG" pair. See `FyGrossGains`.
  stcg111A: number;
  stcgOther: number;
  ltcg112A: number;
  ltcg112: number;
  cgUndetermined: number;
  charges: number;
  /** ₹ of MTF interest + pledge charges NOT deducted from the buckets above. */
  notDeductedMtf: number;
  /** ₹ of STT added back into the buckets above. */
  sttAddedBack: number;
}

export type AuditLevel = "audit-required" | "audit-unlikely" | "no-business-income";

export interface AuditVerdict {
  combinedBusinessTurnover: number; // speculative + non-speculative
  level: AuditLevel;
  headline: string;
  notes: string[]; // the cautions ARE the product — always read to the user
}

export interface ItrFyPack {
  fy: string; // e.g. "2026-27"
  speculative: HeadSummary; // intraday equity
  nonSpeculative: HeadSummary; // F&O
  capitalGains: CapitalGainsSummary;
  /** The primary read — ICAI 11th-ed. turnover. */
  audit: AuditVerdict;
  /** The same threshold tested on the broker (differences-only) figure. At
   *  ₹1.2 Cr ICAI vs ₹14 L broker on one real book, the two can land on
   *  OPPOSITE sides of a limit — the user sees both reads, labelled. */
  auditBroker: AuditVerdict;
}

// S.44AB: 1 Cr base; 10 Cr when cash receipts AND payments ≤ 5% (retail broker
// trading is fully digital, so 10 Cr is the operative line). S.44AD presumptive:
// 2 Cr base / 3 Cr when ≥95% receipts are digital.
export const AUDIT_LIMIT_DIGITAL = 10_00_00_000;
export const PRESUMPTIVE_44AD_LIMIT_DIGITAL = 3_00_00_000;

const r2 = (n: number) => Math.round(n * 100) / 100;
const FNO = FNO_SEGMENTS;
const DELIVERY = DELIVERY_SEGMENTS;


// The 365-day `isLongTerm` copy that stood here is DELETED, not adjusted — the
// holding period is a calendar-month rule with ONE home, lib/analytics/cg-heads.ts.

function emptyHead(): HeadSummary {
  return { trades: 0, net: 0, gross: 0, turnover: 0, turnoverBroker: 0, charges: 0 };
}

/**
 * `fy` decides which Act the verdict CITES. The thresholds themselves are
 * unchanged across the 1961→2025 transition (₹10 Cr audit, ₹3 Cr presumptive),
 * so only the section numbers move. It defaults to the current Act rather than
 * the repealed one: a citation that is current-but-unqualified misleads far less
 * than one that confidently names repealed law.
 */
export function auditVerdict(
  combinedBusinessTurnover: number,
  hasBusinessLoss: boolean,
  fy: string = STATUTE_CUTOVER_FY,
): AuditVerdict {
  const auditS = section(fy, "audit");
  const presumptiveS = section(fy, "presumptive");
  const t = r2(combinedBusinessTurnover);
  const notes: string[] = [];
  let level: AuditLevel;
  let headline: string;

  if (t === 0) {
    level = "no-business-income";
    headline = `No business-head turnover this year — ${auditS} does not arise from trading alone.`;
  } else if (t > AUDIT_LIMIT_DIGITAL) {
    level = "audit-required";
    headline = `Business turnover ₹${t.toLocaleString("en-IN")} exceeds the ₹10 Cr digital-transactions limit — a tax audit under ${auditS} is required.`;
  } else {
    level = "audit-unlikely";
    headline = `Business turnover ₹${t.toLocaleString("en-IN")} is within the ₹10 Cr digital limit — an audit is generally NOT required on turnover alone.`;
    if (t <= PRESUMPTIVE_44AD_LIMIT_DIGITAL) {
      notes.push(
        `Turnover is within the ₹3 Cr (digital) presumptive limit of ${presumptiveS} — declaring ≥6% deemed profit is an option, but it binds you for 5 years and rarely suits loss years. Discuss with your CA.`,
      );
    }
    if (hasBusinessLoss) {
      notes.push(
        "You have a business-head LOSS. Carrying it forward needs an ITR filed by the due date; and if you previously used 44AD and now declare lower-than-presumptive profit with income above the exemption limit, an audit can still apply. This can't be determined from trade data alone — check your filing history with your CA.",
      );
    }
  }
  notes.push(
    "Thresholds are per the FY's Finance Act and your OVERALL income situation (other businesses, past presumptive elections, cash components). This is a preparation aid, not filing advice — have a CA confirm before filing.",
  );
  return { combinedBusinessTurnover: t, level, headline, notes };
}

/** Head-wise ITR-3 preparation pack per financial year, oldest FY first.
 *  The undated-sell fallback FY derives from TODAY (the A5 fix) — a frozen
 *  literal here filed undated trades under a stale year forever. */
export function itrPackByFy(
  trades: ItrTrade[],
  fyStartMonth = 4,
  fallbackFy: string = currentFy(fyStartMonth),
): ItrFyPack[] {
  const map = new Map<string, { spec: HeadSummary; fno: HeadSummary; cg: CapitalGainsSummary }>();
  for (const t of trades) {
    // A guard over ALREADY-SHAPED rows, not the definition of "realised":
    // WHICH rows reach here is decided in lib/analytics/realised-rows.ts (a
    // staged ladder arrives as one row per fill, each already `isOpen: false`).
    if (t.isOpen) continue;
    const fy = fyOf(t.fyDate, fyStartMonth, fallbackFy);
    const b = map.get(fy) ?? {
      spec: emptyHead(),
      fno: emptyHead(),
      cg: {
        trades: 0, stcg111A: 0, stcgOther: 0, ltcg112A: 0, ltcg112: 0, cgUndetermined: 0,
        charges: 0, notDeductedMtf: 0, sttAddedBack: 0,
      } as CapitalGainsSummary,
    };
    if (t.segment === "eq_intraday") {
      b.spec.trades++;
      b.spec.net = r2(b.spec.net + t.netPnl);
      b.spec.gross = r2(b.spec.gross + t.grossPnl);
      b.spec.turnover = r2(b.spec.turnover + turnoverContribution(t));
      b.spec.turnoverBroker = r2(b.spec.turnoverBroker + brokerTurnoverContribution(t));
      b.spec.charges = r2(b.spec.charges + t.chargesTotal);
    } else if (FNO.has(t.segment)) {
      b.fno.trades++;
      b.fno.net = r2(b.fno.net + t.netPnl);
      b.fno.gross = r2(b.fno.gross + t.grossPnl);
      b.fno.turnover = r2(b.fno.turnover + turnoverContribution(t));
      b.fno.turnoverBroker = r2(b.fno.turnoverBroker + brokerTurnoverContribution(t));
      b.fno.charges = r2(b.fno.charges + t.chargesTotal);
    } else if (DELIVERY.has(t.segment)) {
      b.cg.trades++;
      const head = resolveCgHead({ assetClass: t.assetClass, acquiredOn: t.buyDate, transferredOn: t.sellDate });
      const addBackStt = Math.max(0, t.sttCtt ?? 0);
      const addBackMtf = Math.max(0, t.mtfInterest ?? 0) + Math.max(0, t.pledgeCharges ?? 0);
      const key = bucketFor(head.head);
      // v4.9.0 W2 — grandfathering by THE rule classifyGain applies (it was
      // skipped here, so the ITR pack read a pre-2018 lot ungrandfathered).
      const gfDelta = head.grandfatherEligible && t.buyValue != null
        ? grandfatheredCost(t.buyValue, t.fmv31Jan2018 ?? null, t.sellValue) - t.buyValue
        : 0;
      b.cg[key] = r2(b.cg[key] + t.netPnl - gfDelta + addBackStt + addBackMtf);
      b.cg.sttAddedBack = r2(b.cg.sttAddedBack + addBackStt);
      b.cg.notDeductedMtf = r2(b.cg.notDeductedMtf + addBackMtf);
      b.cg.charges = r2(b.cg.charges + t.chargesTotal);
    }
    map.set(fy, b);
  }

  return [...map.entries()]
    .map(([fy, b]) => {
      const hasLoss = b.spec.net < 0 || b.fno.net < 0;
      return {
        fy,
        speculative: b.spec,
        nonSpeculative: b.fno,
        capitalGains: b.cg,
        audit: auditVerdict(b.spec.turnover + b.fno.turnover, hasLoss, fy),
        auditBroker: auditVerdict(b.spec.turnoverBroker + b.fno.turnoverBroker, hasLoss, fy),
      };
    })
    .sort((a, b) => a.fy.localeCompare(b.fy));
}

/** The slice of a REALISED row (lib/analytics/realised-rows.ts) the ITR pack's
 *  three builders read. Structural — a `Trade` satisfies it. */
export interface ItrPageRow {
  segment: string;
  isin: string | null;
  symbol: string;
  buyDate: string | null;
  sellDate: string | null;
  buyQty: number;
  sellQty: number;
  /** Which side opened a flat row (`sideOf`) — decides the CLOSING leg's day. */
  side: string | null;
  importNotes: string | null;
  buyValue: number;
  sellValue: number;
  grossPnl: number;
  netPnl: number;
  chargesTotal: number;
  sttCtt: number;
  mtfInterest: number;
  pledgeCharges: number;
  /** PER SHARE, as stored — converted to a total by `fmvTotalOf`, once. */
  fmv31Jan2018: number | null;
  isOpen: boolean;
}

/**
 * THE mapping /reports/itr hands its three builders (the head-wise pack, the
 * set-off engine and the schedule), lifted out of the page so a test calls the
 * page's own code rather than a re-typed copy of it. The asset class is
 * resolved ONCE per row and threaded into all three; the FMV is scaled to a
 * total ONCE, through `fmvTotalOf` — the page passed the per-share figure raw
 * until the v4.6.0 fix wave (MO-3), so a grandfathered lot's LTCG on this page
 * disagreed with /reports/tax by the whole FMV uplift.
 *
 * v4.7.0 C0 — `ipoRows` are the tax base's EXITED IPOs (`getTaxBase().ipoTaxRows`,
 * lib/queries/tax-itr.ts — already net of every record counted THROUGH its
 * linked holding), appended AFTER the trades in the tax base's own order, so
 * the float sums run in the same order on both surfaces. Each becomes a row
 * through `ipoCgTrade`, the one mapping the tax base uses too. The page read no
 * IPO at all before this wave: an allotment sold outside any holding was on
 * /reports/tax and missing here. Defaulted so a caller with no IPO book (the
 * MO-3 pin, the v4.6 seam) keeps calling it with the realised rows alone.
 */
export function itrPageInputs(realised: readonly ItrPageRow[], ipoRows: readonly TaxTrade[] = []): {
  pack: ItrTrade[];
  capitalGains: CapitalGainsTrade[];
  schedule: ItrScheduleTrade[];
} {
  const rows = realised.map((t) => ({
    t,
    assetClass: assetClassFor({ segment: t.segment, isin: t.isin, symbol: t.symbol }),
    fmv: fmvTotalOf(t),
    fyDate: fyDateOf(t),
  }));
  const ipos = ipoRows.map((r) => ({ r, cg: ipoCgTrade(r) }));
  return {
    pack: [
      ...rows.map(({ t, assetClass, fmv, fyDate }) => ({
        segment: t.segment, assetClass, buyDate: t.buyDate, sellDate: t.sellDate, fyDate,
        grossPnl: t.grossPnl, netPnl: t.netPnl, sellValue: t.sellValue,
        chargesTotal: t.chargesTotal, sttCtt: t.sttCtt,
        mtfInterest: t.mtfInterest, pledgeCharges: t.pledgeCharges, isOpen: t.isOpen,
        buyValue: t.buyValue, fmv31Jan2018: fmv,
      })),
      ...ipos.map(({ r, cg }) => ({
        ...cg, grossPnl: r.grossPnl, chargesTotal: r.chargesTotal, isOpen: r.isOpen,
      })),
    ],
    capitalGains: [
      ...rows.filter(({ t }) => !t.isOpen).map(({ t, assetClass, fmv, fyDate }) => ({
        segment: t.segment, assetClass, buyDate: t.buyDate, sellDate: t.sellDate, fyDate,
        buyValue: t.buyValue, sellValue: t.sellValue, netPnl: t.netPnl,
        sttCtt: t.sttCtt, mtfInterest: t.mtfInterest, pledgeCharges: t.pledgeCharges,
        fmv31Jan2018: fmv,
      })),
      ...ipos.map(({ cg }) => cg),
    ],
    schedule: [
      ...rows.map(({ t, assetClass, fmv, fyDate }) => ({
        segment: t.segment, assetClass, buyDate: t.buyDate, sellDate: t.sellDate, fyDate,
        buyValue: t.buyValue, sellValue: t.sellValue,
        grossPnl: t.grossPnl, netPnl: t.netPnl,
        chargesTotal: t.chargesTotal, sttCtt: t.sttCtt,
        mtfInterest: t.mtfInterest, pledgeCharges: t.pledgeCharges,
        fmv31Jan2018: fmv, isOpen: t.isOpen,
      })),
      // The schedule's `sttCtt` is required; an IPO row states none, so 0 — the
      // same add-back of nothing the tax pack applies (the IPO STT s.48 add-back
      // is a recorded follow-up that would move BOTH surfaces, not this one).
      ...ipos.map(({ r, cg }) => ({
        ...cg, grossPnl: r.grossPnl, chargesTotal: r.chargesTotal, sttCtt: r.sttCtt ?? 0, isOpen: r.isOpen,
      })),
    ],
  };
}

/**
 * THE one mapping from an exited IPO's tax row (`getTaxBase().ipoTaxRows`) to a
 * capital-gains row — called by the tax base (lib/queries/tax-itr.ts, which
 * feeds /reports/tax, the set-off engine and the ITR export) AND by
 * `itrPageInputs` (/reports/itr), so the two IPO halves cannot drift apart.
 *
 * `sttCtt`, `mtfInterest` and `pledgeCharges` are deliberately ABSENT (the IPO
 * row states none; the STT s.48 add-back is a recorded follow-up), and the FMV
 * is `null`, not a guess: an IPO allotment has no 31-Jan-2018 FMV on record
 * (grandfathering a pre-2018 IPO lot needs an FMV column — a follow-up).
 * `null` and absent price identically (`fmv31Jan2018 ?? null`), so the tax
 * pack's figures do not move; the explicit `null` is what lets a deep-equal
 * seam tell this mapping from a hand-typed copy of it.
 */
export function ipoCgTrade(r: TaxTrade): CapitalGainsTrade {
  return {
    segment: r.segment,
    assetClass: r.assetClass,
    buyDate: r.buyDate,
    sellDate: r.sellDate,
    fyDate: r.fyDate,
    buyValue: r.buyValue,
    sellValue: r.sellValue,
    netPnl: r.netPnl,
    // v4.9.0 D8 (TX-10) — the exit's STT is added back like any delivery sale's
    // (proviso to S.48): an IPO's netPnl is net of it. Null stays null.
    sttCtt: r.sttCtt ?? null,
    fmv31Jan2018: null,
  };
}
