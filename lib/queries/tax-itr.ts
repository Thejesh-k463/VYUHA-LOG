import "server-only";
import { cache } from "react";
import { getTaxTrades } from "./trades";
import { getRealisedRows } from "./realised-rows";
// TAX-IPO-LINK is CAP-IPO-LINK: ONE implementation of the counted-once rule,
// beside the IPO reads it is about (wave 2L). It used to be defined here as
// well, and the two copies drifted into reading the link differently.
import { getIposComputed, ipoIdsCountedThroughTrades } from "./ipos";
import { resolveTaxScope } from "./tax-scope";
import { fyDateOf, taxByFy, currentFy as deriveCurrentFy, type TaxTrade, type FySummary } from "@/lib/analytics/tax";
import { getSettings } from "./settings";
import { sectionOn } from "@/lib/analytics/statute";
import {
  classifyGain,
  fmvTotalOf,
  type CapitalGainsTrade,
} from "@/lib/analytics/capital-gains";
import { assetClassFor, type CgAssetClass } from "@/lib/analytics/cg-heads";
import { ipoCgTrade, itrPackByFy, itrPageInputs } from "@/lib/analytics/itr";
import { itrScheduleByFy, taxesPaidByFy, taxesPaidExportRows } from "@/lib/analytics/itr-schedule";
import { aggregateTradesByFy, computeTaxTimeline, type CarryForwardLot } from "@/lib/analytics/capital-gains";
import { getChallans } from "./challans";
import { getBfLossRows, toSeedLots } from "./bf-losses";
import { fyOf } from "@/lib/domain/trading-day";
import { getDividendLedgerEntries } from "./ledger";
import { summariseByCompanyFy, type DividendEvent } from "@/lib/analytics/dividend-tds";

/**
 * The shared input set for the Tax Summary page AND the on-demand ITR export
 * route. One builder, two consumers, so the page's badge/count and the
 * exported file can never disagree about which trades classify into which
 * schedule.
 *
 * Why this exists: the page used to build the full ITR-shaped per-trade array
 * (one row per closed trade — 21.5k on the perf tier) and pass it as props to
 * the client `ExportButtons`, which serialised ~4.8 MB of never-rendered rows
 * into the RSC payload of every visit. The rows are now fetched by
 * `/api/tax-itr` only when Export is actually clicked (the `/cash` ledger
 * export pattern). The construction below is moved VERBATIM from
 * `app/reports/tax/page.tsx` — same order (closed trades, then exited IPOs),
 * same field mapping, so every derived figure is bit-identical.
 *
 * `getTaxTrades` is a pure column projection of the whole book — the closed
 * filter stays HERE in JS (not in SQL) because an added WHERE clause was
 * measured to reorder rows tying on (sell_date, created_at), which would
 * shuffle the export's row order and float-summation order.
 */
