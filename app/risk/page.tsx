import { PageHeader } from "@/components/layout/page-header";
import { RiskCockpitClient } from "@/components/risk/risk-cockpit-client";
import { ExpiryObligations } from "@/components/risk/expiry-obligations";
import { MtmForm } from "@/components/trackers/mtm-form";
import { BhavcopyMtm } from "@/components/trackers/bhavcopy-mtm";
import { LimitCheck } from "@/components/risk/limit-check";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTrackerTrades } from "@/lib/queries/trades";
import { getMtmMap, getSpotMap, getSpotMarkEntries } from "@/lib/queries/mtm";
import { getContractMarkMap } from "@/lib/queries/fo-marks";
import { getDismissedFingerprints } from "@/lib/queries/dismissals";
import { getBucketCapital } from "@/lib/queries/bucket-capital";
import { getSectorResolution } from "@/lib/queries/instruments";
import { getAliasMap } from "@/lib/queries/aliases";
import { resolveTicker } from "@/lib/analytics/aliases";
import { loadRatesMap } from "@/lib/engine/rates-db";
import { todayIstIso } from "@/lib/domain/trading-day";
import { getStagedViews } from "@/lib/queries/staged";
import type { ExposureInput } from "@/lib/analytics/exposure";
import { storedMarkFor } from "@/lib/analytics/positions";
import {
  computeSettlement,
  DEFAULT_SETTLEMENT_RATES,
  type SettlementInput,
} from "@/lib/analytics/settlement";
import { portfolioGreeks, type PositionGreeksInput, type OptionType } from "@/lib/analytics/greeks";
import { GreeksPanel } from "@/components/risk/greeks-panel";
import { getRiskFree } from "@/lib/queries/settings";
import { getFoBanDayStatus } from "@/lib/queries/fo-ban";
import { foBanDayLine } from "@/lib/domain/fo-ban-day";
import { adverseGaps, gapHeat } from "@/lib/live/heat";
import { getGapSeries } from "@/lib/queries/gap-series";
import { getEntitlement } from "@/lib/queries/license";
import { GAP_HEAT_COPY } from "@/components/live/desk-copy";
import { inr as fmtInr } from "@/lib/format";
import { getLatestVixClose, VIX_SYMBOL } from "@/lib/queries/vix";
import { getBenchmarkMeta, getBenchmarkCloses, DEFAULT_BENCHMARK } from "@/lib/queries/benchmark";
import { BenchmarkPanel } from "@/components/reports/benchmark-panel";
import { ProGate } from "@/components/system/pro-gate";
import {
  computePortfolioVar,
  symbolBeta,
  betaWeightedExposure,
  stressScenarios,
  closesToReturnSeries,
  type VarPosition,
  type BetaPosition,
  type StressPosition,
} from "@/lib/risk/portfolio";
import { getLatestCloseEntries, getReturnsMap } from "@/lib/queries/price-history";
// PURE, and deliberately not from `components/risk/spot-mark-editor` — that
// module is `"use client"`, so Next hands this server render a throwing
// `registerClientReference` stub for every export of it, and calling
// `resolveSpotRef()` below threw on any book with an open F&O position.
import { resolveSpotRef, SPOT_CLOSE_DIFF_PANEL, type SpotRef } from "@/lib/risk/spot-ref";
import { VarPanel } from "@/components/risk/var-panel";
import { estimateMargin, type MarginPositionInput } from "@/lib/risk/margin";
import { makeMtfResolver } from "@/lib/queries/mtf-margins";
import { mtfBundleIsStale, MTF_BUNDLE_AS_OF } from "@/lib/risk/mtf-margins";
import { mtfDrift, unpricedMtfPositions } from "@/lib/risk/mtf-drift";
import { MtfDriftCard } from "@/components/risk/mtf-drift-card";
import { getMarginConfig, getMarginRates } from "@/lib/queries/margin";
import { MarginPanel } from "@/components/risk/margin-panel";
import { BreachBanner } from "@/components/risk/breach-banner";
import { SebiRadarPanel } from "@/components/risk/sebi-radar-panel";
import { sebiRadar, type RadarPosition } from "@/lib/risk/sebi-radar";
import { getActiveRadarRules } from "@/lib/queries/rule-packs";
import { scanBreachesForSelectedAccount } from "@/lib/jobs/auto-mtm";
import { getSelectedAccountId } from "@/lib/queries/accounts";
import { sideOf } from "@/lib/domain/side";

