import { todayIstIso } from "@/lib/domain/trading-day";
import { annualisationBasis, annualisationNote } from "@/lib/domain/market-calendar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { VyuhaMark } from "@/components/brand/mark";
import { KpiCard } from "@/components/kpi-card";
import { EquityCurve } from "@/components/dashboard/charts";
import { PrintButton } from "@/components/reports/print-button";
import { getTrades } from "@/lib/queries/trades";
import { getBucketCapital } from "@/lib/queries/bucket-capital";
import { getPlaybooks } from "@/lib/queries/playbooks";
import { dailyPnl, equityCurve } from "@/lib/analytics/metrics";
import { computePerformance } from "@/lib/analytics/performance";
import { monthlyBreakdown } from "@/lib/analytics/monthly";
import { playbookStats, mistakeReport } from "@/lib/analytics/behavior";
import { disciplineByWeek } from "@/lib/analytics/discipline";
import { weeklyScoreAverage } from "@/components/reports/weekly-score-average";
import { db } from "@/lib/db";
import { riskConfig } from "@/lib/db/schema";
import { withSegmentCap } from "@/lib/risk/limits";
import { getRiskFree } from "@/lib/queries/settings";
import { inr, signOf, signedNumber } from "@/lib/format";
import { ProGate } from "@/components/system/pro-gate";
import { ReportTable, ReportThead, ReportTh, ReportTr, ReportTd } from "@/components/ui/report-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { bindRequestTenant } from "@/lib/platform/storage/tenant-context";

export const dynamic = "force-dynamic";

// P2.6 — one-click shareable performance report. Print-optimized: the sidebar
// hides via the layout's print:hidden wrapper; Ctrl+P → "Save as PDF" ships it.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// R8 — signs come from @/lib/format (`signedNumber` for a figure that states
// its own, `signOf` for a rupee figure whose magnitude is printed separately).
// The deleted local `sign` printed "+" for v >= 0, so a flat month read
// "+0%" / "+₹0"; zero is unsigned now.
const cls = (v: number | null) => (v == null ? "" : v > 0 ? "text-profit" : v < 0 ? "text-loss" : "text-muted-foreground");

