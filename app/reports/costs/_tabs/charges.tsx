import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { KpiCard } from "@/components/kpi-card";
import { ExportButtons } from "@/components/ui/export-button";
import { getTrades } from "@/lib/queries/trades";
import { getLedgerEntries } from "@/lib/queries/ledger";
import { chargesBySegment, chargesByMonth, chargesTotals, type ChargeRow } from "@/lib/analytics/charges-report";
import { marginPenaltyByMonth, marginPenaltyTotal, type MarginPenaltyEntry } from "@/lib/analytics/margin-penalty";
import { inr, num, pct } from "@/lib/format";
import { SEGMENT_LABELS, type Segment } from "@/lib/domain/constants";
import { ReportTable, ReportThead, ReportTh, ReportTr, ReportTd } from "@/components/ui/report-table";
import { EmptyState } from "@/components/ui/empty-state";

// v4.6.0 W3 — the body of the old /reports/charges screen, now the Costs hub's
// Charges & MTF Leak tab. The hub page (../page.tsx) owns the page header and
// the Pro gate.

const COLS = [
  { key: "key", label: "Group" },
  { key: "count", label: "Trades" },
  { key: "turnover", label: "Turnover" },
  { key: "brokerage", label: "Brokerage" },
  { key: "sttCtt", label: "STT/CTT" },
  { key: "exchangeTxn", label: "Exchange" },
  { key: "statutory", label: "SEBI+Stamp+IPFT" },
  { key: "gst", label: "GST" },
  { key: "dpCharges", label: "DP" },
  { key: "mtfInterest", label: "MTF interest" },
  { key: "total", label: "Total charges" },
  { key: "breakevenPct", label: "Break-even %" },
];

const MARGIN_PENALTY_COLS = [
  { key: "month", label: "Month" },
  { key: "count", label: "Entries" },
  { key: "total", label: "Penalty" },
];

// Scope labels (v4.9.0 UX-13 remainder, research 46 Costs (1); FX-UI-a DB-F14):
// these figures count a different set of trades from the Dashboard and Capital,
// and nothing said so — a novice read the gap as a bug. Each line states what
// the code below counts: `chargesTotals` / `chargesBySegment` take every trade
// in the view; `chargesByMonth` keeps only trades with a sell date.
const SCOPE_ALL = "Every trade in this view, open positions included.";
const SCOPE_MONTH =
  "Closed trades only, by the month they closed — an open position has no close month. The Total row is every trade, open positions included.";