export const getTaxBase = cache((personParam?: string | null) => {
  // v4.5.0 wave TP — TAX PERSON, not account (owner ruling T1). The scope is
  // resolved ONCE here and threaded into every read this base makes, so the
  // trades and the IPOs can never come from two different scopes. An empty
  // accountIds (All accounts with more than one person) yields an EMPTY base:
  // the page shows a person picker and no figure, never a merged total across
  // two tax persons (invariant 6).
  const scope = resolveTaxScope(personParam);
  const trades = getTaxTrades(scope.accountIds);
  // v4.5.0 wave 3b-ii (P1) — THE realised book. `!t.isOpen` was the rule here
  // until this wave, and it put a partly-sold STAGED ladder's booked fills in
  // no financial year at all, then filed the whole aggregate in the year the
  // ladder finally closed. `getRealisedRows` emits one row per (fill × FIFO
  // tranche) for EVERY staged ladder, open or closed, and the parent row
  // unchanged for everything else; see lib/analytics/realised-rows.ts for the
  // rule and the per-fill apportionment. `taxRows` and `cgTrades` below are
  // BOTH built from it, so the scaffold table and the set-off engine can never
  // read two different books.
  // v4.9.0 D5 (owner ruling A4) — the TAX basis: a staged row's cost is its
  // FIFO tranche's own price (s.45(2A)), not the moving average P&L uses.
  const realisedTrades = getRealisedRows(trades, "fifo");
  // The closed parent rows. Since v4.6.0 W7 (D3) the /reports/tax FMV editor
  // no longer reads this: it lists the DISTINCT PARENTS behind
  // `realisedTrades` (so a partly-sold, still-open pre-2018 ladder is
  // editable), grouped per scrip. Kept for the test harness
  // (tests/helpers/book-ops.ts). Not a money figure; summed nowhere.
  const closedTrades = trades.filter((t) => !t.isOpen);

  // Exited IPOs are equity-delivery capital gains but live OUTSIDE the trades
  // table — fold them into BOTH the raw scaffold and the set-off engine so the
  // Tax Summary is complete. Acquisition date = allotment (fallback listing/applied).
  // TAX-IPO-LINK: an exited IPO whose linked holding is one of the closed trades
  // above is realised THROUGH that trade (the exit saved on /ipos closed it) —
  // folding it in too filed one gain twice in taxByFy, set-off and the ITR export.
  const throughTrade = ipoIdsCountedThroughTrades(new Set(realisedTrades.map((t) => t.id)), scope.accountIds);
  const exitedIpos = getIposComputed(scope.accountIds).rows.filter((r) => r.realised && !throughTrade.has(r.id));
  const ipoTaxRows: TaxTrade[] = exitedIpos.map((r) => ({
    segment: "eq_delivery",
    // An IPO allotment is an equity SHARE by construction — the /ipos surface
    // only ever holds a mainboard or SME share issue, never a fund unit.
    assetClass: "share" as CgAssetClass,
    instrumentType: "equity",
    buyDate: r.allotmentDate ?? r.listingDate ?? r.appliedDate ?? null,
    sellDate: r.exitDate ?? null,
    // An IPO is a long by construction: its year is the exit's.
    fyDate: r.exitDate ?? null,
    grossPnl: r.grossPnl,
    netPnl: r.netPnl,
    buyValue: r.investedAllotted,
    sellValue: (r.exitPrice ?? 0) * r.allottedQty,
    chargesTotal: r.charges,
    // v4.9.0 D8 (TX-10) — the exit's STT, so the capital-gains buckets add it
    // back (proviso to S.48) exactly as for a trade row. No breakdown → null,
    // never 0. Moves an exited IPO's taxable gain by its STT (₹1 in the oracle).
    sttCtt: r.chargeBreakdown?.sttCtt ?? null,
    isOpen: false,
  }));

  // IND-1 + IND-2 inputs. Grandfathering uses the per-trade FMV (per-share ×
  // qty → same total units as buyValue/sellValue).
  const cgTrades: CapitalGainsTrade[] = [
    ...realisedTrades.map((t) => ({
      segment: t.segment,
      // v4.5.0 — THE one place a stored row becomes a classified capital-gains
      // trade. `assetClass` is required and resolved here from the ISIN first
      // and the symbol second, so nothing downstream has to guess and nothing
      // downstream is allowed to default it to "share".
      assetClass: assetClassFor({ segment: t.segment, isin: t.isin, symbol: t.symbol }),
      buyDate: t.buyDate,
      sellDate: t.sellDate,
      // v4.6.0 fix wave (SEAM-V46-2) — the CLOSING leg's day files the row: a
      // short's sellDate is its entry.
      fyDate: fyDateOf(t),
      buyValue: t.buyValue,
      sellValue: t.sellValue,
      netPnl: t.netPnl,
      sttCtt: t.sttCtt,
      mtfInterest: t.mtfInterest,
      pledgeCharges: t.pledgeCharges,
      fmv31Jan2018: fmvTotalOf(t),
    })),
    // v4.7.0 C0 — through THE one IPO mapping, which /reports/itr's
    // `itrPageInputs` calls too (lib/analytics/itr.ts), so the two surfaces
    // cannot carry an exited allotment two ways.
    ...ipoTaxRows.map((r) => ipoCgTrade(r)),
  ];

  /**
   * The REALISED rows re-shaped for the pure per-FY modules, carrying the
   * resolved `assetClass` and the three non-deductible charge lines. Pages read
   * THIS, never `closedTrades` directly, so one row cannot be classified two
   * ways on two screens.
   */
  const taxRows: TaxTrade[] = realisedTrades.map((t) => ({
    segment: t.segment,
    assetClass: assetClassFor({ segment: t.segment, isin: t.isin, symbol: t.symbol }),
    instrumentType: t.instrumentType,
    buyDate: t.buyDate,
    sellDate: t.sellDate,
    fyDate: fyDateOf(t),
    grossPnl: t.grossPnl,
    netPnl: t.netPnl,
    buyValue: t.buyValue,
    sellValue: t.sellValue,
    chargesTotal: t.chargesTotal,
    sttCtt: t.sttCtt,
    mtfInterest: t.mtfInterest,
    pledgeCharges: t.pledgeCharges,
    // v4.9.0 W2 — the SAME FMV total `cgTrades` hands classifyGain, so taxByFy
    // grandfathers a pre-2018 lot exactly as the set-off engine does.
    fmv31Jan2018: fmvTotalOf(t),
    isOpen: false,
  }));

  return { trades, closedTrades, realisedTrades, exitedIpos, ipoTaxRows, cgTrades, taxRows, scope };
});