export default async function MonthlyReportPage() {
  await bindRequestTenant();
  const trades = getTrades();
  // Never fabricate a denominator (AGENTS.md #6). This used to fall back to an
  // invented ₹17,00,000 when no capital was configured — which is every fresh
  // install — so a PRINTED, shareable report stated a total return on fiction.
  // With no capital, %-of-equity figures render "—" and the rupee figures
  // (Net P&L, ₹ drawdown, month detail) stay exact. Same rule as /reports/performance.
  // ACCOUNT-FIRST (v3.7): the trades above are account-scoped, so the base is
  // too — a printed report must not divide one account's P&L by another's capital.
  const capital = getBucketCapital().totalCapital;
  const capitalKnown = capital > 0;
  const today = todayIstIso();

  const daily = [...dailyPnl(trades).entries()].map(([date, net]) => ({ date, net }));
  // v4.4.0 D4 — annualise on the NSE calendar of the series' last date.
  const basis = annualisationBasis(daily.reduce((m, d) => (d.date > m ? d.date : m), "") || today);
  // v4.4.0 D5 — the ONE dated risk-free setting, named beside the figures below.
  const riskFree = getRiskFree();
  const p = computePerformance(daily, capital, riskFree.annual, basis.days);
  const curve = equityCurve(trades);

  const closed = trades.filter((t) => !t.isOpen);
  const wins = closed.filter((t) => t.netPnl > 0).length;
  const winRate = closed.length ? Math.round((wins / closed.length) * 1000) / 10 : 0;
  const net = closed.reduce((s, t) => s + t.netPnl, 0);
  const charges = trades.reduce((s, t) => s + t.chargesTotal, 0);

  const behaviorTrades = trades.map((t) => ({
    id: t.id, isOpen: t.isOpen, netPnl: t.netPnl, rMultiple: t.rMultiple,
    playbookId: t.playbookId, emotionTag: t.emotionTag, mistakeTags: t.mistakeTags,
  }));
  const pbStats = playbookStats(behaviorTrades, getPlaybooks().map((pb) => ({ id: pb.id, name: pb.name })));
  const mistakes = mistakeReport(behaviorTrades);

  const risk = db.select().from(riskConfig).all();
  // Null, not `?? 9500` / `?? 25000`: a limit the user never set is not a limit,
  // and a PRINTED report is the worst place to score someone against one. The
  // components that need those limits refuse instead (invariant 6).
  // v4.4.0 (D1): a loser with no recorded risk is measured against the cap its
  // OWN segment resolves to (`withSegmentCap`), never the global row alone; the
  // score's fallback cap is therefore null — no second, broader rule.
  const stop = risk.find((r) => r.scope === "bucket" && r.key === "active")?.dailyLossStop ?? null;
  const weeks = disciplineByWeek(withSegmentCap(risk, trades), null, stop);
  // Scoring weeks only, with the coverage stated beside the figure. A week under
  // the sample floor has no score; averaging it as 0 is a fabricated denominator
  // dressed as a low grade.
  const discipline = weeklyScoreAverage(weeks);

  const years = [...new Set(p.monthly.map((m) => m.year))].sort();
  const byYM = new Map(p.monthly.map((m) => [`${m.year}-${m.month}`, m.retPct]));

  // The matrix above is computed from the equity series and can only carry a
  // percentage. This reads the same months off the TRADES.
  const monthly = monthlyBreakdown(
    trades.map((t) => ({
      sellDate: t.sellDate, buyDate: t.buyDate, segment: t.segment,
      netPnl: t.netPnl, grossPnl: t.grossPnl, chargesTotal: t.chargesTotal, isOpen: t.isOpen,
    })),
  );
  // Bounded so a long history does not print forty pages. The header says so
  // when it truncates — a silent cap reads as "this is everything".
  const MONTH_DETAIL_CAP = 24;
  const monthShown = monthly.rows.slice(-MONTH_DETAIL_CAP).reverse();

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6 print:max-w-none print:p-2">
        <ProGate>
      {/* Report header */}
      <div className="flex items-start justify-between border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <VyuhaMark size={32} />
            <h1 className="text-2xl font-bold tracking-tight">Vyuha — Performance Report</h1>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Generated {today} · {closed.length} closed trades over {p.tradingDays} trading days · capital {capitalKnown ? inr(capital, { decimals: 0 }) : "not set"}
          </p>
        </div>
        <PrintButton />
      </div>

      {p.tradingDays === 0 ? (
        <EmptyState
          variant="chart"
          title="No closed trades with dates yet"
          action={<Button asChild size="sm"><Link href="/import">Import a broker file</Link></Button>}
        />
      ) : (
        <>
          {/* Same rule as /reports/performance, for the denominator: no
              configured capital means no %-of-equity figure. "—" plus a nudge
              beats a printed report claiming a return on an invented ₹17 lakh. */}
          {!capitalKnown && (
            <Card className="border-warning/40">
              <CardContent className="p-4 text-sm">
                <div className="font-medium text-warning">No starting capital is configured.</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Total return, CAGR, Sharpe, Sortino, drawdown % and the monthly-returns matrix all divide
                  by your capital base, so they show &quot;—&quot; rather than a number computed on an invented one.
                  Rupee figures (Net P&amp;L, ₹ drawdown, month detail) need no base and are exact. Set it under{" "}
                  <Link href="/settings" className="underline">Settings → Capital &amp; Go-Live</Link>.
                </p>
              </CardContent>
            </Card>
          )}
          {/* Scorecard */}
          <section className="grid grid-cols-3 gap-3 md:grid-cols-4">
            <KpiCard label="Net P&L" valueNum={net} format="inr0" valueClassName={cls(net)} />
            <KpiCard label="Total return" value={capitalKnown ? `${signedNumber(p.totalReturnPct)}%` : "—"} valueClassName={capitalKnown ? cls(p.totalReturnPct) : ""} sub={capitalKnown ? undefined : "set capital in Settings"} />
            <KpiCard label="Win rate" value={`${winRate}%`} sub={`${wins}/${closed.length} trades`} />
            <KpiCard label="Max drawdown" value={capitalKnown ? /* hard "-": maxDrawdownPct is a positive magnitude by construction (r2(Math.abs(maxDdFrac)*100)) */ `-${p.maxDrawdownPct}%` : inr(p.maxDrawdownAmt > 0 ? -p.maxDrawdownAmt : 0, { decimals: 0 })} valueClassName="text-loss" sub={capitalKnown ? inr(p.maxDrawdownAmt, { decimals: 0 }) : "₹ from peak · set capital for %"} />
            <KpiCard label="Sharpe" value={!capitalKnown || p.sharpe == null ? "—" : p.sharpe.toFixed(2)} sub={!capitalKnown ? "set capital in Settings" : `Sortino ${p.sortino == null ? "—" : p.sortino.toFixed(2)}`} />
            <KpiCard label="CAGR" value={!capitalKnown || p.cagrPct == null ? "—" : `${signedNumber(p.cagrPct)}%`} valueClassName={capitalKnown ? cls(p.cagrPct) : ""} sub={capitalKnown ? undefined : "set capital in Settings"} />
            <KpiCard label="Charges paid" valueNum={charges} format="inr0" valueClassName="text-grad-gold" />
            <KpiCard label="Discipline score" value={discipline.display} sub={`weekly average · ${discipline.coverage}`} />
          </section>

          {/* Equity curve */}
          <Card>
            <CardHeader><CardTitle>Equity curve</CardTitle></CardHeader>
            <CardContent>{curve.length > 0 ? <EquityCurve data={curve} /> : null}</CardContent>
          </Card>

          {/* Monthly returns */}
          <Card className="p-0">
            <CardHeader><CardTitle>Monthly returns</CardTitle></CardHeader>
            <CardContent className="p-0">
              {!capitalKnown ? (
                <p className="p-4 text-sm text-muted-foreground">Monthly % returns need a capital base — set capital in Settings. The Month detail table below carries the same months in exact rupees.</p>
              ) : (
              <ReportTable>
                <ReportThead>
                  <ReportTh>Year</ReportTh>
                  {MONTHS.map((m) => <ReportTh key={m} className="px-1.5 text-center">{m}</ReportTh>)}
                </ReportThead>
                <tbody>
                  {years.map((y) => (
                    <ReportTr key={y}>
                      <ReportTd className="font-medium">{y}</ReportTd>
                      {MONTHS.map((_, i) => {
                        const ret = byYM.get(`${y}-${i + 1}`);
                        return (
                          <ReportTd key={i} className={`px-1 py-1 text-center tabular-nums ${ret == null ? "" : cls(ret)}`}>
                            {ret == null ? "" : signedNumber(ret, { decimals: 1 })}
                          </ReportTd>
                        );
                      })}
                    </ReportTr>
                  ))}
                </tbody>
              </ReportTable>
              )}
            </CardContent>
          </Card>

          {/* Month detail — the matrix above can only show one number per cell,
              because it is computed from the equity series. This reads the same
              months as units of WORK: how many trades, how many won, what it cost. */}
          {monthly.rows.length > 0 && (
            <Card className="p-0">
              <CardHeader>
                <CardTitle>Month detail</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  {monthShown.length < monthly.rows.length
                    ? `Most recent ${monthShown.length} of ${monthly.rows.length} months with trades. `
                    : ""}
                  Month-over-month is blank where the previous calendar month had no trades — there is no
                  comparison to make.
                  {monthly.undated > 0 && ` ${monthly.undated} closed trade${monthly.undated === 1 ? "" : "s"} carry no exit date and sit in no month.`}
                </p>
              </CardHeader>
              <CardContent className="p-0">
                <ReportTable>
                  <ReportThead>
                    <ReportTh>Month</ReportTh>
                    <ReportTh align="right">Trades</ReportTh>
                    <ReportTh align="right">Win rate</ReportTh>
                    <ReportTh align="right">Net</ReportTh>
                    <ReportTh align="right">vs prev</ReportTh>
                    <ReportTh align="right">Charges</ReportTh>
                    <ReportTh align="right">Drag</ReportTh>
                    <ReportTh align="right">Best</ReportTh>
                    <ReportTh align="right">Worst</ReportTh>
                  </ReportThead>
                  <tbody>
                    {monthShown.map((m) => (
                      <ReportTr key={m.ym}>
                        <ReportTd className="font-medium">{MONTHS[m.month - 1]} {m.year}</ReportTd>
                        <ReportTd align="right">{m.trades}</ReportTd>
                        <ReportTd align="right">{Math.round(m.winRate * 1000) / 10}%</ReportTd>
                        <ReportTd align="right" className={`font-medium ${cls(m.net)}`}>{inr(m.net, { decimals: 0 })}</ReportTd>
                        <ReportTd align="right" className={cls(m.momNet)}>
                          {m.momNet == null ? "—" : `${signOf(m.momNet)}${inr(Math.abs(m.momNet), { decimals: 0 })}`}
                        </ReportTd>
                        <ReportTd align="right" className="text-grad-gold">{inr(m.charges, { decimals: 0 })}</ReportTd>
                        <ReportTd align="right">{m.chargeDragPct == null ? "—" : `${m.chargeDragPct}%`}</ReportTd>
                        <ReportTd align="right" className={cls(m.best)}>{inr(m.best, { decimals: 0 })}</ReportTd>
                        <ReportTd align="right" className={cls(m.worst)}>{inr(m.worst, { decimals: 0 })}</ReportTd>
                      </ReportTr>
                    ))}
                  </tbody>
                </ReportTable>
              </CardContent>
            </Card>
          )}

          {/* Behavior snapshot */}
          <div className="grid gap-5 md:grid-cols-2 print:grid-cols-2">
            <Card className="p-0">
              <CardHeader><CardTitle>Top playbooks</CardTitle></CardHeader>
              <CardContent className="p-0">
                <ReportTable>
                  <tbody>
                    {pbStats.slice(0, 5).map((s) => (
                      <ReportTr key={s.playbookId ?? "untagged"}>
                        <ReportTd className="font-medium">{s.name}</ReportTd>
                        <ReportTd align="right">{s.trades} trades</ReportTd>
                        <ReportTd align="right">{s.winRatePct}%</ReportTd>
                        <ReportTd align="right" className={`font-medium ${cls(s.net)}`}>{inr(s.net, { decimals: 0 })}</ReportTd>
                      </ReportTr>
                    ))}
                  </tbody>
                </ReportTable>
              </CardContent>
            </Card>
            <Card className="p-0">
              <CardHeader><CardTitle>Mistake economics</CardTitle></CardHeader>
              <CardContent className={mistakes.mistakeTrades === 0 ? "p-4" : "p-4 text-xs text-muted-foreground"}>
                {mistakes.mistakeTrades === 0 ? (
                  <EmptyState variant="journal" title="No mistakes tagged in this period" />
                ) : (
                  <p>
                    <span className={`font-semibold ${cls(mistakes.mistakeNet)}`}>{inr(mistakes.mistakeNet, { decimals: 0 })}</span>{" "}
                    across {mistakes.mistakeTrades} mistake-tagged trades. Clean trades averaged{" "}
                    <span className={cls(mistakes.cleanExpectancy)}>{inr(mistakes.cleanExpectancy, { decimals: 0 })}</span>/trade vs{" "}
                    <span className={cls(mistakes.mistakeExpectancy)}>{inr(mistakes.mistakeExpectancy, { decimals: 0 })}</span> when rules broke —
                    a gap of <span className="font-semibold text-foreground">{inr(mistakes.expectancyGap, { decimals: 0 })}</span> per trade.
                    {mistakes.perTag[0] && <> Worst habit: <span className="font-medium text-foreground">{mistakes.perTag[0].label}</span> ({inr(mistakes.perTag[0].net, { decimals: 0 })}).</>}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          <p className="border-t border-border pt-3 text-[10px] text-muted-foreground">
            Generated by Vyuha — trade journal for Indian markets.{" "}
            {capitalKnown
              ? <>Time-weighted figures computed on running equity from configured capital; Sharpe/Sortino vs risk-free {riskFree.label}, annualised over {annualisationNote(basis)}.</>
              : <>No starting capital is configured, so every figure that divides by an equity base shows &quot;—&quot; rather than a number computed on an invented one; rupee figures are exact.</>}{" "}
            Informational only — not investment advice.
          </p>
        </>
      )}
    </ProGate>
      </div>
  );
}