export const dynamic = "force-dynamic";

const DERIVATIVE_SEGMENTS = new Set([
  "stock_option",
  "index_option",
  "future",
  "commodity_future",
  "commodity_option",
]);

/** A statutory STT rate read from charge_config (invariant 3), by segment.
 *  Statutory rates are identical across brokers, so any row with the segment
 *  answers; the pure default is only the no-config fallback. */
function sttFromConfig(segment: string, fallback: number): number {
  const today = todayIstIso();
  for (const epochs of loadRatesMap().values()) {
    // Epochs are newest-first; take the one in force today.
    const r = epochs.find((e) => (e.effectiveFrom ?? "1970-01-01") <= today && (e.effectiveTo == null || today < e.effectiveTo));
    if (r && r.segment === segment && r.sttPct > 0) return r.sttPct;
  }
  return fallback;
}

function daysBetween(a: string | null, b: string): number | null {
  if (!a) return null;
  const d1 = new Date(a + "T00:00:00").getTime();
  const d2 = new Date(b + "T00:00:00").getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return null;
  return Math.round((d2 - d1) / 86400000);
}

export default function RiskPage() {
  const today = todayIstIso();
  // Column-trimmed book (same rows, same order as getTrades — see the
  // projection notes in lib/queries/trades.ts, perf sweep 2026-08-29).
  const trades = getTrackerTrades();
  const mtm = getMtmMap();
  // v4.9.0 W2 FE-02: NSE's F&O bhavcopy marks, the derivative's first rung.
  const contractMarks = getContractMarkMap(trades);
  const banDay = getFoBanDayStatus();
  const gapPro = getEntitlement().pro;
  const spot = getSpotMap();
  // Never fabricate a denominator (AGENTS.md #6). These used to fall back to
  // an invented ₹13L/₹4L when no capital was configured — which is every fresh
  // install — so every exposure %, allocation % and margin-utilisation gauge
  // below silently computed on fiction. 0 means NOT CONFIGURED: the cockpit
  // and margin panel render "—" for %-of-capital figures in that scope (one
  // nudge card below, not one per panel) while ₹ figures stay exact.
  // ACCOUNT-FIRST (v3.7): every position on this page is account-scoped
  // (invariant 8), so the denominator must be too — the global settings row
  // gauged one account's exposure against another's capital.
  const { equityCapital, activeCapital } = getBucketCapital();
  const anyCapitalMissing = equityCapital <= 0 || activeCapital <= 0;
  // Sector WITH its tier (v3.8): the cockpit says what each label rests on.
  const sectorMap = getSectorResolution();
  const aliasMap = getAliasMap();
  const sectorFor = (symbol: string) => {
    const up = symbol.toUpperCase();
    return sectorMap.get(up) ?? sectorMap.get(resolveTicker(up, aliasMap)) ?? null;
  };

  // Per-tranche stops for every staged position, resolved in one pass so the
  // exposure mapping below stays a pure lookup.
  const trancheMap = new Map<number, Array<{ qty: number; price: number; stop: number | null }>>();
  // Two queries for ALL staged positions, not two per position (the page's
  // audited N+1 — 2026-08-10).
  const stagedIds = trades.filter((t) => t.isOpen && t.staged).map((t) => t.id);
  for (const [id, view] of getStagedViews(stagedIds)) {
    trancheMap.set(
      id,
      view.position.openTranches.map((tr) => ({ qty: tr.openQty, price: tr.price, stop: tr.effectiveSl })),
    );
  }

  const inputs: ExposureInput[] = trades
    .filter((t) => t.isOpen)
    .map((t) => {
      // Short (sell-to-open, e.g. a written CE/PE) has the open leg on sellQty with
      // buyQty still 0 — same convention as /strategies and the settlement engine.
      const side: "long" | "short" = sideOf(t);
      const qty = Math.abs(t.buyQty - t.sellQty) || Math.max(t.buyQty, t.sellQty);
      const entry = side === "long" ? t.avgBuyPrice : t.avgSellPrice;
      // Equity: stored symbol → stored contract → close → entry.
      // Derivative: stored contract → close → entry — NEVER the underlying's
      // cash mark (owner ruling A-1; `storedMarkFor` is the one implementation
      // of the precedence, shared with the tracker and the Live Desk).
      const mtmPrice = storedMarkFor(t, mtm, contractMarks) ?? t.closingPrice ?? entry;
      return {
        id: t.id,
        symbol: t.symbol,
        tradingsymbol: t.tradingsymbol,
        broker: t.broker,
        bucket: t.bucket,
        segment: t.segment,
        exchange: t.exchange,
        optionType: t.optionType,
        strike: t.strike,
        expiry: t.expiry,
        qty,
        entry,
        mtm: mtmPrice,
        originalSl: t.slPlanned,
        trailingSl: t.trailingSl,
        target: t.targetPlanned,
        daysHeld: daysBetween(side === "long" ? t.buyDate : t.sellDate, today),
        dte: t.expiry ? daysBetween(today, t.expiry) : null,
        sector: sectorFor(t.symbol)?.sector ?? null,
        sectorTier: sectorFor(t.symbol)?.tier ?? null,
        side,
        impliedVol: t.impliedVol,
        spot: t.instrumentType === "option" ? spot.get(t.symbol.toUpperCase()) ?? null : null,
        // Staged positions carry a stop per tranche; handing them to the
        // exposure engine lets it sum the real risk instead of inferring it
        // from the single widest stop on the parent row.
        tranches: t.staged ? (trancheMap.get(t.id) ?? null) : null,
      };
    });

  // Option Greeks (P1.2 slice) — Black-Scholes off the underlying spot; only priceable
  // when a spot is on record (from bhavcopy/manual MTM) and the contract has an expiry.
  // IND-12 — when a position has no per-position IV, fall back to the latest India VIX
  // close (a real market-wide vol read) before the flat 20% estimate.
  const latestVix = getLatestVixClose();
  const vixMeta = getBenchmarkMeta(VIX_SYMBOL);
  const greeksInputs: PositionGreeksInput[] = inputs
    .filter((p) => p.optionType === "CE" || p.optionType === "PE")
    .map((p) => ({
      id: p.id,
      symbol: p.symbol,
      spot: p.spot ?? null,
      strike: p.strike ?? 0,
      dte: p.dte,
      optionType: p.optionType as OptionType,
      ivPct: p.impliedVol ?? null,
      marketIvPct: latestVix,
      qty: p.qty,
      side: p.side ?? "long",
    }));
  // v4.4.0 D5 — discounted at the ONE dated risk-free setting, the same rate
  // Sharpe and alpha read on /reports/performance, and labelled on the panel.
  const riskFree = getRiskFree();
  const greeks = portfolioGreeks(greeksInputs, riskFree.annual);

  // P1.2 — VaR / beta-weighted exposure / stress tests off delta-equivalent exposures.
  // Options enter at positionDelta × spot (Greeks above); equity/futures at qty × mtm,
  // signed by side. Symbols resolve to canonical tickers for the price-history lookup.
  const greeksById = new Map(greeks.positions.map((g) => [g.id, g]));
  const sideSign = (p: (typeof inputs)[number]) => (p.side === "short" ? -1 : 1);
  const exposures = inputs
    .map((p) => {
      const ticker = resolveTicker(p.symbol.toUpperCase(), aliasMap);
      const isOption = p.optionType === "CE" || p.optionType === "PE";
      const g = greeksById.get(p.id);
      let exposure: number | null = null;
      if (isOption) exposure = g && p.spot != null ? g.delta * p.spot : null; // delta already qty-scaled & side-signed
      else exposure = p.qty * p.mtm * sideSign(p);
      return exposure == null ? null : { p, ticker, exposure, g };
    })
    .filter((x): x is NonNullable<typeof x> => x != null);

  const returnsMap = getReturnsMap(exposures.map((e) => e.ticker));
  const niftyReturns = closesToReturnSeries(getBenchmarkCloses(DEFAULT_BENCHMARK));
  const betaFor = (ticker: string): number | null => {
    const rets = returnsMap.get(ticker);
    if (!rets || niftyReturns.length === 0) return null;
    return symbolBeta(rets, niftyReturns)?.beta ?? null;
  };

  const varPositions: VarPosition[] = exposures.map((e) => ({ id: e.p.id, symbol: e.ticker, exposure: e.exposure }));
  const varResult = computePortfolioVar(varPositions, returnsMap);

  const betaPositions: BetaPosition[] = exposures.map((e) => ({ id: e.p.id, symbol: e.ticker, exposure: e.exposure, beta: betaFor(e.ticker) }));
  const betaExp = exposures.length > 0 ? betaWeightedExposure(betaPositions) : null;

  const stressPositions: StressPosition[] = exposures.map((e) => ({
    id: e.p.id,
    symbol: e.ticker,
    exposure: e.exposure,
    beta: betaFor(e.ticker) ?? 1,
    gamma: e.g?.gamma ?? null,
    vega: e.g?.vega ?? null,
    spot: e.p.spot ?? null,
  }));
  const stress = exposures.length > 0 ? stressScenarios(stressPositions) : null;

  // P1.2 margin slice — estimated margin blocked per position vs bucket capital.
  // Per-stock MTF margins: uploads → bundled broker lists → rules → default.
  const mtfResolve = makeMtfResolver();
  const marginInputs: MarginPositionInput[] = inputs.map((p) => ({
    id: p.id,
    symbol: p.symbol,
    broker: p.broker,
    bucket: p.bucket,
    segment: p.segment,
    side: p.side ?? "long",
    qty: p.qty,
    entry: p.entry,
    mtm: p.mtm,
    strike: p.strike ?? null,
    optionType: p.optionType ?? null,
    spot: p.spot ?? null,
    mtfStockPct: p.segment === "eq_mtf" ? mtfResolve(p.broker, p.symbol).pct : null,
  }));
  // T1.2 — SEBI rule radar off the same open-position inputs.
  const radarInputs: RadarPosition[] = inputs.map((p) => ({
    id: p.id,
    symbol: p.tradingsymbol || p.symbol,
    segment: p.segment,
    side: p.side ?? "long",
    optionType: p.optionType,
    expiry: p.expiry,
    qty: p.qty,
    entry: p.entry,
    mtm: p.mtm,
    exchange: p.exchange,
  }));
  const radar = sebiRadar(radarInputs, today, getActiveRadarRules());

  const marginSummary = estimateMargin(marginInputs, getMarginRates(), {
    equity: equityCapital,
    active: activeCapital,
  });

  // Startup checks (this page renders on every app open that visits risk):
  // is the bundled margin snapshot stale, and have any open MTF positions'
  // CURRENT requirements drifted from what they were entered at?
  const mtfStale = mtfBundleIsStale(today);
  const openMtfRows = trades
    .filter((t) => t.isOpen && t.segment === "eq_mtf")
    .map((t) => ({ id: t.id, symbol: t.symbol, broker: t.broker, buyValue: t.buyValue, mtfFundedAmount: t.mtfFundedAmount }));
  const mtfDriftRows = mtfDrift(openMtfRows, mtfResolve);
  const unpricedMtf = unpricedMtfPositions(openMtfRows).length;
  const marginRates = getMarginConfig().map((r) => ({ broker: r.broker, segment: r.segment, marginPct: r.marginPct }));

  // Physical-settlement / expiry obligations (IND-7) — open F&O positions only.
  //
  // R7: when no mark is stored for an underlying, the newest end-of-day close
  // on record answers instead of nothing at all — every close the bhavcopy
  // importer had already stored used to sit unread while the panel printed
  // "spot?" over an option whose moneyness the book could in fact resolve. A
  // stored mark still wins (`resolveSpotRef`, ruling 225), and the chip states
  // which of the two it is AND its day.
  //
  // R13: both sources now carry their own day (`getSpotMarkEntries()`,
  // `getLatestCloseEntries()`). The chip says "mark", never "typed" —
  // `mtm_prices` cannot tell a typed mark from the bhavcopy auto-MTM or a
  // live-feed mark. When a NEWER official close differs from the mark, the row
  // says so and offers "Use official close" / "Keep my mark"; a kept mark is a
  // `spot-close-diff` dismissal, read here with the account scope every
  // dismissal read has (`getSelectedAccountId()`, `accountId > 0 ? filter : all`).
  const spotMarks = getSpotMarkEntries();
  const eodCloses = getLatestCloseEntries();
  const spotCloseDismissed = getDismissedFingerprints(SPOT_CLOSE_DIFF_PANEL);
  const spotRefs: Record<string, SpotRef> = {};
  const settlementInputs: SettlementInput[] = trades
    .filter((t) => t.isOpen && DERIVATIVE_SEGMENTS.has(t.segment))
    .map((t) => {
      const netQty = Math.abs(t.buyQty - t.sellQty) || t.buyQty;
      const side: "long" | "short" = sideOf(t);
      // SETTLEMENT reference — the UNDERLYING's cash price for BOTH legs
      // (owner ruling C-1). For an option it judges moneyness; for a future it
      // is the DELIVERY price, because the exchange settles a stock future at
      // the underlying's cash-segment close on expiry, not at the contract's
      // own mark. A-1's contract-mark precedence stays in force for every P&L
      // mark above (`storedMarkFor`) — it is the wrong reference only here, and
      // it made this branch unusable in production: no writer stores a
      // contract-keyed mark for a future, imports write `closingPrice: null`,
      // and a sell-to-open future carries `avgBuyPrice = 0` until it is
      // covered, so `refPrice` collapsed to 0 and the panel printed "₹0".
      // Hence also the SIDE-AWARE entry (the exposure mapping above does the
      // same) and `nonZero`: a price of 0 is not a price, and a missing
      // reference stays null = unknown, never 0 (invariant 6).
      const nonZero = (n: number | null | undefined) => (n != null && n > 0 ? n : null);
      const cashMark = nonZero(spot.get(t.symbol.toUpperCase()));
      // STORED MARK ▸ NEWEST EOD CLOSE ▸ unknown (R7, R13) — for the option
      // branch, whose chip states the source and its day. The futures branch
      // keeps its own chain, mark first (stored cash mark ▸ recorded close ▸
      // side-aware entry, ruling C-1): it has no chip to say where its delivery
      // price came from, and changing what it prices with is not this ruling.
      const optionRef = resolveSpotRef(t.symbol, spotMarks, eodCloses);
      if (t.instrumentType === "option") spotRefs[t.symbol.trim().toUpperCase()] = optionRef;
      const refPrice =
        t.instrumentType === "option"
          ? optionRef.value
          : cashMark ?? nonZero(t.closingPrice) ?? nonZero(side === "long" ? t.avgBuyPrice : t.avgSellPrice);
      return {
        id: t.id,
        symbol: t.symbol,
        tradingsymbol: t.tradingsymbol,
        segment: t.segment,
        optionType: t.optionType,
        strike: t.strike,
        expiry: t.expiry,
        netQty,
        side,
        refPrice,
      };
    });
  const settlement = computeSettlement(
    settlementInputs,
    {
      ...DEFAULT_SETTLEMENT_RATES,
      deliverySttPct: sttFromConfig("eq_delivery", DEFAULT_SETTLEMENT_RATES.deliverySttPct),
      // Futures sell STT fits charge_config's own shape, so it comes from
      // there too (defect D18). exerciseSttPct stays a named default: STT on
      // EXERCISE (0.15% of intrinsic since 1-Apr-2026, NSE circular 02/2026
      // row 4(b)) is a different levy from the premium STT charge_config
      // carries for option segments, and inventing a column for one advisory
      // figure would be worse — recorded in DECISIONS.md.
      futExitSttPct: sttFromConfig("future", DEFAULT_SETTLEMENT_RATES.futExitSttPct),
    },
    today,
  );

  // FE-05: the same rows /risk prices (`inputs`), the same stop rule as
  // computeExposure, each row's own gap series. Fix lane D2 (v4.9.0 W2): a
  // STAGED row is read by its tranches exactly as computeExposure reads it
  // (lib/analytics/exposure.ts, W0 B4b) — no stopped tranche = unmeasured (one
  // stopless row), else one row per stopped tranche plus ONE stopless row for
  // the unstopped remainder (so `stoplessRows` still counts positions). Each
  // tranche is valued at the position's weighted-average entry (invariant 4,
  // the same basis as exposure's capitalAtRiskAmt). An unstaged row keeps
  // trailing ?? original.
  const gapView = gapPro
    ? (() => {
        const series = getGapSeries(inputs.map((i) => ({ id: i.id, symbol: i.symbol, instrumentType: trades.find((t) => t.id === i.id)?.instrumentType ?? null, exchange: i.exchange ?? null, expiry: i.expiry ?? null, strike: i.strike ?? null, optionType: i.optionType ?? null })));
        return gapHeat(
          inputs.flatMap((i) => {
            const side = i.side ?? "long";
            const gaps = adverseGaps(series.get(i.id) ?? [], side);
            const markP = Math.round(i.mtm * 100);
            const row = (qty: number, stop: number | null) => ({ id: i.id, side, qty, investedP: Math.round(qty * i.entry * 100), stopP: stop === null ? null : Math.round(stop * 100), markP, gaps });
            const tr = i.tranches && i.tranches.length > 0 ? i.tranches : null;
            if (!tr) return [row(i.qty, i.trailingSl ?? i.originalSl ?? null)];
            const stopped = tr.filter((t) => t.stop != null);
            const unstoppedQty = tr.reduce((s, t) => s + (t.stop == null ? t.qty : 0), 0);
            return [...stopped.map((t) => row(t.qty, t.stop)), ...(unstoppedQty > 0 ? [row(unstoppedQty, null)] : [])];
          }),
        );
      })()
    : null;
  return (
    <>
      <PageHeader title="Portfolio Risk" description="Live exposure across open positions — initial risk, open P&L and open risk at stop." />
      <div className="space-y-5 p-6">
        <ProGate>
        {/* U-2: same scan, same selection — and the selection is now said out
            loud, so the banner's opt-in notification keeps one record per
            account instead of re-announcing on every switch. */}
        <BreachBanner breaches={scanBreachesForSelectedAccount()} accountId={getSelectedAccountId()} />
        {/* v4.9.0 W2 FE-03: the current session's ban-list state; a day with no
            validated file is UNKNOWN, never "no ban" (the consent text's promise). */}
        {/* v4.9.0 W2 FE-05: the heat triple, from the SAME function as the Live Desk
            (`gapHeat`, each row's own gap series via `getGapSeries`). PRO ONLY, like
            the desk's heat. A staged row is read by its tranche stops, as computeExposure reads it (fix lane D2). */}
        {gapPro && gapView && gapView.atStopsP !== null && gapView.ifGapP !== null && (
          <Card data-testid="risk-gap-heat">
            <CardContent className="space-y-1 p-4 text-sm">
              <p>{GAP_HEAT_COPY.pair(fmtInr(gapView.atStopsP / 100), fmtInr(gapView.ifGapP / 100))}</p>
              {gapView.gapBasis === "lower-bound" && <p className="text-xs text-muted-foreground">{GAP_HEAT_COPY.lowerBound(gapView.notMeasuredRows)}</p>}
              {gapView.stoplessRows > 0 && <p className="text-xs text-muted-foreground">{GAP_HEAT_COPY.stopless(fmtInr(gapView.stoplessP / 100), gapView.stoplessRows)}</p>}
            </CardContent>
          </Card>
        )}
        {banDay && (
          <p className={`text-xs ${banDay.status === "unknown" ? "text-warning" : "text-muted-foreground"}`} data-testid="fo-ban-day">
            {foBanDayLine(banDay)}
          </p>
        )}
        {/* The page's ONE capital nudge — the cockpit, margin gauge and limits
            check below all show "—" for %-of-capital figures instead of a
            number computed on an invented base (invariant 6). */}
        {anyCapitalMissing && (
          <Card className="border-warning/40">
            <CardContent className="p-4 text-sm">
              <div className="font-medium text-warning">
                {equityCapital <= 0 && activeCapital <= 0
                  ? "No bucket capital is configured."
                  : equityCapital <= 0
                    ? "The equity bucket has no capital configured."
                    : "The Trade F&O bucket has no capital configured."}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Exposure, allocation, open-risk and margin-utilisation percentages divide by bucket
                capital, so they show &quot;—&quot; for that scope rather than a number computed on an
                invented base — and the concentration limit is not evaluated. Rupee figures need no base
                and are exact. Set it in Settings → Capital &amp; Go-Live.
              </p>
            </CardContent>
          </Card>
        )}
        <RiskCockpitClient
          inputs={inputs}
          capitals={{ equity: equityCapital, active: activeCapital, all: equityCapital + activeCapital }}
        />
        <MarginPanel summary={marginSummary} rates={marginRates} />
        {/* The page resolves the reference price (it owns the database) and
            hands it down; the chip writes a new one through
            `POST /api/risk/spot` (and "Keep my mark" through
            `POST /api/risk/spot/dismiss`) and `router.refresh()`, NOT through a server
            action handed down from here — an action would remount the cockpit
            below and reset its open row (AGENTS.md, R7). */}
        <ExpiryObligations summary={settlement} spotRefs={spotRefs} spotCloseDismissed={spotCloseDismissed} />
        <Card>
          <CardHeader>
            <CardTitle>Pre-trade limits check</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-3 text-xs text-muted-foreground">
              What-if: test a prospective order against your per-trade cap, daily-loss stop, max-open, max-trades and
              concentration limits (from Settings → Risk) before you place it.
            </p>
            <LimitCheck />
          </CardContent>
        </Card>
        <MtfDriftCard drift={mtfDriftRows} unpriced={unpricedMtf} bundleAsOf={MTF_BUNDLE_AS_OF} stale={mtfStale} />
        {exposures.length > 0 && (
          <VarPanel varResult={varResult} betaExp={betaExp} stress={stress} niftyDays={niftyReturns.length} />
        )}
        {greeks.count > 0 && (
          <>
            <GreeksPanel greeks={greeks} latestVix={latestVix} riskFreeLabel={riskFree.label} />
            <Card>
              <CardHeader>
                <CardTitle>India VIX (Greeks IV fallback)</CardTitle>
              </CardHeader>
              <CardContent>
                <BenchmarkPanel
                  symbol={VIX_SYMBOL}
                  meta={vixMeta}
                  purpose="Used as the IV fallback for the Greeks above when a position has no per-position implied vol set."
                />
              </CardContent>
            </Card>
          </>
        )}
        <SebiRadarPanel report={radar} />
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Bulk update — MTM price &amp; stops</CardTitle>
            </CardHeader>
            <CardContent>
              <MtmForm />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Auto-MTM from bhavcopy</CardTitle>
            </CardHeader>
            <CardContent>
              <BhavcopyMtm />
            </CardContent>
          </Card>
        </div>
        </ProGate>
      </div>
    </>
  );
}