/** One read of THE tax base (person scope, realised rows, exited IPOs). */
export type TaxBase = ReturnType<typeof getTaxBase>;

/**
 * /reports/itr's three builders' inputs (the head-wise pack, the set-off engine,
 * the schedule), built from THE tax base — the same person scope, the same
 * realised rows and the same exited-IPO set /reports/tax and the ITR export
 * read, in the same order (v4.7.0 C0). The page used to read `getTrades` →
 * `getRealisedRows` itself and no IPO at all; folding every realised IPO in
 * instead would double-count the records `ipoIdsCountedThroughTrades` already
 * counts through their holdings, which `getTaxBase` excludes above.
 */
export function getItrPageInputs(personParam?: string | null, base?: TaxBase) {
  const b = base ?? getTaxBase(personParam);
  return itrPageInputs(b.realisedTrades, b.ipoTaxRows);
}

/**
 * v4.9.0 W2 B-TAX (TX-13/14) — THE ITR model: the one composer /reports/itr, the
 * CA packet and the prefill fragments all read, so the three can never state two
 * different returns for one person. Moved VERBATIM from app/reports/itr/page.tsx
 * (:89-:144 at e2fb601) — same calls, same order, same arguments.
 *
 * The caller decides the picker (`needsPersonChoice`) BEFORE calling: with more
 * than one person under All accounts the scope's accountIds are empty and every
 * figure below is empty, never a merged total (invariant 6).
 */
export const getItrModel = cache((personParam?: string | null) => itrModelOf(personParam, getTaxBase(personParam)));

/**
 * The composer itself, over a tax base the caller already read — the CA packet
 * reads ONE base per model call and hands it to every sheet (outside a request,
 * react `cache` does not dedupe, and each extra base is a full book read).
 */