export function ChargesTab() {
  const trades = getTrades();
  const bySeg = chargesBySegment(trades);
  const byMonth = chargesByMonth(trades);
  const totals = chargesTotals(trades);

  // IND-9 — peak-margin / short-margin penalties: no live feed exists (SEBI's
  // peak-margin snapshots aren't reported anywhere machine-readable), so these
  // are logged manually via Cash & Ledger (type "Margin Penalty") from the
  // broker's contract note, then rolled up here as another leak alongside charges.
  const marginPenaltyEntries: MarginPenaltyEntry[] = getLedgerEntries()
    .filter((e) => e.type === "margin_penalty")
    .map((e) => ({ date: e.date, amount: e.amountPaise / 100 }));
  const marginPenaltyRows = marginPenaltyByMonth(marginPenaltyEntries);
  const marginPenaltyGrandTotal = marginPenaltyTotal(marginPenaltyEntries);

  return (
    <>
        <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <KpiCard label="Total charges" valueNum={totals.total} format="inr0" valueClassName="text-grad-gold" />
          <KpiCard label="Brokerage" valueNum={totals.brokerage} format="inr0" />
          <KpiCard label="STT / CTT" valueNum={totals.sttCtt} format="inr0" />
          <KpiCard label="Avg break-even move" value={pct(totals.breakevenPct, 2)} sub="charges ÷ turnover" />
        </section>
        <p className="-mt-2 text-[0.6875rem] text-muted-foreground" data-testid="costs-scope">{SCOPE_ALL}</p>

        <Card className="p-0">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Peak-margin penalty leak</CardTitle>
            <div className="flex items-center gap-2">
              {marginPenaltyGrandTotal > 0 && <Badge variant="secondary">{inr(marginPenaltyGrandTotal, { decimals: 0 })} total</Badge>}
              {marginPenaltyRows.length > 0 && (
                <ExportButtons filename="vyuha-margin-penalty" columns={MARGIN_PENALTY_COLS} rows={marginPenaltyRows} />
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {marginPenaltyRows.length === 0 ? (
              <EmptyState
                variant="journal"
                title="No margin-penalty entries logged yet"
                hint={<>When your broker bills a peak-margin or short-margin shortfall penalty (check your contract note), log it via Cash &amp; Ledger with type &ldquo;Margin Penalty&rdquo; — it&apos;ll show up here as a leak, same as brokerage and STT.</>}
              />
            ) : (
              <ReportTable>
                <ReportThead>
                  <ReportTh>Month</ReportTh>
                  <ReportTh align="right">Entries</ReportTh>
                  <ReportTh align="right">Penalty</ReportTh>
                </ReportThead>
                <tbody>
                  {marginPenaltyRows.map((r) => (
                    <ReportTr key={r.month}>
                      <ReportTd className="font-medium">{r.month}</ReportTd>
                      <ReportTd align="right">{r.count}</ReportTd>
                      <ReportTd align="right" className="text-warning">{inr(r.total, { decimals: 0 })}</ReportTd>
                    </ReportTr>
                  ))}
                  <tr className="border-t border-border bg-card-hover/30 font-medium">
                    <ReportTd>Total</ReportTd>
                    <ReportTd align="right">{marginPenaltyEntries.length}</ReportTd>
                    <ReportTd align="right" className="text-warning">{inr(marginPenaltyGrandTotal, { decimals: 0 })}</ReportTd>
                  </tr>
                </tbody>
              </ReportTable>
            )}
            <p className="p-4 pt-2 text-[0.6875rem] text-muted-foreground">
              No feed reports SEBI peak-margin snapshots — brokers bill the penalty separately from brokerage/STT,
              visible on your contract note. Logged manually, not counted in the charges tables below.
            </p>
          </CardContent>
        </Card>

        <ChargeTable title="By segment" scope={SCOPE_ALL} rows={bySeg} totals={totals} labelFor={(k) => SEGMENT_LABELS[k as Segment] ?? k} exportName="vyuha-charges-by-segment" />
        <ChargeTable title="By month" scope={SCOPE_MONTH} rows={byMonth} totals={totals} labelFor={(k) => k} exportName="vyuha-charges-by-month" />
    </>
  );
}

function ChargeTable({ title, scope, rows, totals, labelFor, exportName }: { title: string; scope: string; rows: ChargeRow[]; totals: ChargeRow; labelFor: (k: string) => string; exportName: string }) {
  return (
    <Card className="p-0">
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>{title}</CardTitle>
          <p className="mt-1 text-[0.6875rem] text-muted-foreground" data-testid="costs-table-scope">{scope}</p>
        </div>
        <ExportButtons filename={exportName} columns={COLS} rows={rows} />
      </CardHeader>
      <CardContent className="p-0">
        <ReportTable>
          <ReportThead>
            <ReportTh>{title.includes("segment") ? "Segment" : "Month"}</ReportTh>
            <ReportTh align="right">Trades</ReportTh>
            <ReportTh align="right">Turnover</ReportTh>
            <ReportTh align="right">Brokerage</ReportTh>
            <ReportTh align="right">STT/CTT</ReportTh>
            <ReportTh align="right">Exchange</ReportTh>
            <ReportTh align="right">MTF int.</ReportTh>
            <ReportTh align="right">Total</ReportTh>
            <ReportTh align="right">B/E %</ReportTh>
          </ReportThead>
          <tbody>
            {rows.map((r) => (
              <ReportTr key={r.key}>
                <ReportTd className="font-medium">{labelFor(r.key)}</ReportTd>
                <ReportTd align="right">{r.count}</ReportTd>
                <ReportTd align="right">{num(r.turnover, 0)}</ReportTd>
                <ReportTd align="right">{num(r.brokerage, 0)}</ReportTd>
                <ReportTd align="right">{num(r.sttCtt, 0)}</ReportTd>
                <ReportTd align="right">{num(r.exchangeTxn, 0)}</ReportTd>
                <ReportTd align="right">{r.mtfInterest > 0 ? num(r.mtfInterest, 0) : "—"}</ReportTd>
                <ReportTd align="right" className="font-medium text-warning">{num(r.total, 0)}</ReportTd>
                <ReportTd align="right">{pct(r.breakevenPct, 2)}</ReportTd>
              </ReportTr>
            ))}
            <tr className="border-t border-border bg-card-hover/30 font-medium">
              <ReportTd>Total</ReportTd>
              <ReportTd align="right">{totals.count}</ReportTd>
              <ReportTd align="right">{num(totals.turnover, 0)}</ReportTd>
              <ReportTd align="right">{num(totals.brokerage, 0)}</ReportTd>
              <ReportTd align="right">{num(totals.sttCtt, 0)}</ReportTd>
              <ReportTd align="right">{num(totals.exchangeTxn, 0)}</ReportTd>
              <ReportTd align="right">{num(totals.mtfInterest, 0)}</ReportTd>
              <ReportTd align="right" className="text-warning">{num(totals.total, 0)}</ReportTd>
              <ReportTd align="right">{pct(totals.breakevenPct, 2)}</ReportTd>
            </tr>
          </tbody>
        </ReportTable>
      </CardContent>
    </Card>
  );
}
