import { todayIstIso } from "@/lib/domain/trading-day";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { getHarvestTrades } from "@/lib/queries/trades";
import { getFifoBook } from "@/lib/queries/realised-rows";
import { needsPersonChoice, resolveTaxScope } from "@/lib/queries/tax-scope";
import { TaxPersonLine, TaxPersonPicker } from "@/components/reports/tax-person-scope";
import { getMtmMap } from "@/lib/queries/mtm";
import { getSettings } from "@/lib/queries/settings";
import { daysBetween, fyWindowFor, ipoRowsClosedSince, openLotsOf, realisedCgBucketsOf, runwayLotsOf, type OpenLot } from "@/lib/analytics/harvest";
import { closedOnOrAfter, fyDateOf } from "@/lib/analytics/tax";
import { fmvTotalOf, MTF_NOT_DEDUCTED_NOTE, type CapitalGainsTrade } from "@/lib/analytics/capital-gains";
import { ipoCgTrade } from "@/lib/analytics/itr";
import { getTaxBase } from "@/lib/queries/tax-itr";
import { assetClassFor, heldMoreThanMonths, holdingMonthsFor } from "@/lib/analytics/cg-heads";
import {
  sttSplit,
  ltcgRunway,
  setOffAsymmetry,
  LIABILITY_CAVEAT,
  NO_WASH_SALE_CAVEAT,
  type SttLadder,
} from "@/lib/analytics/tax-levers";
import { FNO_SEGMENTS } from "@/lib/analytics/turnover";
import { inr, num } from "@/lib/format";
import { ProGate } from "@/components/system/pro-gate";
import { HarvestSim } from "@/components/reports/harvest-sim";
import { ReportTable, ReportThead, ReportTh, ReportTr, ReportTd } from "@/components/ui/report-table";
import { bindRequestTenant } from "@/lib/platform/storage/tenant-context";

export const dynamic = "force-dynamic";

const EQUITY_SEGMENTS = new Set(["eq_delivery", "eq_mtf"]);
// The 365-day `daysHeld` helper that stood here is DELETED: the holding period
// is a calendar-month rule with one home, lib/analytics/cg-heads.ts.