export function itrModelOf(personParam: string | null | undefined, base: TaxBase) {
  const scope = base.scope;
  const fyStartMonth = getSettings()?.fyStartMonth ?? 4;
  const inputs = getItrPageInputs(personParam, base);
  const packs = itrPackByFy(inputs.pack, fyStartMonth);

  // Carry-forward comes from the SAME set-off engine the Tax Summary uses, so
  // Schedule CFL cannot drift from the figures on that page. The undated-row
  // fallback FY is TODAY's, exactly as /reports/tax passes it.
  const currentFy = deriveCurrentFy(fyStartMonth);
  const byFy = aggregateTradesByFy(inputs.capitalGains, fyStartMonth, currentFy);
  // Pre-journal b/f losses seed here too — same seed AND same SeedGuard as
  // the Tax Summary (a lot whose FY the journal covers is excluded on both
  // surfaces by construction), so Schedule CFL cannot drift from it.
  const timeline = computeTaxTimeline(
    byFy,
    toSeedLots(getBfLossRows(scope.accountIds), { journalledFys: new Set(byFy.map((f) => f.fy)), currentFy: deriveCurrentFy(fyStartMonth) }),
  );
  // v4.9.0 D2 — a carry-out that depends on a set-off choice is null: Schedule
  // CFL prints it blank, never the default order's lots.
  const carryForwardByFy = new Map<string, CarryForwardLot[] | null>(
    timeline.map((r) => [r.fy, r.carryForwardBlankReason == null ? r.newCarryForward : null]),
  );
  const schedules = itrScheduleByFy(inputs.schedule, fyStartMonth, currentFy, carryForwardByFy);

  // Schedule IT from the challan ledger, person-scoped. Every FY the pack covers
  // gets a block even with no challan: a blank is not a nil payment (invariant 6).
  const taxesPaid = taxesPaidByFy(
    getChallans(undefined, scope.accountIds).map((c) => ({
      fy: c.fy, paidOn: c.paidOn, amount: c.amount,
      bsrCode: c.bsrCode, challanSerial: c.challanSerial, note: c.note,
    })),
    packs.map((p) => p.fy),
  );
  const challanExportRows = taxesPaidExportRows(taxesPaid);

  const packExportRows = packs.flatMap((p) => [
    { fy: p.fy, head: "Speculative business (intraday equity)", trades: p.speculative.trades, net: p.speculative.net, turnover: p.speculative.turnover, turnoverBroker: p.speculative.turnoverBroker, charges: p.speculative.charges },
    { fy: p.fy, head: "Non-speculative business (F&O)", trades: p.nonSpeculative.trades, net: p.nonSpeculative.net, turnover: p.nonSpeculative.turnover, turnoverBroker: p.nonSpeculative.turnoverBroker, charges: p.nonSpeculative.charges },
    // v4.5.0 — one row per HEAD, not one "STCG" row that merged a concessional
    // 111A gain with a slab-rate one and an s.50AA-deemed one.
    { fy: p.fy, head: "Capital gains — STCG (s.111A)", trades: p.capitalGains.trades, net: p.capitalGains.stcg111A, turnover: 0, turnoverBroker: 0, charges: p.capitalGains.charges },
    { fy: p.fy, head: "Capital gains — STCG at slab / s.50AA deemed", trades: 0, net: p.capitalGains.stcgOther, turnover: 0, turnoverBroker: 0, charges: 0 },
    { fy: p.fy, head: "Capital gains — LTCG (s.112A)", trades: 0, net: p.capitalGains.ltcg112A, turnover: 0, turnoverBroker: 0, charges: 0 },
    { fy: p.fy, head: "Capital gains — LTCG (s.112, non-equity unit)", trades: 0, net: p.capitalGains.ltcg112, turnover: 0, turnoverBroker: 0, charges: 0 },
    { fy: p.fy, head: "Capital gains — head undetermined", trades: 0, net: p.capitalGains.cgUndetermined, turnover: 0, turnoverBroker: 0, charges: 0 },
    { fy: p.fy, head: "MTF interest + pledge charges NOT deducted", trades: 0, net: p.capitalGains.notDeductedMtf, turnover: 0, turnoverBroker: 0, charges: 0 },
    { fy: p.fy, head: "STT added back in the capital-gains buckets", trades: 0, net: p.capitalGains.sttAddedBack, turnover: 0, turnoverBroker: 0, charges: 0 },
  ]);

  return { scope, fyStartMonth, currentFy, inputs, packs, byFy, timeline, carryForwardByFy, schedules, taxesPaid, challanExportRows, packExportRows };
}
export type ItrModel = ReturnType<typeof itrModelOf>;

/**
 * v4.9.0 W1 B-FIRST (UX-04) — the per-FY head summaries /reports/tax prints,
 * extracted so the dashboard's First read reads THE SAME figures to the paisa:
 * the tax base (person scope, the FIFO realised rows, exited IPOs folded in),
 * `taxByFy` over `[...taxRows, ...ipoTaxRows]` with the settings' FY start and
 * today's FY as the undated fallback. Never recompute a head anywhere else.
 */
export function getFySummaries(personParam?: string | null, base?: TaxBase): FySummary[] {
  const { taxRows, ipoTaxRows } = base ?? getTaxBase(personParam);
  const fyStartMonth = getSettings()?.fyStartMonth ?? 4;
  return taxByFy([...taxRows, ...ipoTaxRows], fyStartMonth, deriveCurrentFy(fyStartMonth));
}

/**
 * v4.9.0 W2 B-TAX — IND-6 dividends per company per FY, for the TAX PERSON: the
 * composition app/reports/tax/page.tsx :176-187 builds inline (dividend ledger
 * entries → DividendEvent with the FY by `fyOf(date, fyStartMonth, today's FY)` →
 * `summariseByCompanyFy`), moved here so the CA packet reads the same rows.
 * Session edit pending: the page should call this instead of its inline copy.
 */
export function getDividendSummaries(personParam?: string | null, base?: TaxBase) {
  const { scope } = base ?? getTaxBase(personParam);
  // v4.9.0 fix wave (audit MB-F3) — s.194's threshold is judged per APRIL-March
  // financial year by statute, as the writer (corporate-actions-apply.ts) and
  // the Data Quality feed bucket it — never the user's display FY start.
  const currentFy = deriveCurrentFy(4);
  const events: DividendEvent[] = getDividendLedgerEntries(scope.accountIds).map((e) => ({
    symbol: e.symbol,
    fy: fyOf(e.date, 4, currentFy),
    date: e.date,
    grossAmount: e.amountPaise / 100,
  }));
  return summariseByCompanyFy(events);
}

