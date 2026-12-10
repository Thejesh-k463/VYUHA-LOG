import "server-only";
import { asc, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { priceHistory, riskConfig } from "@/lib/db/schema";
import { deriveOpenPositions, storedMarkEntryFor } from "@/lib/analytics/positions";
import { todayIstIso } from "@/lib/domain/trading-day";
import { adverseGaps, gapHeat, portfolioHeat, sectorConcentration, type HeatRow } from "@/lib/live/heat";
import { getGapSeries } from "@/lib/queries/gap-series";
import { computeStop, gateStop } from "@/lib/live/stop";
import { computeTrackerRow, DEFAULT_ATR_LENGTH, stagedPartRiskP } from "@/lib/live/tracker-row";
import { stagedGapParts, type StagedGapPart } from "@/lib/risk/staged-risk";
import { getStagedViews } from "@/lib/queries/staged";
import type { Bar, LivePosition, Mark, Paise } from "@/lib/live/types";
import { catchUpDailyMark, MAX_POSITION_KEYS } from "@/lib/quotes/persist-mark";
import { getLiveFeedProvider, resolveLiveFeed } from "@/lib/quotes/registry";
import { quoteKeyId, type Exchange, type ProviderHealth, type Quote, type QuoteKey } from "@/lib/quotes/types";
import { getAccounts, getSelectedAccountId } from "@/lib/queries/accounts";
import { getBucketCapital } from "@/lib/queries/bucket-capital";
import { getResultsDateMap, getSectorAndClassificationResolution } from "@/lib/queries/instruments";
import { getCorporateActions } from "@/lib/queries/corporate-actions";
import { getMtmMap } from "@/lib/queries/mtm";
import { getContractMarkMap } from "@/lib/queries/fo-marks";
import { contractKeyOf } from "@/lib/domain/contract-key";
import { foMarkNoteFor } from "./desk-copy";
import { getTrades } from "@/lib/queries/trades";
import type { BarsCap, DeskBar, DeskRow, FeedInfo, LiveDeskData } from "./desk-types";
import { sideOf } from "@/lib/domain/side";
import { corpActionsOf, indexCorpActions, partialOf, prevCloseOf } from "@/lib/live/positions-view";

/**
 * The Live Desk server loader — journal rows in, `LiveDeskData` out.
 *
 * ACCOUNT SCOPE (invariants 8 and 9). The single read is `getTrades()`, which
 * applies `getSelectedAccountId()`'s `accountId > 0 ? filter : all`. So the
 * desk shows ONE account when one is selected and EVERY account when the
 * selection is the aggregate 0 — the owner's Q19 ruling ("all accounts
 * aggregated, account filter in the header, account id on every row") is that
 * one line plus `accountId` riding on every row from `LivePosition` onward.
 * The desk writes nothing, so 0 stays a view and never reaches a write path.
 *
 * WHY IT LIVES UNDER `components/live/` rather than `lib/queries/`: this wave
 * owns `app/live/**` and `components/live/**` and nothing else, and a
 * cross-wave edit to `lib/queries/` is how two agents clobber one file. The
 * natural home is `lib/queries/live-desk.ts` and moving it there is a
 * one-import change — recorded rather than done quietly.
 *
 * UNITS (invariant 1). The journal hands out RUPEES at runtime (`moneyPaise`
 * converts on read, per-unit prices are REAL by design). Everything crossing
 * into `lib/live/` is converted to integer paise HERE, once, at this boundary.
 * Nothing below this file sees a rupee and nothing above it sees a paise
 * except through `desk-format.ts`.
 *
 * NULL IS A VALUE (invariant 6). No capital → `capitalP: null` → heat, % of
 * capital and every capital-relative figure come back null and the desk prints
 * a dash with the reason. There is no fallback capital figure anywhere here.
 *
 * ENTITLEMENT (owner ruling Q55, invariant 7). `/live` is a PARTIAL feature:
 * the journal's own record is free and R, risk at stop, heat, concentration and
 * the chart overlay are Pro. The client renders locked chips over those cells —
 * but hiding is not gating. Every one of those numbers used to be computed here
 * and shipped inside the RSC payload, where View Source reads it. So the
 * entitlement is a REQUIRED argument (a default is a leak the next call site
 * inherits by forgetting) and the Pro fields leave as `null`, the way
 * `lib/domain/lens-edge.ts` returns `edge: null` — null means NOT ENTITLED, and
 * every read site is forced to branch on it.
 */

/** Sessions of history fetched per symbol — enough for a 252-session 52w window. */
export const DESK_HISTORY_SESSIONS = 260;

/** Sessions of OHLC shipped to the client for the expanded chart. */
export const DESK_CHART_BARS = 120;

/** Distinct symbols whose OHLC is shipped. Beyond this the chart states the cap. */
export const DESK_CHART_SYMBOLS = 60;

/** Closes shipped per row for the inline sparkline. 30 is the cell's width. */
export const SPARK_SESSIONS = 30;

/** NSE cash equity ticks in 5 paise; a non-cash row disables tick rounding. */
const CASH_TICK_PAISE = 5;

/**
 * `FeedInfo` plus WHY the feed chosen in Settings is not the one running
 * (release-audit UJ-3, review R12) — `resolveLiveFeed().blockedReason`, null
 * when the stored and effective feeds agree. The sentence is built from
 * literals in `lib/quotes/registry.ts`, so it is safe to render as text.
 *
 * Declared HERE rather than on `FeedInfo` in `desk-types.ts` only because that
 * file sat outside this fix's owned set; folding the field into `FeedInfo` is
 * a type-only move with no runtime change.
 */
export type DeskFeedInfo = FeedInfo & { blockedReason: string | null };

const toPaise = (rupees: number): Paise => Math.round(rupees * 100);
const toPaiseOrNull = (v: number | null | undefined): Paise | null =>
  v === null || v === undefined ? null : Math.round(v * 100);

/**
 * `qty × avgPrice`, converted to paise and rounded ONCE (invariant 1).
 *
 * `avgPrice` is a per-unit LEVEL and stays REAL in the journal because rounding
 * it corrupts `qty × price`. `toPaise(avgPrice)` first and multiply after is
 * exactly that corruption: 1,000 shares at ₹123.456 come out ₹4 short of the
 * journal's own figure (`lib/analytics/positions.ts` rounds the product).
 */
const investedPaise = (qty: number, avgPrice: number): Paise => Math.round(qty * avgPrice * 100);

/** DB exchange text → the quote key's exchange. Unknown text stays NSE-shaped. */
function asExchange(raw: string): Exchange {
  const v = (raw ?? "").trim().toUpperCase();
  return v === "BSE" || v === "NFO" || v === "BFO" || v === "MCX" || v === "CDS" ? (v as Exchange) : "NSE";
}

/**
 * Ascending OHLCV history for the symbols on the desk, in paise.
 *
 * Reads `price_history` directly rather than `getBarsMap()` because that
 * projection drops `open` and `volume` — with them the desk's RVOL column is
 * permanently null and the chart has no candles. Same table, same order, one
 * `inArray` query, no new WHERE: the cost of the wider projection is two more
 * columns per row, and the alternative is fabricating an open (invariant 6).
 */
function readBars(symbols: string[]): Map<string, Bar[]> {
  const out = new Map<string, Bar[]>();
  const wanted = [...new Set(symbols.map((s) => s.trim().toUpperCase()))].filter(Boolean);
  if (wanted.length === 0) return out;
  const rows = db
    .select({
      symbol: priceHistory.symbol,
      date: priceHistory.date,
      open: priceHistory.open,
      high: priceHistory.high,
      low: priceHistory.low,
      close: priceHistory.close,
      volume: priceHistory.volume,
    })
    .from(priceHistory)
    .where(inArray(priceHistory.symbol, wanted))
    .orderBy(asc(priceHistory.symbol), asc(priceHistory.date))
    .all();
  for (const r of rows) {
    const key = r.symbol.toUpperCase();
    const arr = out.get(key) ?? [];
    arr.push({
      date: r.date,
      openP: toPaiseOrNull(r.open),
      highP: toPaiseOrNull(r.high),
      lowP: toPaiseOrNull(r.low),
      closeP: toPaise(r.close),
      volume: r.volume ?? null,
    });
    out.set(key, arr);
  }
  // Trim from the FRONT: the desk's windows (ATR, RVOL, 52w) all look back
  // from today, so the oldest bars are the ones nothing reads.
  for (const [k, arr] of out) if (arr.length > DESK_HISTORY_SESSIONS) out.set(k, arr.slice(-DESK_HISTORY_SESSIONS));
  return out;
}

/**
 * The bars the chart panel is allowed to draw.
 *
 * No shape change — `DeskBar` IS `lib/live/types.ts` `Bar` — only a filter: a
 * bar with no open/high/low cannot be drawn as a candle, and squaring it off
 * into a doji that never traded would invent a session (invariant 6).
 */
function toDeskBars(bars: readonly Bar[]): DeskBar[] {
  const out: DeskBar[] = [];
  for (const b of bars) {
    if (b.openP === null || b.highP === null || b.lowP === null) continue;
    out.push(b);
  }
  return out;
}

/**
 * Load the desk.
 *
 * Async because the quote provider's `snapshot()` is — the EOD provider that
 * ships in v4.0 does no network I/O at all, and the same call site serves a
 * streaming provider in v4.1 without changing shape.
 */
export async function loadLiveDesk(entitlement: { pro: boolean }): Promise<LiveDeskData & { feed: DeskFeedInfo }> {
  const today = todayIstIso();
  const trades = getTrades();
  const mtm = getMtmMap();
  // No margin map: nothing estimates a funded amount any more (D7).
  // v4.9.0 W2 FE-02: NSE's F&O bhavcopy marks, a derivative's first rung.
  const contractMarks = getContractMarkMap(trades);
  const positions = deriveOpenPositions(trades, mtm, today, contractMarks);

  const byId = new Map(trades.map((t) => [t.id, t]));
  const accountNames = new Map(getAccounts().map((a) => [a.id, a.name]));
  // v4.8.0 P1 — the sector chain and the LEVELS-aware chain (C4, D4) from ONE
  // `instruments` read and one pass over the bundled taxonomy. They were two
  // calls, each reading the table and walking the taxonomy afresh; the maps
  // are the same two maps (`tests/positions-window.test.ts`).
  //
  // `classes` is the Positions tab's industry cohort: a user tag or an
  // index-map hit is sector-only (industry null), so that row falls UP to its
  // sector in the Industry view.
  const { sectors, classes } = getSectorAndClassificationResolution();
  // Q-9. One read for the whole desk, keyed on the upper-cased symbol — the
  // same shape as `sectors` above, and for the same reason: 40+ rows must not
  // each go back to `instruments`.
  const resultsDates = getResultsDateMap();
  // C4 (P5) — recorded corporate actions. Reference data (no account_id): a
  // split is a fact about the scrip, not about one book. One read, indexed by
  // symbol ONCE (bonus + split, exDate ≥ today − 30 days) — the per-row scan
  // it replaces was positions × actions (v4.8.0 P1).
  const corpActionIndex = indexCorpActions(getCorporateActions(), today);
  const capital = getBucketCapital();
  const equityCapitalP = capital.equityCapital > 0 ? toPaise(capital.equityCapital) : null;
  const activeCapitalP = capital.activeCapital > 0 ? toPaise(capital.activeCapital) : null;
  const totalCapitalP = capital.totalCapital > 0 ? toPaise(capital.totalCapital) : null;

  // risk_config: the global row is the desk's setting. A missing row, or a null
  // risk_pct_ppm inside it, is the "risk not set" state — never a default 2%.
  const risk = db.select().from(riskConfig).all().find((r) => r.scope === "global") ?? null;
  const riskPpm = risk?.riskPctPpm ?? null;
  const atrLength = risk?.stopAtrLen ?? DEFAULT_ATR_LENGTH;

  const barsBySymbol = readBars(positions.map((p) => p.symbol));

  // ── Marks ────────────────────────────────────────────────────────────────
  // The provider is the seam W2 replaces; the desk asks it for a snapshot and
  // falls back to what is already stored, so the tracker still renders with the
  // provider layer absent.
  //
  // THE STORED SELECTION IS RESOLVED, exactly as `app/api/live/feed/route.ts`
  // resolves it. `getQuoteProvider()` with no argument ignores
  // `settings.live_feed_provider` and always built the end-of-day provider, so
  // a user who had chosen "My typed marks — Nothing is fetched, ever" still had
  // the desk read the bhavcopy behind their choice, while the Settings card
  // showed the choice as saved.
  const provider = await getLiveFeedProvider();
  const keys: QuoteKey[] = positions.map((p) => ({
    symbol: p.symbol,
    exchange: asExchange(p.exchange),
    tradingsymbol: p.tradingsymbol,
  }));
  // ── The SUBSCRIPTION set, deduped (owner ruling A-5) ─────────────────────
  // `keys` above is one per POSITION, because the row loop reads `keys[i]` to
  // pair a row with its own quote. What the PROVIDER is asked for is one per
  // SCRIP: two open trades in one scrip (a pyramided entry, two accounts under
  // the aggregate view) are one subscription, and asking twice spends the same
  // ceiling twice — on Angel One it also moves the whole book into a slower
  // cadence tier for nothing. `app/api/live/stream/route.ts` and
  // `lib/quotes/persist-mark.ts` have deduped on `quoteKeyId()` since v4.1;
  // the SSR half did not, so the snapshot and the stream disagreed about the
  // size of the very same book. `MAX_POSITION_KEYS` is imported rather than
  // restated so the cap cannot drift from the stream route's.
  const snapshotKeys: QuoteKey[] = [];
  {
    const seen = new Set<string>();
    for (const k of keys) {
      const id = quoteKeyId(k);
      if (seen.has(id)) continue;
      seen.add(id);
      snapshotKeys.push(k);
      if (snapshotKeys.length >= MAX_POSITION_KEYS) break;
    }
  }
  let quotes = new Map<string, { ltp: number; staleness: Mark["staleness"]; asOf: string }>();
  /** The snapshot as the provider gave it — what the day's mark is written from. */
  let rawQuotes: Quote[] = [];
  // `state` is OpenAlgo's extra health field (`OpenAlgoHealth`), read the same
  // way `app/api/live/feed/route.ts` reads it. A provider without one falls
  // back to ok/disabled below.
  let health: ProviderHealth & { state?: string } = { ok: true };
  /**
   * The deduped key count the provider was ACTUALLY handed, for `FeedInfo`.
   * It stays null until a snapshot comes back, so a provider that threw
   * publishes "not known" rather than a count nothing was ever asked for
   * (invariant 6) — the client branches on the null.
   */
  let symbolCount: number | null = null;
  try {
    const snap = await provider.snapshot(snapshotKeys);
    symbolCount = snapshotKeys.length;
    rawQuotes = [...snap.values()];
    quotes = new Map([...snap].map(([k, q]) => [k, { ltp: q.ltp, staleness: q.staleness, asOf: q.asOf }]));
    health = await provider.health();
  } catch (e) {
    // A provider that throws must not take the journal's own record with it —
    // and it must not take its own DIAGNOSIS with it either.
    //
    // This used to rebuild health from the thrown MESSAGE alone, which dropped
    // `state`, so `FeedInfo` below fell back to "disabled". `GET /api/live/feed`
    // calls `health()` directly and published "no-key" off the very same
    // provider and the very same database, and `showConnectPrompt()`
    // (`lib/live/connect-prompt.ts`, owner answer Q24) fires only on `no-key`
    // and `unreachable` — so the once-a-day desk prompt was dead for exactly
    // the state it exists for: a consented broker feed with no connection saved
    // for the SELECTED account (switch accounts and the connection is gone).
    // Only an EMPTY book escaped, because `snapshot([])` returns before it can
    // throw and `health()` is reached the ordinary way.
    //
    // `health()` NEVER throws, by contract (`lib/quotes/types.ts`), and it makes
    // no request of its own on Upstox or Angel One; OpenAlgo answers the gate
    // states without one and probes `/funds` only when the gate is open — which
    // is the path where the desk has already failed and "unreachable" is the
    // very answer being sought. The `try` is belt and braces: a provider that
    // breaks its own contract still must not cost the journal its record.
    const thrown = e instanceof Error ? e.message : "The quote provider could not be read.";
    let reported: (ProviderHealth & { state?: string }) | null = null;
    try {
      reported = await provider.health();
    } catch {
      reported = null;
    }
    // The adapter's verdict is used ONLY when it has one. A provider reporting
    // itself healthy has explained nothing about the throw, and publishing its
    // `ok: true` would print a green pill over a desk that priced nothing — so
    // there the thrown sentence stays the only thing stated (invariant 6).
    health = reported && !reported.ok ? { ...reported, reason: reported.reason ?? thrown } : { ok: false, reason: thrown };
  }

  // ── The automatic day mark, SECOND door (owner answer Q25) ────────────────
  // The first is `app/api/live/stream/route.ts`, on connect. This one covers
  // the desk that renders after 15:30 without a stream ever opening — a
  // reload, a browser that dropped the EventSource, a tab opened at 16:10.
  // Whichever runs first writes; the per-(symbol, IST day) row in mtm_prices
  // makes the other a no-op the same day (the stamp is display-only), and `catchUpDailyMark()` is a no-op for a
  // non-streaming (or mock) provider, before the close and on a weekend. It
  // never throws: a failed mark must cost the mark, never the desk.
  //
  // It is deliberately AFTER `getMtmMap()` above. The prices it writes are the
  // very snapshot this render is already printing, so re-reading the store to
  // pick them up would change nothing and cost a query.
  await catchUpDailyMark(provider.capabilities, rawQuotes);

  // ── Staged ladders (fix lane FX-MKT, K2 / D7) ─────────────────────────────
  // A staged position carries a stop PER TRANCHE. Two queries for all of them
  // (the /risk page's batched read), reduced to paise parts once — one per
  // stopped tranche at its own fill, one stopless remainder — and read by the
  // tracker row's riskAtStop, heat and the gap triple alike, so the three agree.
  const stagedParts = new Map<number, StagedGapPart[]>();
  for (const [id, view] of getStagedViews(positions.filter((p) => byId.get(p.id)?.staged).map((p) => p.id))) {
    // No open tranche = read like an unstaged row (the position stop), exactly
    // as /risk does when its tranche list is empty.
    if (view.position.openTranches.length === 0) continue;
    stagedParts.set(
      id,
      stagedGapParts(view.position.openTranches.map((tr) => ({ qty: tr.openQty, price: tr.price, stop: tr.effectiveSl }))),
    );
  }

  const rows: DeskRow[] = [];
  let newestAsOf: string | null = null;

  for (const [i, p] of positions.entries()) {
    const t = byId.get(p.id);
    const isShort = t ? sideOf(t) === "short" : false;
    const sector = sectors.get(p.symbol.toUpperCase()) ?? null;
    const cls = classes.get(p.symbol.toUpperCase()) ?? null;
    // A CONTRACT HAS NO BARS OF ITS OWN (release-audit M-B1, review R1).
    // `price_history` is keyed on `symbol`, and a derivative's `symbol` is its
    // UNDERLYING — so a stock option or future over a scrip with stored history
    // read the cash scrip's bars as its own, in six places at once: the previous
    // close (P7 "since the close", both give-back sums), the day change (and
    // `applyTicks`' fallback to it), the ATR (stop distance in ATR, the near-stop
    // tint, the ATR branch of the stop tree below), RVOL, the 52w distance and
    // the spark. An index option escaped only because nobody stores NIFTY bars.
    // Empty is the honest answer: every one of those readers prints its dash.
    const isContract = t?.instrumentType === "option" || t?.instrumentType === "future";
    const bars = isContract ? [] : (barsBySymbol.get(p.symbol.toUpperCase()) ?? []);

    const position: LivePosition = {
      id: p.id,
      accountId: t?.accountId ?? 0,
      symbol: p.symbol,
      tradingsymbol: p.tradingsymbol,
      segment: p.segment,
      instrumentType: t?.instrumentType ?? null,
      side: isShort ? "short" : "long",
      qty: p.qty,
      // A LEVEL, for display only. Every money figure is built from
      // `investedP` below, which multiplies the REAL average.
      avgEntryP: toPaise(p.avgPrice),
      investedP: investedPaise(p.qty, p.avgPrice),
      entryDate: (isShort ? t?.sellDate : t?.buyDate) ?? null,
      slPlannedP: toPaiseOrNull(t?.slPlanned),
      trailingSlP: toPaiseOrNull(t?.trailingSl),
      targetPlannedP: toPaiseOrNull(t?.targetPlanned),
      // riskAmount is a ₹ AMOUNT column (paise at rest, rupees at runtime) and
      // is R FROZEN AT FIRST ENTRY (invariant 4). Null stays null: open-R is
      // then null too, never re-derived from today's stop.
      riskAmountP: toPaiseOrNull(t?.riskAmount ?? null),
      lotSize: t?.lotSize ?? null,
      sector: sector?.sector ?? null,
      sectorTier: sector?.tier ?? null,
    };

    // `keys[i]` is this position's own quote key — the two arrays are built
    // from `positions` in one order and are never filtered apart.
    const quoted = quotes.get(quoteKeyId(keys[i]));
    // ONE implementation of the stored-mark precedence, shared with
    // `deriveOpenPositions` (owner ruling A-1): a DERIVATIVE drops the
    // `symbol` rung, because `mtm_prices` is keyed on symbol and a contract
    // carries its UNDERLYING there — reading it printed the underlying's cash
    // price as this contract's premium, under a "Stored mark" badge. The desk
    // and the tracker held that precedence separately, which is how they came
    // to disagree; they now cannot.
    const storedEntry = storedMarkEntryFor(
      {
        symbol: p.symbol,
        tradingsymbol: p.tradingsymbol,
        instrumentType: position.instrumentType,
        exchange: p.exchange,
        expiry: p.expiry,
        strike: p.strike,
        optionType: p.optionType,
      },
      mtm,
      contractMarks,
    );
    const storedMark = storedEntry?.price ?? null;
    const mark: Mark = quoted
      ? { markP: quoted.ltp, staleness: quoted.staleness, asOf: quoted.asOf }
      : storedEntry?.source === "contract"
        ? // v4.9.0 W2 FE-02: NSE's F&O bhavcopy close for THIS contract, with
          // the day it belongs to — never asOf:null, so an old mark is never
          // read as today's.
          { markP: toPaise(storedEntry.price), staleness: "eod", asOf: storedEntry.asOf }
      : storedMark !== null
        ? // `mtm_prices` has NO source column, and `persist-mark.ts` writes feed
          // marks into the same table the manual MTM editor writes to. The
          // provenance of this row is therefore UNKNOWN, so the badge says
          // "Stored mark" (`desk-copy.ts` `stalenessLabel`) and not "Manual
          // mark" — the staleness key stays "manual" because that is the
          // `Staleness` union's name for it in `lib/quotes/types.ts`.
          { markP: toPaise(storedMark), staleness: "manual", asOf: null }
        : t?.closingPrice != null
          ? { markP: toPaise(t.closingPrice), staleness: "eod", asOf: null }
          : { markP: null, staleness: null, asOf: null };
    if (mark.asOf && (newestAsOf === null || mark.asOf > newestAsOf)) newestAsOf = mark.asOf;

    const capitalP = p.bucket === "active" ? activeCapitalP : equityCapitalP;
    const row = computeTrackerRow(position, mark, { today, capitalP, bars, atrLength }, stagedParts.get(p.id) ?? null);

    // The stop TREE (owner ruling Q33: manual → structure → ATR → percent). The
    // recorded level is the manual branch; with no risk percentage the result is
    // `{kind:"risk-not-set"}` and the row routes to the Sizing Lab rather than
    // printing a level the user never chose.
    const stop = computeStop(
      {
        side: position.side,
        entryP: position.avgEntryP,
        tickP: p.segment.startsWith("eq_") ? CASH_TICK_PAISE : 0,
        lotSize: position.lotSize ?? 1,
        manualStopP: row.effectiveStopP,
        atrP3: row.atrP3,
      },
      {
        riskPpm,
        capitalP,
        stopMethod: (risk?.stopMethod as "manual" | "structure" | "atr" | "percent" | null) ?? null,
        atrMultPermille: risk?.stopAtrMultPermille ?? null,
        defaultPctPpm: risk?.stopDefaultPctPpm ?? null,
        deployCapPpm: risk?.deployCapPpm ?? null,
      },
    );

    // The paywall boundary is HERE, on the way onto the wire, and it is a
    // whole-field null rather than a 0 or an omitted key: `desk-format.ts`
    // renders null as the em dash and the client renders <ProLock> instead,
    // so the two states stay distinguishable in the type as well as on screen.
    const gated = entitlement.pro
      ? row
      : {
          ...row,
          riskAtStopP: null,
          riskAmountP: null,
          openRPpm: null,
          pctOfCapital: { ppm: null, denominator: null },
        };

    rows.push({
      ...gated,
      accountName: accountNames.get(position.accountId) ?? null,
      bucket: p.bucket,
      broker: p.broker,
      // `keys[i]` is THIS position's quote key (the two arrays are built from
      // `positions` in one order and never filtered apart), so the row and the
      // subscription agree on the exchange by construction. The live stream is
      // keyed on `exchange:tradingsymbol`; without this the client would have
      // to guess one to match a tick to a row.
      exchange: keys[i].exchange,
      isin: t?.isin ?? null,
      entryDate: position.entryDate,
      lotSize: position.lotSize,
      // The journal's own instrument type, carried so the client can tell a
      // contract from a cash scrip without guessing at the tradingsymbol
      // (ruling 4.2-8, the "Not priced by this feed" label).
      instrumentType: position.instrumentType,
      // v4.9.0 W2 FE-02: the F&O bhavcopy note beside the pill (desk-copy
      // `foMarkNoteFor`) — a statement about where the mark came from, free.
      foMarkNote: foMarkNoteFor({
        instrumentType: position.instrumentType,
        quoted: !!quoted,
        keyed: contractKeyOf({ symbol: p.symbol, instrumentType: position.instrumentType, exchange: p.exchange, expiry: p.expiry, strike: p.strike, optionType: p.optionType }) !== null,
        contract: storedEntry?.source === "contract" ? { untraded: storedEntry.untraded, asOf: storedEntry.asOf } : null,
      }),
      // FREE, deliberately — a results date is a fact about the company, the
      // same kind of thing as the symbol itself, so it does not pass through
      // the `gated` boundary above (owner ruling Q-9, and invariant 7's spirit:
      // the user's own record is never held hostage).
      resultsDate: resultsDates.get(p.symbol.toUpperCase()) ?? null,
      mtf: p.isMtf
        ? {
            // BOTH money fields are nullable now (D7): `toPaise(p.fundedAmount)`
            // would render "₹0" — a STATED zero — for a row the journal never
            // priced. `desk-format.money(null)` is the em dash, and the block
            // states the reason beside it.
            fundedP: toPaiseOrNull(p.fundedAmount),
            ownCapitalP: toPaiseOrNull(p.ownCapital),
            accruedInterestP: toPaise(p.accruedInterest),
            unstated: p.ownCapitalUnstated,
          }
        : null,
      // The SAME boundary as the four scalars above, and for the same reason:
      // `stop` is an OBJECT carrying `qty`, `riskBudgetP`, `deployedP` and
      // `riskAtStopP`, so shipping it verbatim handed a free reader the very
      // risk-at-stop figure the row two lines up had just nulled.
      stop: entitlement.pro ? stop : gateStop(stop),
      spark: bars.slice(-SPARK_SESSIONS).map((b) => b.closeP),
      // ── v4.7.0 C4 — the Positions tab ──────────────────────────────────────
      industry: cls?.industry ?? null,
      sectorName: cls?.sector ?? null,
      classSource: cls?.source ?? null,
      // D6 (free): from the PARENT row's quantities and REAL averages
      // (invariant 5), never `grossPnl`; null when nothing is booked.
      partial: t
        ? partialOf({
            side: position.side,
            buyQty: t.buyQty,
            sellQty: t.sellQty,
            avgBuyPrice: t.avgBuyPrice,
            avgSellPrice: t.avgSellPrice,
          })
        : null,
      corpActions: corpActionsOf(corpActionIndex, p.symbol),
      prevCloseP: prevCloseOf(bars, today),
      // D10 — PRO ONLY, the same boundary as the four scalars above: the
      // calculator's defaults carry capital, which the free wire never does.
      sizing: entitlement.pro && capitalP !== null && riskPpm !== null && riskPpm > 0 ? { capitalP, riskPpm } : null,
      // D8 — a derivative's STORED contract expiry; nothing is parsed from a
      // tradingsymbol (an expiry the journal never recorded is omitted).
      expiry:
        (position.instrumentType === "option" || position.instrumentType === "future") && t?.expiry && /^\d{4}-\d{2}-\d{2}$/.test(t.expiry)
          ? t.expiry
          : null,
      slPlannedP: position.slPlannedP,
      trailingSlP: position.trailingSlP,
    });
  }

  // ── Heat and concentration ───────────────────────────────────────────────
  // Both take the SAME reduced rows, so the strip and the sector table can
  // never disagree about which positions were counted.
  // A staged row stays ONE row (the "N of M have a stop" counts and the sector
  // table count positions) but hands heat its per-tranche parts (D7).
  const heatRows: HeatRow[] = rows.map((r) => {
    const parts = stagedParts.get(r.id);
    return {
      id: r.id,
      riskAtStopP: r.riskAtStopP,
      investedP: r.investedP,
      sector: r.sector,
      sectorTier: r.sectorTier,
      ...(parts && r.riskAtStopP !== null
        ? {
            riskPartsP: parts.filter((x) => x.stopP !== null).map((x) => stagedPartRiskP(r.side, x)),
            riskLowerBound: parts.some((x) => x.stopP === null),
          }
        : {}),
    };
  });
  // Both are Pro (Q55), so an unlicensed payload carries neither — not an
  // empty decoy, which would read as "your book has no exposure".
  const heat = entitlement.pro ? portfolioHeat(heatRows, totalCapitalP, risk?.heatCeilingPpm ?? null) : null;
  const concentration = entitlement.pro ? sectorConcentration(heatRows) : null;
  // v4.9.0 W2 FE-05: the heat triple — at stops / if they gap / stopless —
  // from ONE pure function (`gapHeat`), the same one /risk reads. PRO ONLY:
  // on the free wire the key is ABSENT (e2e FAIL-AP pin: no "gapHeat" text).
  const gapView = entitlement.pro
    ? (() => {
        const series = getGapSeries(
          rows.map((r) => {
            const tr = byId.get(r.id);
            return { id: r.id, symbol: r.symbol, instrumentType: r.instrumentType, exchange: tr?.exchange ?? null, expiry: tr?.expiry ?? null, strike: tr?.strike ?? null, optionType: tr?.optionType ?? null };
          }),
        );
        // A staged row is one gap row per stopped tranche plus one stopless
        // row (D7) — the same `stagedGapParts` /risk reads.
        return gapHeat(
          rows.flatMap((r) => {
            const gaps = adverseGaps(series.get(r.id) ?? [], r.side);
            const parts = stagedParts.get(r.id);
            if (parts) return parts.map((part) => ({ id: r.id, side: r.side, ...part, markP: r.markP, gaps }));
            return [{ id: r.id, side: r.side, qty: r.qty, investedP: r.investedP, stopP: r.effectiveStopP, markP: r.markP, gaps }];
          }),
        );
      })()
    : null;

  // ── Chart payload, capped and stated ─────────────────────────────────────
  const chartSymbols = [...new Set(rows.map((r) => r.symbol.toUpperCase()))];
  const shipped = chartSymbols.slice(0, DESK_CHART_SYMBOLS);
  const barsOut: Record<string, DeskBar[]> = {};
  let trimmed = chartSymbols.length > shipped.length;
  for (const s of shipped) {
    const all = toDeskBars(barsBySymbol.get(s) ?? []);
    if (all.length > DESK_CHART_BARS) trimmed = true;
    barsOut[s] = all.slice(-DESK_CHART_BARS);
  }
  const barsCap: BarsCap = { sessions: DESK_CHART_BARS, symbols: DESK_CHART_SYMBOLS, trimmed };

  // UJ-3 (R12): the Settings choice as RESOLVED — the same call
  // `app/api/live/feed/route.ts` answers the Settings card from, so /live and
  // Settings give one reason. FREE: why a feed is not running is not a Pro fact.
  const feedState = await resolveLiveFeed();
  const feed: DeskFeedInfo = {
    providerId: provider.capabilities.id,
    label: provider.capabilities.label,
    streaming: provider.capabilities.streaming,
    staleness: provider.capabilities.staleness,
    ok: health.ok,
    // The SAME fallback `app/api/live/feed/route.ts` applies, so the desk and
    // the Settings card can never disagree about why a feed is not running.
    healthState:
      health.state === "ok" || health.state === "no-key" || health.state === "unreachable" || health.state === "disabled"
        ? health.state
        : health.ok
          ? "ok"
          : "disabled",
    reason: health.reason ?? null,
    asOf: newestAsOf,
    // The DEDUPED subscription size, not `rows.length` — the client states the
    // Angel One cadence from it before the stream ever connects.
    symbolCount,
    blockedReason: feedState.stored !== feedState.effective ? (feedState.blockedReason ?? null) : null,
  };

  return {
    rows,
    heat,
    ...(gapView ? { gapHeat: gapView } : {}),
    concentration,
    accounts: getAccounts().map((a) => ({ id: a.id, name: a.name })),
    selectedAccountId: getSelectedAccountId(),
    feed,
    riskNotSet: riskPpm === null || riskPpm <= 0,
    atrLength,
    barsBySymbol: barsOut,
    barsCap,
    today,
    positions: {
      deployCapPpm: risk?.deployCapPpm ?? null,
      atrMultPermille: risk?.stopAtrMultPermille ?? null,
      // PRO ONLY (D10/D5): the % of capital and the deploy-cap marker are Pro,
      // and capital stays off the free wire exactly as `pctOfCapital` does.
      capitalP: entitlement.pro ? totalCapitalP : null,
    },
  };
}