export default async function HarvestPage({
  searchParams,
}: {
  /** v4.5.0 wave TP — the person picker's choice; a view param, never a write. */
  searchParams: Promise<{ person?: string }>;
}) {
  await bindRequestTenant();
  const { person } = await searchParams;
  // TAX PERSON, not account (owner ruling T1): harvest headroom is a person's
  // 112A exemption and a person's set-off position, computed over all of that
  // person's accounts and never across two persons (invariant 6).
  const scope = resolveTaxScope(person);
  if (needsPersonChoice(scope)) {
    return (
      <>
        <PageHeader title="Tax harvesting" description="Informational — never a recommendation to trade." />
        <div className="space-y-5 p-6">
          <TaxPersonPicker scope={scope} basePath="/reports/harvest" />
        </div>
      </>
    );
  }
  const today = todayIstIso();
  // The book projected to the 13 harvest columns (of 74) — same rows, same
  // order, and the filters below are unchanged, so every figure and every
  // rendered row order is identical; only never-read columns stopped being
  // fetched and mapped (this was the whole-book getTrades() call).
  const trades = getHarvestTrades(scope.accountIds);
  // v4.5.0 wave 3b-ii (P1) — the REALISED half of this page (the FY capital-
  // gains window and the tax levers) reads the realised book: one row per fill
  // for a STAGED ladder, the parent row for every other closed trade. The
  // OPEN-LOT half below deliberately keeps reading `trades`, because an open
  // lot IS the parent row's still-open quantity (`buyQty - sellQty`).
  // lib/analytics/realised-rows.ts owns the realised rule.
  // v4.9.0 D5 (owner ruling A4) — the TAX basis: a staged row's realised cost
  // and every open lot are FIFO tranches, not the moving average P&L uses.
  const { realised, openTranches } = getFifoBook(trades);
  const mtm = getMtmMap();
  const settings = getSettings();
  const fyStartMonth = settings?.fyStartMonth ?? 4;
  // FY window derived from settings.fyStartMonth — the end is the day before
  // the next FY starts, not a hardcoded 31-Mar (see fyWindowFor).
  const { fyStart, fyEnd, fyLabel: currentFy } = fyWindowFor(today, fyStartMonth);
  const daysToFyEnd = daysBetween(today, fyEnd);

  // Open equity-delivery lots with an unrealised mark.
  // v4.9.0 D5 — a staged ladder's open quantity is one lot per FIFO tranche.
  // v4.9.0 fix wave (MB-F1) — the mark is the live mark, else the closing
  // price, else NONE: the lot's unrealised figure is then "—" and it is never a
  // candidate. Falling back to the average buy price fabricated a staged
  // tranche's loss (its own FIFO price differs from the average).
  const lots: OpenLot[] = openLotsOf(
    trades.filter((t) => t.isOpen && EQUITY_SEGMENTS.has(t.segment)),
    openTranches,
    (t) => mtm.get(t.symbol.toUpperCase()) ?? t.closingPrice ?? null,
    // v4.5.0 — CALENDAR months, and the holding period the ASSET CLASS needs:
    // 12 for a share or an equity-oriented unit, 36 for a listed non-EOF unit
    // transferred 11-07-2014..22-07-2024. The 365-day line this replaces was
    // wrong by up to two days for every lot and by two YEARS for a gold ETF.
    (t, acquiredOn) => {
      const assetClass = assetClassFor({ segment: t.segment, isin: t.isin, symbol: t.symbol });
      return heldMoreThanMonths(acquiredOn, today, holdingMonthsFor(assetClass, today)) ? "LT" : "ST";
    },
  );

  // Realised capital gains booked this FY (closed equity, by holding period).
  // NET (post-charge) P&L — the basis /reports/tax states and taxByFy/
  // classifyGain use; gross here once showed the same FY two different
  // realised-gain figures across the two tax surfaces. classifyGain also
  // applies the 31-Jan-2018 grandfathering (capped-FMV cost basis), so a
  // pre-2018 lot reads the same on both pages.
  // v4.9.0 D1 — PER BUCKET: an s.112 (gold/silver/international) gain never
  // spends the 112A exemption and is taxed at its own rate (audit B1/B2).
  // Realised gain this FY whose head this journal cannot determine
  // (`realisedUndetermined`) is EXCLUDED from every bucket and stated
  // separately — folding it into either one would make the harvesting
  // arithmetic confidently wrong.
  // v4.9.0 fix wave (MB-F5) — the exited IPOs THE tax base files (unlinked
  // ones only: `ipoIdsCountedThroughTrades` already counts a linked exit
  // through its trade), through THE one IPO mapping, as /reports/tax does.
  const cgRows: CapitalGainsTrade[] = [];
  for (const t of realised) {
    // v4.6.0 fix wave (CC-2) — the FY window files a row by its CLOSING leg.
    if (t.isOpen || !EQUITY_SEGMENTS.has(t.segment) || !closedOnOrAfter(t, fyStart)) continue;
    cgRows.push({
      segment: t.segment,
      assetClass: assetClassFor({ segment: t.segment, isin: t.isin, symbol: t.symbol }),
      sttCtt: t.sttCtt,
      mtfInterest: t.mtfInterest,
      pledgeCharges: t.pledgeCharges,
      buyDate: t.buyDate,
      sellDate: t.sellDate,
      fyDate: fyDateOf(t),
      buyValue: t.buyValue,
      sellValue: t.sellValue,
      netPnl: t.netPnl,
      // fmv31Jan2018 is stored PER SHARE (schema); classifyGain wants the
      // same TOTAL units as buyValue/sellValue — the exact scaling
      // lib/queries/tax-itr.ts uses, so both tax surfaces agree.
      fmv31Jan2018: fmvTotalOf(t),
    });
  }
  const ipoRowsFy = ipoRowsClosedSince(getTaxBase(person).ipoTaxRows, fyStart);
  for (const r of ipoRowsFy) cgRows.push(ipoCgTrade(r));
  const { gains, undetermined: realisedUndetermined } = realisedCgBucketsOf(cgRows);
  const realisedCg = gains.stcg111A + gains.stcgOther + gains.ltcg112A + gains.ltcg112;

  // ── Tax levers (v3.3.0) ────────────────────────────────────────────────
  // Everything here is (A): computable exactly from executed trades. Nothing
  // recommends a transaction. See lib/analytics/tax-levers.ts.
  // v4.6.0 fix wave (CC-2) — realised THIS FY means CLOSED this FY: a short's
  // sellDate is its entry, so a short sold 28 Mar and covered 2 Apr belongs here.
  const fyClosed = realised.filter((t) => !t.isOpen && closedOnOrAfter(t, fyStart));

  // v4.6.0 W7 (D2) — the parent id, symbol and fill leg ride along so a
  // staged ladder's realised rows count as ONE trade, its fills listed beneath.
  const stt = sttSplit(
    fyClosed.map((t) => ({
      segment: t.segment, buyDate: t.buyDate, sellDate: t.sellDate,
      netPnl: t.netPnl, chargesTotal: t.chargesTotal, sttCtt: t.sttCtt, isOpen: t.isOpen,
      id: t.id, symbol: t.symbol, fillLegId: t.fillLegId, realisedQty: t.realisedQty,
    })),
    currentFy,
  );

  // The set-off position for THIS year, across every head — not just equity.
  let fnoBusiness = 0;
  let speculative = 0;
  for (const t of fyClosed) {
    if (t.segment === "eq_intraday") speculative += t.netPnl;
    else if (FNO_SEGMENTS.has(t.segment)) fnoBusiness += t.netPnl;
  }
  const setOff = setOffAsymmetry(
    { fnoBusiness, speculative, capitalGains: realisedCg },
    currentFy,
  );

  // v4.9.0 W2 — one runway lot per open FIFO tranche, dated from its OWN entry
  // leg (runwayLotsOf); the parent's first buy dated every tranche of a ladder.
  const runway = ltcgRunway(
    runwayLotsOf(
      trades.filter((t) => t.isOpen),
      openTranches,
      // MB-F1 — no mark, no figure (the row shows "—").
      (t) => mtm.get(t.symbol.toUpperCase()) ?? t.closingPrice ?? null,
    ),
    today,
  );

  return (
    <>
      <PageHeader
        title="Tax-loss harvesting"
        description="Book unrealised equity losses before 31-Mar to offset realised gains — India has no wash-sale rule."
        actions={<Badge variant={daysToFyEnd <= 45 ? "warning" : "secondary"}>{daysToFyEnd}d to FY end</Badge>}
      />
      <div className="space-y-5 p-6">
        <TaxPersonLine scope={scope} />
        <ProGate>
        {/* KPIs + what-if simulator. computeHarvest is pure, so it moved into
            the client component and re-runs live on the user's selection —
            the props are all serializable (advance-tax-calc pattern). */}
        <HarvestSim
          lots={lots}
          gains={gains}
          today={today}
          fyEnd={fyEnd}
        />

        {runway.rows.length > 0 && (
          <Card className="p-0">
            <CardHeader>
              <CardTitle>Holding clock — open delivery lots</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Days to the 12-month line. This is a fact about dates, not a reason to hold: price risk over the
                remaining days can cost far more than the rate difference saves.
                {runway.undated > 0 && ` ${runway.undated} open lot${runway.undated === 1 ? "" : "s"} carry no buy date and cannot be aged.`}
              </p>
            </CardHeader>
            <CardContent className="p-0">
              <ReportTable>
                <ReportThead>
                  <ReportTh>Symbol</ReportTh>
                  <ReportTh>Bought</ReportTh>
                  <ReportTh align="right">Days held</ReportTh>
                  <ReportTh align="right">To long-term</ReportTh>
                  <ReportTh align="right">Unrealised</ReportTh>
                </ReportThead>
                <tbody>
                  {runway.rows.slice(0, 15).map((row) => (
                    <ReportTr key={row.id}>
                      <ReportTd className="font-medium">{row.symbol}</ReportTd>
                      <ReportTd muted>{row.buyDate}</ReportTd>
                      <ReportTd align="right">{row.daysHeld}</ReportTd>
                      <ReportTd align="right">
                        {row.alreadyLongTerm ? <Badge variant="profit">long-term</Badge> : `${row.daysToLongTerm}d`}
                      </ReportTd>
                      {row.unrealised == null ? (
                        <ReportTd align="right" muted>—</ReportTd>
                      ) : (
                        <ReportTd align="right" className={row.unrealised >= 0 ? "text-profit" : "text-loss"}>
                          {inr(row.unrealised, { decimals: 0 })}
                        </ReportTd>
                      )}
                    </ReportTr>
                  ))}
                </tbody>
              </ReportTable>
              {runway.rows.length > 15 && (
                <p className="px-4 py-2 text-xs text-muted-foreground">
                  Showing 15 of {runway.rows.length} open delivery lots, soonest to cross first.
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {/* The levers a trade book can compute exactly. Deliberately no "sell
            these" ranking: naming a security and prompting a transaction is
            advice, not computation. See lib/analytics/tax-levers.ts. */}
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Set-off: this year vs carried forward</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>{setOff.rule}</p>
              {setOff.finding && <p className="font-medium text-foreground">{setOff.finding}</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>STT: deductible on one head, forfeited on another</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              {stt.total > 0 ? (
                <>
                  <p>
                    <span className="font-medium text-profit">{inr(stt.deductible, { decimals: 0 })}</span> of STT/CTT
                    sat on business-head legs across {stt.deductibleTrades} trades and is an allowable expense
                    ({stt.deductibleSection}).{" "}
                    <span className="font-medium text-loss">{inr(stt.forfeited, { decimals: 0 })}</span> sat on
                    {" "}{stt.forfeitedTrades} delivery trades, where it is expressly not deductible
                    ({stt.forfeitedSection}).
                  </p>
                  <SttLadders label="Business head" ladders={stt.deductibleLadders} />
                  <SttLadders label="Delivery" ladders={stt.forfeitedLadders} />
                  <p>The same levy, two treatments. Only the head decides which you get.</p>
                </>
              ) : (
                <p>No STT recorded on closed trades yet.</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-2 text-[0.6875rem] text-muted-foreground">
          <p>
            Set-off rules: short-term losses offset STCG then LTCG; long-term losses offset LTCG only. Rates are
            resolved from the date of sale. Realised figures are net (post-charge), matching the Tax Summary.
          </p>
          <p>{MTF_NOT_DEDUCTED_NOTE}</p>
          {realisedUndetermined !== 0 && (
            <p className="text-warning">
              {inr(realisedUndetermined, { decimals: 0 })} of gain realised this FY has NO capital-gains head this
              journal can determine, and is excluded from both realised figures above — it is neither short- nor
              long-term until the symbol or ISIN is fixed. See Data Quality.
            </p>
          )}
          {/* LTCG_THRESHOLD_CAVEAT renders verbatim in HarvestSim, directly
              under the headroom KPI it qualifies. */}
          <p>{NO_WASH_SALE_CAVEAT}</p>
          <p>{LIABILITY_CAVEAT}</p>
        </div>
      </ProGate>
      </div>
    </>
  );
}

/**
 * v4.6.0 W7 (D2) — a staged ladder counted once above, its exit fills listed
 * here: one native <details> per ladder (no client JS), a fill per exit leg.
 */
function SttLadders({ label, ladders }: { label: string; ladders: SttLadder[] }) {
  if (ladders.length === 0) return null;
  return (
    <div className="space-y-1">
      <p>{label} — staged positions, one trade each:</p>
      {ladders.map((l) => (
        <details key={l.id}>
          <summary className="cursor-pointer">
            <span className="font-medium text-foreground">{l.symbol}</span> · {l.fills.length} fill{l.fills.length === 1 ? "" : "s"} · {inr(l.sttCtt)}
          </summary>
          <ul className="mt-1 space-y-0.5 pl-4">
            {l.fills.map((f, i) => (
              <li key={`${f.fillLegId ?? `row-${i}`}|${f.sellDate ?? ""}`} className="tabular-nums">
                {f.sellDate ?? "—"} · {num(f.qty, Number.isInteger(f.qty) ? 0 : 4)} · {inr(f.sttCtt)}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}