/** How many rows the ITR export will contain — the page's disabled state. */
export function countItrRows(personParam?: string | null): number {
  const { cgTrades } = getTaxBase(personParam);
  return cgTrades.reduce((n, t) => (classifyGain(t) ? n + 1 : n), 0);
}

/**
 * The head label for one classified row, cited under the Act that governed the
 * SALE, not today's. A blank head prints the word BLANK-equivalent — an empty
 * string — rather than a plausible section number (invariant 6).
 */
function headLabel(g: NonNullable<ReturnType<typeof classifyGain>>, sellDate: string | null): string {
  switch (g.bucket) {
    case "stcg111A":
      return `STCG (${sectionOn(sellDate, "stcgEquity")})`;
    case "stcgOther":
      return g.head?.head === "stcgDeemedSmf"
        ? `STCG deemed (${sectionOn(sellDate, "stcgDeemedSmf")})`
        : "STCG at slab rates";
    case "ltcg112A":
      return g.head?.head === "ltcgExempt1038"
        ? `LTCG exempt (${sectionOn(sellDate, "ltcgExempt1038")})`
        : `LTCG (${sectionOn(sellDate, "ltcgEquity")})`;
    case "ltcg112":
      return `LTCG (${sectionOn(sellDate, "ltcgOther")})`;
    case "cgUndetermined":
      return "";
    case "speculative":
      return "Speculative business";
    default:
      return "Non-speculative business (F&O)";
  }
}

/**
 * ITR-schedule-shaped per-trade rows (closed equity + F&O + exited IPOs) —
 * built on demand for `/api/tax-itr`, never during a page render.
 */
export function getItrExportRows(personParam?: string | null) {
  return itrExportRowsWithFy(personParam).map((x) => x.row);
}

/**
 * v4.9.0 W2 B-TAX — the same rows, each with the FY it is FILED in under THE
 * rule `taxByFy` applies (`fyOf(fyDate, fyStartMonth, today's FY)`: the closing
 * leg's day, undated rows in today's FY). The CA packet splits per-sale rows by
 * this, never by the sale date — a short closed across the year end, or an
 * undated row, would otherwise sit in one FY on the summary and another here.
 */
export function getItrExportRowsByFy(personParam?: string | null, base?: TaxBase) {
  return itrExportRowsWithFy(personParam, base);
}

function itrExportRowsWithFy(personParam?: string | null, base?: TaxBase) {
  const { realisedTrades, exitedIpos, cgTrades } = base ?? getTaxBase(personParam);
  const fyStartMonth = getSettings()?.fyStartMonth ?? 4;
  const fallbackFy = deriveCurrentFy(fyStartMonth);
  return cgTrades
    .map((t, i) => {
      const g = classifyGain(t);
      if (!g) return null;
      const fy = fyOf(t.fyDate, fyStartMonth, fallbackFy);
      // The first `realisedTrades.length` entries of cgTrades ARE the realised
      // rows, in that order, and the rest are the exited IPOs — the two arrays
      // are concatenated in that order above, so the index maps straight across.
      const isIpo = i >= realisedTrades.length;
      const row = {
        scrip: isIpo ? `${exitedIpos[i - realisedTrades.length].name} (IPO)` : realisedTrades[i].symbol,
        acquired: t.buyDate ?? "",
        sold: t.sellDate ?? "",
        cost: t.buyValue,
        consideration: t.sellValue,
        netGain: t.netPnl,
        // v4.5.0 — the TERM comes from the resolved head, which knows the
        // calendar-month rule AND the 36-month band for a listed non-equity
        // unit. A head the journal cannot determine has NO term: blank, never
        // the conservative "ST" the 365-day copy used to print as if measured.
        term: g.head?.term ?? "",
        /** The §G1 cell, so the export names WHICH band it priced from. */
        cell: g.head?.cell ?? "",
        // Cited under the Act that governed the year of the sale, not today's.
        head: headLabel(g, t.sellDate),
        /** Blank means "this journal states no head", and the reason says why. */
        headBlankReason: g.bucket === "cgUndetermined" ? (g.head?.reasons ?? []).join(" ") : "",
        /** ₹ added back into `taxableGain` because they are not deductible. */
        sttAddedBack: g.addedBackStt,
        mtfNotDeducted: g.addedBackMtf,
        taxableGain: g.taxableGain,
      };
      return { fy, row };
    })
    .filter((r): r is NonNullable<typeof r> => r != null);
}
export type ItrExportRow = ReturnType<typeof getItrExportRows>[number];
