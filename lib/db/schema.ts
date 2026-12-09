import { sql } from "drizzle-orm";
import {
  customType,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * ₹ amount stored as INTEGER paise at rest (P0.1 — exact money, no float drift),
 * exposed as rupees (number) at runtime so call sites keep working unchanged.
 * Per-unit PRICE columns (avg prices, SL/TSL/target, strike, FMV) stay REAL —
 * they are levels/quotients, not money amounts.
 */
const moneyPaise = customType<{ data: number; driverData: number }>({
  dataType: () => "integer",
  toDriver: (rupees) => Math.round(rupees * 100),
  fromDriver: (paise) => paise / 100,
});

/**
 * Vyuha schema — single-user local trade journal.
 *
 * Conventions:
 *  - ₹ AMOUNT columns are stored as INTEGER paise (P0.1) via the `moneyPaise`
 *    custom type below, exposed as rupees at runtime. Per-unit PRICE/level
 *    columns stay REAL. The pure charges engine computes natively in paise and
 *    applies statutory rounding (STT/CTT/stamp to nearest rupee).
 *  - Dates are stored as ISO strings (YYYY-MM-DD); timestamps as ISO datetime.
 *  - Booleans use integer({ mode: "boolean" }).
 *  - JSON columns use text({ mode: "json" }).
 */

const now = sql`(datetime('now'))`;

// ---------------------------------------------------------------------------
// trades — one row per round-trip or per leg (closed or open)
// ---------------------------------------------------------------------------
export const trades = sqliteTable(
  "trades",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull().default(1),

    // Classification
    broker: text("broker").notNull(), // dhan | zerodha | groww
    bucket: text("bucket").notNull(), // equity | active
    segment: text("segment").notNull(), // eq_delivery | eq_mtf | eq_intraday | index_option | stock_option | commodity_future | commodity_option | future
    instrumentType: text("instrument_type").notNull(), // equity | option | future
    exchange: text("exchange").notNull(), // NSE | BSE | MCX

    // Instrument
    symbol: text("symbol").notNull(), // underlying, e.g. NIFTY / RELIANCE
    tradingsymbol: text("tradingsymbol").notNull(), // raw scrip name as imported
    isin: text("isin"),
    expiry: text("expiry"), // ISO date
    strike: real("strike"),
    optionType: text("option_type"), // CE | PE | null
    lotSize: integer("lot_size"),

    // Quantities / prices
    buyQty: real("buy_qty").notNull().default(0),
    avgBuyPrice: real("avg_buy_price").notNull().default(0),
    buyValue: moneyPaise("buy_value_paise").notNull().default(0),
    sellQty: real("sell_qty").notNull().default(0),
    avgSellPrice: real("avg_sell_price").notNull().default(0),
    sellValue: moneyPaise("sell_value_paise").notNull().default(0),
    closingPrice: real("closing_price"), // for open MTM

    // Dates / times
    buyDate: text("buy_date"),
    sellDate: text("sell_date"),
    entryTime: text("entry_time"),
    exitTime: text("exit_time"),

    // P&L
    grossPnl: moneyPaise("gross_pnl_paise").notNull().default(0),
    chargesTotal: moneyPaise("charges_total_paise").notNull().default(0),
    netPnl: moneyPaise("net_pnl_paise").notNull().default(0),
    unrealisedPnl: moneyPaise("unrealised_pnl_paise").notNull().default(0),
    realisedPct: real("realised_pct"),
    isOpen: integer("is_open", { mode: "boolean" }).notNull().default(false),

    // Order counts (brokerage is per executed order; P&L files are aggregated)
    buyOrderCount: integer("buy_order_count").notNull().default(1),
    sellOrderCount: integer("sell_order_count").notNull().default(1),

    // Journal
    setupTag: text("setup_tag"),
    /**
     * The trader's own grade of the setup (v4.7.0 C2, migration 0079): 'A+' | 'A' |
     * 'B', OPTIONAL, typed at entry (SETUP_GRADES, lib/analytics/edge-clinic-contract.ts).
     * NULL = ungraded — never a grade cell in the Edge Clinic.
     */
    setupGrade: text("setup_grade").$type<"A+" | "A" | "B">(),
    notes: text("notes"),
    /**
     * THE SIGNAL this trade was taken on (v4.3.0, migration 0072) — a versioned
     * JSON envelope, as a RAW STRING.
     *
     * Deliberately NOT `{mode:"json"}` like `ruleViolations` below: an envelope
     * from a newer release must reach `parseSignal` (lib/domain/signal.ts)
     * unparsed so it can be discarded as a whole rather than half-read. That
     * module is the ONLY reader and the only writer of this value's CONTENT;
     * everything here just carries the string. Null on every imported row —
     * a broker file states no signal — and `{"v":1}` is the tombstone an
     * explicit clear stores. No money lives inside it (invariant 1).
     */
    signalJson: text("signal_json"),
    playbookId: integer("playbook_id"), // links to playbooks.id (P2.4 behavioral journaling)
    emotionTag: text("emotion_tag"), // one of EMOTION_TAGS in lib/analytics/behavior.ts
    slPlanned: real("sl_planned"), // original stop-loss
    trailingSl: real("trailing_sl"), // trailing stop-loss (TSL)
    targetPlanned: real("target_planned"),
    /**
     * The highest / lowest price traded while the position was open (v4.7.0 C2,
     * migration 0079) — typed by the user, both or neither. Per-unit PRICE LEVELS,
     * so REAL (invariant 1), and scaled by a split / bonus exactly as SL / TSL /
     * target are (lib/corporate-actions-apply.ts). MAE/MFE uses them only while
     * low ≤ min(entry, exit) and high ≥ max(entry, exit) (lib/analytics/mae-mfe.ts).
     */
    intraHigh: real("intra_high"),
    intraLow: real("intra_low"),
    riskAmount: moneyPaise("risk_amount_paise"),
    impliedVol: real("implied_vol"), // user-entered IV %, e.g. 20 for 20% (option Greeks)
    entryIv: real("entry_iv"),
    exitIv: real("exit_iv"),
    entryDte: integer("entry_dte"),
    hedgeStatus: text("hedge_status"), // unhedged | hedged | partial | not_applicable
    expiryOutcome: text("expiry_outcome"), // squared_off | expired_worthless | exercised | assigned | open
    adjustmentGroup: text("adjustment_group"),
    fmv31Jan2018: real("fmv_31jan2018"), // per-share FMV on 31-Jan-2018 (LTCG grandfathering; pre-2018 lots only)
    rMultiple: real("r_multiple"),
    /**
     * WHERE `risk_amount` came from (v4.4.0, migration 0073) — and therefore
     * whether a per-trade cap edit may move it:
     *   'cap'    the per-trade cap resolved for the row's CURRENT bucket/segment
     *            (`resolvePerTradeCap`, lib/risk/limits.ts). Re-priced by
     *            `repriceCapTrades` (lib/queries/risk-cap.ts) whenever the cap
     *            changes, so a 'cap' row ALWAYS holds today's cap and
     *            R = r2(net ÷ risk) — two caps are never averaged into one Avg R.
     *   'set'    a risk the user typed, or one derived from a stop they entered.
     *            Never moved by a cap edit.
     *   'frozen' a staged position's R, frozen at the first entry (invariant 4).
     *            Never moved by a cap edit.
     *   NULL     no risk — or a pre-0073 row the `risk-source-v1` data fix has
     *            not classified yet.
     */
    riskSource: text("risk_source"),
    ruleViolations: text("rule_violations", { mode: "json" }).$type<string[]>(),
    mistakeTags: text("mistake_tags", { mode: "json" }).$type<string[]>(),
    /**
     * WHY the trade was closed — "target", "stop", "trailing stop", "time",
     * "panic", "thesis changed"… Free text rather than an enum so a user's own
     * vocabulary survives; the UI offers a curated list.
     *
     * Blank means UNANSWERED, and every analytic over this column excludes
     * blanks rather than bucketing them as "other" (invariant 6).
     */
    exitTrigger: text("exit_trigger"),
    /**
     * When this trade was REVIEWED on the Trade Review Desk (v3.7, migration
     * 0055). Written by the journal route on any review save and by the
     * queue's explicit "Mark reviewed"; nulled by "Reopen". Nothing clears it
     * automatically.
     *
     * Blank means UNREVIEWED — the same rule exitTrigger states above: the
     * queue is the set of closed trades where this is null, and no analytic
     * may bucket a blank as reviewed (invariant 6). Migration 0055 backfilled
     * it to COALESCE(updated_at, created_at) for rows that already carried
     * evidence of hand-journalling (notes / exit trigger / mistake tags), so
     * an upgrading book does not wake up with a queue of work already done.
     */
    reviewedAt: text("reviewed_at"),

    // Staged (scaled) position — S1. When true, this trade's quantities and
    // prices are DERIVED from its trade_legs rows rather than typed directly:
    // buy_qty/avg_buy_price/sell_qty/avg_sell_price and the whole charge
    // breakdown are recomputed from the legs on every mutation. False keeps the
    // classic single-entry behaviour byte-for-byte, so nothing existing moves.
    staged: integer("staged", { mode: "boolean" }).notNull().default(false),

    /**
     * How this position was acquired, when it was NOT bought inside the
     * imported window.
     *
     *   null       bought normally — the overwhelming majority
     *   "unknown"  sold with no matching purchase in the file; the stock was
     *              acquired earlier, so the cost basis is unknowable from the
     *              data alone
     *   "ipo"      user-confirmed IPO allotment
     *   "bonus"    bonus / split / corporate action credit
     *   "gift"     transfer-in, gift or inheritance
     *
     * Anything other than null with `buy_value_paise = 0` has NO usable cost
     * basis, and is excluded from win rate, expectancy and ROM until the user
     * supplies one — reporting a 100% gain because the buy value happens to be
     * zero would be a fabrication.
     */
    acquisition: text("acquisition"),
    /** Per-share cost the user supplied for an acquisition-flagged trade. */
    acquisitionPrice: real("acquisition_price"),
    /** When the shares were acquired — starts the tax holding period. */
    acquisitionDate: text("acquisition_date"),
    /**
     * Cost per share RECOVERED from an import file's own footer, offered as a
     * suggestion. Deliberately a separate column from `acquisitionPrice`: a
     * derived number must never sit where a confirmed one lives, or the UI
     * cannot tell the user which of the two they are looking at.
     */
    suggestedBasisPrice: real("suggested_basis_price"),
    /** Provenance notes written by the importer (product derived, mixed bill…). */
    importNotes: text("import_notes"),
    /**
     * WHICH SIDE OPENED THE ROW (v4.6.0 W6, migration 0077): 'long' | 'short',
     * NULL until stated. A flat (fully closed) row cannot say this through its
     * quantities. NEVER read directly — `sideOf` (lib/domain/side.ts) reads the
     * quantities first and this column only on a flat row, with `backfillSide`
     * on NULL (the `trades-side-v1` data fix writes the same function). Every
     * insert/update that sets a leg quantity sets this in the same statement
     * (tests/readers-follow-writers.test.ts).
     */
    side: text("side").$type<"long" | "short">(),

    // Charges breakdown
    brokerage: moneyPaise("brokerage_paise").notNull().default(0),
    sttCtt: moneyPaise("stt_ctt_paise").notNull().default(0),
    exchangeTxn: moneyPaise("exchange_txn_paise").notNull().default(0),
    sebi: moneyPaise("sebi_paise").notNull().default(0),
    stampDuty: moneyPaise("stamp_duty_paise").notNull().default(0),
    ipft: moneyPaise("ipft_paise").notNull().default(0),
    gst: moneyPaise("gst_paise").notNull().default(0),
    dpCharges: moneyPaise("dp_charges_paise").notNull().default(0),
    mtfInterest: moneyPaise("mtf_interest_paise").notNull().default(0),
    // Broker-financed principal for an eq_mtf position (own-margin share excluded) —
    // set once at entry (explicit or auto-estimated from margin_config's eq_mtf %)
    // and reused by the daily accrual job + close-position recompute, so interest
    // is never silently recomputed off the FULL position value. Null = not MTF.
    mtfFundedAmount: moneyPaise("mtf_funded_amount_paise"),
    pledgeCharges: moneyPaise("pledge_charges_paise").notNull().default(0),

    // Provenance / dedup
    sourceFile: text("source_file"),
    importBatchId: integer("import_batch_id"),
    dedupHash: text("dedup_hash").notNull(),

    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("trades_account_broker_dedup_uq").on(t.accountId, t.broker, t.dedupHash),
    index("trades_segment_idx").on(t.segment),
    index("trades_bucket_idx").on(t.bucket),
    index("trades_sell_date_idx").on(t.sellDate),
    // Hot paths: every tracker/risk/accrual query filters is_open; the
    // playbook expectancy/discipline rollups group by playbook_id.
    index("trades_is_open_idx").on(t.isOpen),
    index("trades_playbook_idx").on(t.playbookId),
    index("trades_account_idx").on(t.accountId),
    // getTrades()'s exact filter+sort — WHERE account_id ORDER BY sell_date
    // DESC, created_at DESC, id DESC — as one composite, so the hottest query
    // in the app (25 force-dynamic pages) is an index scan instead of a
    // filesort, and so the /trades keyset seek can use it too.
    //
    // `id DESC` arrived in migration 0063 and is NOT decoration: the first two
    // keys are not a total order (an import batch shares one second-resolution
    // `created_at`), so without it the order inside a batch was whatever the
    // plan produced. The index KEEPS its 0043 name so the plan proof recorded
    // in docs/DECISIONS.md 2026-08-29 still names a real index.
    index("trades_account_sell_created_idx").on(t.accountId, sql`${t.sellDate} DESC`, sql`${t.createdAt} DESC`, sql`${t.id} DESC`),
    // Search v1 lookups (migration 0060). The same migration also creates the
    // FTS5 index `trades_fts` (external content, trigram tokenizer), its
    // content view `trades_fts_src` and the four triggers that keep it in
    // step with this table — none of which drizzle can express, so they have
    // NO mirror here. Query it with raw SQL: `SELECT rowid FROM trades_fts
    // WHERE trades_fts MATCH ?`. Migration 0060 documents the trigger design.
    index("trades_symbol_idx").on(t.symbol),
    index("trades_isin_idx").on(t.isin),
    index("trades_tradingsymbol_idx").on(t.tradingsymbol),
  ],
);

// ---------------------------------------------------------------------------
// trade_legs — the individual executions behind a staged (scaled) position.
//
// One row per fill: kind "entry" adds exposure, kind "exit" removes it. The
// parent trade row stays the aggregate (so every existing report, tax pack and
// risk view keeps working untouched) and is recomputed from these rows.
//
// Accounting, decided deliberately and relied on by lib/domain/staged.ts:
//   • PRICING is weighted-average — an exit books against the blended average
//     of all entry legs open at that moment. This matches the average price
//     your broker shows, so journal P&L never disagrees with the broker app.
//   • QUANTITY CONSUMPTION is FIFO — an exit retires the oldest open entry
//     legs first. Weighted-average pricing alone cannot say WHICH stop is
//     still live once you scale out; FIFO keeps quantities whole (no
//     fractional shares) and matches how traders describe it ("booked my
//     first tranche"). The two rules are independent and both are enforced.
//   • R is frozen at the FIRST entry's risk for the life of the position, so a
//     3R stays a 3R whether or not you pyramided.
//
// Charges are booked PER LEG (brokerage is per order, STT per execution), with
// DP charged once per exit DATE rather than once per leg.
// ---------------------------------------------------------------------------
export const tradeLegs = sqliteTable(
  "trade_legs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tradeId: integer("trade_id").notNull(),
    kind: text("kind").notNull(), // entry | exit
    /** 1-based order the legs were executed in; ties broken by id. */
    seq: integer("seq").notNull().default(1),

    tradeDate: text("trade_date").notNull(), // ISO date of this fill
    tradeTime: text("trade_time"), // HH:MM, when the broker file carries it
    qty: real("qty").notNull(),
    price: real("price").notNull(),

    // Entry legs only — each tranche carries its own stop, so you can run a
    // wide stop on the core and tight stops on the adds. "Apply to all" in the
    // UI simply writes the same value across every open entry leg.
    slPlanned: real("sl_planned"),
    trailingSl: real("trailing_sl"),
    targetPlanned: real("target_planned"),

    /** Charges attributable to THIS fill (paise). Parent = sum of legs. */
    chargesTotal: moneyPaise("charges_total_paise").notNull().default(0),
    /** Realised net P&L for an exit leg (paise); always 0 on entry legs. */
    netPnl: moneyPaise("net_pnl_paise").notNull().default(0),
    /** Blended average cost this exit booked against — frozen for audit. */
    avgCostAtExit: real("avg_cost_at_exit"),

    note: text("note"),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [
    index("trade_legs_trade_idx").on(t.tradeId),
    index("trade_legs_order_idx").on(t.tradeId, t.seq),
  ],
);

// ---------------------------------------------------------------------------
// capital_snapshots
// ---------------------------------------------------------------------------
export const capitalSnapshots = sqliteTable("capital_snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().default(1),
  bucket: text("bucket").notNull(),
  asOfDate: text("as_of_date").notNull(),
  openingCapital: real("opening_capital").notNull().default(0),
  deployed: real("deployed").notNull().default(0),
  available: real("available").notNull().default(0),
  realisedPnlToDate: real("realised_pnl_to_date").notNull().default(0),
  createdAt: text("created_at").notNull().default(now),
});

// ---------------------------------------------------------------------------
// capital_goals — Expected Capital / goal tracking (migration 0052, v3.6).
// One goal per (account, bucket). The BASELINE is frozen at creation so
// progress is measured against what the book actually held when the goal was
// set, not against later capital edits.
//
// ── The paise/rupee boundary, stated (invariant 1) ──────────────────────────
// The legacy capital columns (`accounts.equity_capital`, `settings
// .equity_capital`/`active_capital`, `capital_snapshots.*`) are REAL rupees —
// they predate P0.1. THIS table's money columns are INTEGER paise via the
// `moneyPaise` custom type: paise at rest, rupees at runtime. Do not convert
// again in application code — that is the 100× bug.
//
// Nullable targets are REFUSED at the write path, never defaulted: a goal of
// ₹0 or +0% is a statement the user did not make (invariant 6 in spirit).
// `baseline_capital_paise` NULL means capital was UNKNOWN when the goal was
// created; %-profit goals require a known baseline and are refused without
// one, and progress on such a goal renders "—", never 0.
// ---------------------------------------------------------------------------
export const capitalGoals = sqliteTable(
  "capital_goals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull(),
    bucket: text("bucket").notNull(), // equity | active | total
    kind: text("kind").notNull(), // absolute | pct_profit
    /** ₹ capital level to reach (absolute goals). Paise at rest, rupees at runtime. */
    targetAmount: moneyPaise("target_paise"),
    /** Profit % on the frozen baseline (pct_profit goals), e.g. 20 = +20%. */
    pctTarget: real("pct_target"),
    /** Bucket capital when the goal was created; NULL = unknown then. */
    baselineCapital: moneyPaise("baseline_capital_paise"),
    baselineDate: text("baseline_date").notNull(),
    targetDate: text("target_date"),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("capital_goals_account_bucket_uq").on(t.accountId, t.bucket)],
);

// ---------------------------------------------------------------------------
// bf_loss_lots — pre-journal brought-forward losses (migration 0054, v3.6).
// One row per loss vintage a FILED pre-journal return carried out: the set-off
// engine cannot see losses whose trades were never imported, so the user
// transcribes them here and lib/queries/bf-losses.ts seeds them into
// computeTaxTimeline as CarryForwardLots. Seeded lots enter set-off and
// expiry math exactly like journal-tracked ones (pruneExpired on entry).
//
// `head` is the engine's OWN LossBucket union verbatim — 'stcl' | 'ltcl' |
// 'speculative' | 'nonSpeculative' (lib/analytics/capital-gains.ts); the
// typed LOSS_HEADS list in lib/queries/bf-losses.ts breaks compilation if
// the union moves. `amountPaise` is the still-unabsorbed carry-out figure;
// `originalAmountPaise` (nullable — the user may only know the remainder) is
// what the loss was when incurred, for loss-ledger DISPLAY only: the pure
// ledger's null-over-guess contract is untouched, enrichment happens at the
// page layer.
//
// Money boundary (invariant 1): both money columns are INTEGER paise at rest
// via `moneyPaise`, rupees at runtime. Converting again is the 100× bug.
// UNIQUE(account, FY, head): one return per FY, one carry-out per head — a
// second entry for the same vintage is an edit, never a sibling. No seeding.
// ---------------------------------------------------------------------------
export const bfLossLots = sqliteTable(
  "bf_loss_lots",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull(),
    /** FY the loss was incurred, "YYYY-YY" (e.g. "2022-23"). */
    incurredFy: text("incurred_fy").notNull(),
    /** LossBucket verbatim: stcl | ltcl | speculative | nonSpeculative. */
    head: text("head").notNull(),
    /** ₹ still unabsorbed when the journal begins. Paise at rest, rupees at runtime. */
    amount: moneyPaise("amount_paise").notNull(),
    /** ₹ the loss was in the FY incurred (ledger display); NULL = user knows only the remainder. */
    originalAmount: moneyPaise("original_amount_paise"),
    note: text("note"),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("bf_loss_lots_account_fy_head_uq").on(t.accountId, t.incurredFy, t.head)],
);

// ---------------------------------------------------------------------------
// weekly_reviews — the Sunday ritual, one row per (account, ISO week)
// (migration 0056, v3.7 WS1).
//
// `weekStart` is the ISO MONDAY 'YYYY-MM-DD' produced by the one week bucketer
// the product uses (lib/analytics/week.ts, shared with disciplineByWeek) — two
// bucketers that disagree would file a user's note against a week their score
// never covered.
//
// `scoreAtCompletion` is a HISTORICAL FACT: the Process Score the user was
// looking at when they completed the review, never a cache to read back as the
// current figure. The live score is always recomputed and labelled separately
// ("score then" vs "score now"), so a later import moves the live number
// without rewriting what the user actually saw. NULL is legitimate — under the
// floor the score refuses to exist, and storing 0 would fabricate one
// (invariant 6). `completedAt` NULL means the week is OPEN: a row may hold
// nothing but a note typed mid-week.
//
// UNIQUE(account, week): the week does not happen twice — a second write is an
// edit. The note is the USER'S OWN PROSE, which is why account deletion
// snapshots this table to trash and a merge APPENDS a colliding source note to
// the target's row instead of dropping a sentence the user wrote
// (lib/queries/account-delete.ts).
// ---------------------------------------------------------------------------
export const weeklyReviews = sqliteTable(
  "weekly_reviews",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull(),
    /** ISO Monday of the week under review, "YYYY-MM-DD". */
    weekStart: text("week_start").notNull(),
    /** The user's own weekly note. Free text; never generated by the app. */
    note: text("note"),
    /** When the ritual was completed; NULL = the week is still open. */
    completedAt: text("completed_at"),
    /** The Process Score SHOWN at completion — history, not a cache. NULL when the week refused to score. */
    scoreAtCompletion: integer("score_at_completion"),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("weekly_reviews_account_week_uq").on(t.accountId, t.weekStart)],
);

// ---------------------------------------------------------------------------
// advance_tax_challans — dated advance-tax payments (migration 0058, v3.7 WS4).
// One row per challan the user really paid, transcribed from the receipt, so
// the engine can compute paid-AS-OF each s.234C instalment date instead of
// splitting one retyped scalar. Nothing is seeded or inferred from the journal.
//
// NO UNIQUE INDEX, deliberately: a challan serial is unique only per BSR code
// and BOTH are optional on a self-assessment receipt, so there is no natural
// key. A unique (fy, paid_on, amount) would refuse two genuinely separate
// payments of the same amount on the same day — real behaviour. The EDITOR
// warns on an exact duplicate; the schema allows it. The index below is a
// plain lookup index for the per-FY reads, not a constraint.
//
// Semantics = STATEMENTS OF FACT about money that left the user's bank, the
// same class as bfLossLots above (never aspirations like capitalGoals): on a
// merge they MOVE with the book, on a purge they are deleted with it, and like
// the lots they are NOT snapshotted to trash — the receipts exist.
//
// Money boundary (invariant 1): `amountPaise` is INTEGER paise at rest via
// `moneyPaise`, rupees at runtime. Converting again is the 100× bug.
// ---------------------------------------------------------------------------
export const advanceTaxChallans = sqliteTable(
  "advance_tax_challans",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull(),
    /** FY the payment belongs to, "YYYY-YY" (e.g. "2026-27"). */
    fy: text("fy").notNull(),
    /** ISO date the challan was paid — what s.234C's per-rung "paid as of" reads. */
    paidOn: text("paid_on").notNull(),
    /** ₹ paid. Paise at rest, rupees at runtime. */
    amount: moneyPaise("amount_paise").notNull(),
    /** Bank branch BSR code from the receipt; optional (self-assessment receipts often omit it). */
    bsrCode: text("bsr_code"),
    /** Challan serial — unique only WITHIN a BSR code, hence no key here. */
    challanSerial: text("challan_serial"),
    note: text("note"),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [index("advance_tax_challans_account_fy_idx").on(t.accountId, t.fy)],
);

// ---------------------------------------------------------------------------
// data_fixes — ledger of one-shot row rewrites that SQL cannot express
// (migration 0059). One row per fix name; lib/db/data-fixes.ts runs a fix
// only while its row is absent and writes the row in the same transaction.
// Machine state, not journal state: deliberately NOT in BACKUP_TABLES.
// ---------------------------------------------------------------------------
export const dataFixes = sqliteTable("data_fixes", {
  name: text("name").primaryKey(),
  appliedAt: text("applied_at").notNull(),
});

// ---------------------------------------------------------------------------
// atlas_daily / atlas_metric / atlas_staleness — the market-context CACHE
// (migration 0065, v4.0 Live Desk).
//
// A CACHE, not a source of truth: every row is recomputed from `price_history`
// rows the user already imported, so the tables can be dropped and rebuilt
// without losing anything the user typed. That is why they are deliberately
// NOT in BACKUP_TABLES (same reasoning as `data_fixes` above) and carry no
// `account_id` — market breadth is a property of the market, not of a book.
//
// Three tables rather than one blob because the three have different keys and
// different lifetimes:
//   * atlas_daily     — one row per session: the run's provenance.
//   * atlas_metric    — long form, one row per (metric, group), so a new metric
//                       is a row and not a schema change. EVERY row carries its
//                       own `denominator` and `coverage_ppm`: invariant 6 says
//                       a figure without its denominator is not publishable.
//   * atlas_staleness — one row per symbol we could NOT use, with the reason.
//                       "Excluded" and "insufficient history" are different
//                       facts and are never summed together.
//
// `spec_version` is semver on the FORMULA SET, not on the app. Changing
// "strictly above SMA" to "at or above" is a MAJOR bump and invalidates every
// stored row computed under the old one. `input_checksum` is sha256 over the
// sorted (symbol, date, close, volume) rows actually used; a mismatch makes a
// stored snapshot stale evidence, never data.
//
// Money/ratio convention (invariant 1): ratios are ppm INTEGERS
// (`value_ppm`, `coverage_ppm`); counts are plain integers. A raw count metric
// (advances, declines) puts its count in `numerator` and leaves `value_ppm`
// null rather than pretending a count is a ratio.
// ---------------------------------------------------------------------------
export const atlasDaily = sqliteTable("atlas_daily", {
  asOf: text("as_of").primaryKey(), // the ANCHOR session (latest modal), not max(date)
  generatedAt: text("generated_at").notNull().default(now),
  specVersion: text("spec_version").notNull(),
  sourceMode: text("source_mode").notNull(), // stored | (v4.1) backfill
  inputChecksum: text("input_checksum").notNull(),
  universeIncluded: integer("universe_included").notNull().default(0),
  universeExcluded: integer("universe_excluded").notNull().default(0),
  anchorCoverage: integer("anchor_coverage").notNull().default(0),
  anchorCoveragePpm: integer("anchor_coverage_ppm"), // null when the universe is empty
  payloadJson: text("payload_json"),
});

export const atlasMetric = sqliteTable(
  "atlas_metric",
  {
    asOf: text("as_of").notNull(),
    metric: text("metric").notNull(), // A1 | A7 | A8 | A9 | A10 | A12 | …
    groupKind: text("group_kind").notNull(), // market | sector | industry | index
    groupName: text("group_name").notNull().default("*"), // '*' = market-wide
    valuePpm: integer("value_ppm"), // null when the metric is a bare count
    numerator: integer("numerator"),
    denominator: integer("denominator"), // null ⇒ the figure is null, never 0
    coveragePpm: integer("coverage_ppm"),
    insufficientHistory: integer("insufficient_history").notNull().default(0),
  },
  (t) => [
    uniqueIndex("atlas_metric_uq").on(t.asOf, t.metric, t.groupKind, t.groupName),
    index("atlas_metric_asof_idx").on(t.asOf),
  ],
);

export const atlasStaleness = sqliteTable(
  "atlas_staleness",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    asOf: text("as_of").notNull(),
    symbol: text("symbol").notNull(),
    // no_bar_on_anchor | insufficient_history | non_equity |
    // truncated_to_anchor | corporate_action_unreconciled
    reason: text("reason").notNull(),
    lastSeenDate: text("last_seen_date"),
    sessionsBehind: integer("sessions_behind"),
  },
  (t) => [
    uniqueIndex("atlas_staleness_uq").on(t.asOf, t.symbol, t.reason),
    index("atlas_staleness_asof_idx").on(t.asOf),
  ],
);

// ---------------------------------------------------------------------------
// charge_config — editable rate table keyed by broker + segment + exchange.
// The charges engine reads ONLY from this table; nothing is hard-coded.
// Rates are stored as fractions of turnover (e.g. 0.1% => 0.001).
// ---------------------------------------------------------------------------
export const chargeConfig = sqliteTable(
  "charge_config",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    broker: text("broker").notNull(),
    /**
     * Which PRICING PLAN this row describes.
     *
     * "default" is the free/standard plan every account starts on, and is what
     * most traders are on. Brokers that sell a paid tier (Kotak Neo's Pro plan
     * at ₹249/month) get a second set of rows, so the comparison can show both
     * side by side and answer the question a trader actually has: would paying
     * for the upgrade have earned its fee back on MY book?
     */
    plan: text("plan").notNull().default("default"),
    /** Human label for the plan, e.g. "Trade Free Pro". */
    planLabel: text("plan_label"),
    /**
     * Monthly subscription for this plan, in rupees. Zero for a free plan.
     * A paid plan compared on brokerage alone would always look cheaper than
     * it is — the fee is the whole reason it is a choice.
     */
    subscriptionMonthly: real("subscription_monthly").notNull().default(0),
    segment: text("segment").notNull(),
    exchange: text("exchange").notNull(),

    // Brokerage (per executed order):
    //   if brokerageFlat is set -> fee = brokerageFlat
    //   else fee = clamp(brokeragePct * turnoverPerOrder, brokerageFloor, brokerageCap)
    //   (brokerageCap null => no cap)
    brokerageFlat: real("brokerage_flat"),
    brokeragePct: real("brokerage_pct").notNull().default(0),
    brokerageCap: real("brokerage_cap"),
    brokerageFloor: real("brokerage_floor").notNull().default(0),

    // STT / CTT
    sttPct: real("stt_pct").notNull().default(0),
    sttSide: text("stt_side").notNull().default("none"), // both | buy | sell | none

    // Exchange transaction charges (both sides, on turnover / premium)
    exchangeTxnPct: real("exchange_txn_pct").notNull().default(0),

    // SEBI turnover fee (both sides)
    sebiPct: real("sebi_pct").notNull().default(0),

    // Stamp duty (BUY side only)
    stampPct: real("stamp_pct").notNull().default(0),

    // IPFT (both sides; NSE only typically)
    ipftPct: real("ipft_pct").notNull().default(0),

    // GST (on brokerage + exchange + sebi + ipft + dp + pledge)
    gstPct: real("gst_pct").notNull().default(0.18),

    // DP charges (delivery SELL, per scrip)
    dpCharge: real("dp_charge").notNull().default(0),
    /** Percentage DP fee; dpCharge becomes the floor when this is > 0. */
    dpPct: real("dp_pct").notNull().default(0),
    dpGstApplicable: integer("dp_gst_applicable", { mode: "boolean" })
      .notNull()
      .default(false),
    dpMinValue: real("dp_min_value").notNull().default(0), // skip DP if debit value < this

    // MTF interest (annual). For tiered brokers, mtfTiers holds the slabs.
    mtfInterestAnnual: real("mtf_interest_annual").notNull().default(0),
    /** The broker publishes no MTF rate; see ChargeRates.mtfRateUnknown. */
    mtfRateUnknown: integer("mtf_rate_unknown", { mode: "boolean" }).notNull().default(false),
    mtfTiers: text("mtf_tiers", { mode: "json" }).$type<
      { upTo: number | null; rate: number }[]
    >(),

    // Pledge / unpledge per ISIN
    pledgeCharge: real("pledge_charge").notNull().default(0),
    unpledgeCharge: real("unpledge_charge").notNull().default(0),

    /**
     * True once the user has edited this row by hand.
     *
     * The seed refreshes rate rows on every launch so a published correction
     * (a revised MTF rate, a new plan) reaches installed copies — but it skips
     * rows carrying this flag, because a user's own figure outranks ours.
     */
    userEdited: integer("user_edited", { mode: "boolean" }).notNull().default(false),

    /**
     * The date this rate row STARTS applying, inclusive (YYYY-MM-DD).
     *
     * Statutory rates change, and a book that spans a change must be priced at
     * the rate that applied on each trade's own date — not at today's. Rows
     * that predate migration 0050 carry '1970-01-01', so every key still covers
     * all of history and nothing re-prices until a second epoch is added.
     */
    effectiveFrom: text("effective_from").notNull().default("1970-01-01"),
    /**
     * The date this row STOPS applying, EXCLUSIVE. Null means open-ended.
     *
     * Exclusive so adjacent epochs abut without overlapping and a boundary date
     * belongs to exactly one epoch.
     */
    effectiveTo: text("effective_to"),

    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [
    // Plan is part of the key: a paid tier shares broker+segment+exchange with
    // the free one and must still be storable alongside it. effectiveFrom joins
    // it so one key can hold several dated epochs.
    uniqueIndex("charge_config_uq").on(t.broker, t.plan, t.segment, t.exchange, t.effectiveFrom),
    index("charge_config_window_idx").on(t.broker, t.plan, t.segment, t.exchange, t.effectiveFrom, t.effectiveTo),
  ],
);

// ---------------------------------------------------------------------------
// risk_config — per-bucket and per-segment risk rules (and global).
// scope: global | bucket | segment ; key: '' | equity|active | <segment>
// ---------------------------------------------------------------------------
export const riskConfig = sqliteTable(
  "risk_config",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scope: text("scope").notNull(), // global | bucket | segment
    key: text("key").notNull().default(""), // bucket name or segment name
    perTradeMaxLoss: real("per_trade_max_loss"),
    maxOpen: integer("max_open"),
    maxTradesDay: integer("max_trades_day"),
    dailyLossStop: real("daily_loss_stop"),
    concentrationPct: real("concentration_pct"),
    monthlyTargetBase: real("monthly_target_base"),
    monthlyTargetStretch: real("monthly_target_stretch"),
    // ── v4.0 Live Desk (migration 0064) ────────────────────────────────────
    // Risk was only ever ₹ `perTradeMaxLoss`; every position-sizing method
    // needs a FRACTION of capital instead (`riskPpm × capitalP`). ppm integers,
    // never floats: 2% is 20_000, and a percentage stored as REAL reintroduces
    // the drift invariant 1 exists to prevent. All nullable except the deploy
    // cap, so the "risk not set" CTA can fire exactly once and Vyuha never
    // asserts a number the user did not choose (invariant 6).
    riskPctPpm: integer("risk_pct_ppm"),
    stopMethod: text("stop_method"), // manual | structure | atr | percent
    stopAtrLen: integer("stop_atr_len"),
    stopAtrMultPermille: integer("stop_atr_mult_permille"), // 2000 = 2.0 × ATR
    stopDefaultPctPpm: integer("stop_default_pct_ppm"), // shipped UNSET
    // The one column with a default: a deploy cap that is off by default would
    // let a single Kelly-full row consume the account. 250000 ppm = 25%.
    deployCapPpm: integer("deploy_cap_ppm").notNull().default(250_000),
    // User-set only. The 6% portfolio-heat figure is trading lore, not
    // regulation, so Vyuha ships no ceiling of its own.
    heatCeilingPpm: integer("heat_ceiling_ppm"),
    // v4.4.0 (migration 0073) — which rule reads this row's `perTradeMaxLoss`.
    // NULL = written by v1–v4.3, whose seed stamped the literal ₹9,500 on every
    // bucket and segment row: on a bucket/segment row with NULL here, exactly
    // 9500 reads as UNSET and the row INHERITS the broader cap
    // (`resolvePerTradeCap`, lib/risk/limits.ts — the only reader of that rule).
    // 1 = the value is the user's (the risk editor stamps it on every save, the
    // 0073 rows and fresh seeds carry it): 9500 then means ₹9,500. It travels
    // with its row, so a pre-0073 backup or baseline keeps the legacy reading.
    capScheme: integer("cap_scheme"),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("risk_config_scope_key_uq").on(t.scope, t.key)],
);

// ---------------------------------------------------------------------------
// import_batches
// ---------------------------------------------------------------------------
export const importBatches = sqliteTable("import_batches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().default(1),
  broker: text("broker").notNull(),
  fileName: text("file_name").notNull(),
  rowCount: integer("row_count").notNull().default(0),
  addedCount: integer("added_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  importedAt: text("imported_at").notNull().default(now),
  status: text("status").notNull().default("completed"), // completed | failed | partial
  notes: text("notes"),
});

// ---------------------------------------------------------------------------
// classification_overrides — manual re-tagging, re-applied on re-import.
// Keyed by broker + dedup_hash so it survives delete/re-import cycles.
// ---------------------------------------------------------------------------
export const classificationOverrides = sqliteTable(
  "classification_overrides",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    broker: text("broker").notNull(),
    dedupHash: text("dedup_hash").notNull(),
    segment: text("segment"),
    bucket: text("bucket"),
    exchange: text("exchange"),
    isMtf: integer("is_mtf", { mode: "boolean" }),
    setupTag: text("setup_tag"),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("class_override_uq").on(t.broker, t.dedupHash),
  ],
);

// ---------------------------------------------------------------------------
// mtm_prices — manual / EOD price entry for open-position MTM (bulk paste).
// ---------------------------------------------------------------------------
export const mtmPrices = sqliteTable(
  "mtm_prices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    broker: text("broker"),
    symbol: text("symbol").notNull(),
    tradingsymbol: text("tradingsymbol"),
    price: real("price").notNull(),
    asOfDate: text("as_of_date").notNull(),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [index("mtm_symbol_idx").on(t.symbol)],
);

// ---------------------------------------------------------------------------
// settings — single row (id = 1)
// ---------------------------------------------------------------------------
export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  goLiveDate: text("go_live_date").notNull(),
  equityCapital: real("equity_capital").notNull(),
  activeCapital: real("active_capital").notNull(),
  theme: text("theme").notNull().default("dark"),
  // RETIRED FEATURE, LIVE COLUMN. The C8 accent skins (terminal | tape | ice)
  // were dropped in v3: the Dark Luxe palette gives gold and violet fixed
  // meanings (money / analytics) and a swappable amber primary collided with
  // the gold role. The column stays because dropping it buys nothing and costs
  // a migration that would have to rewrite every existing settings row; stored
  // values are narrowed by lib/domain/skin.ts asSkin() (v4 brought skins back
  // as measured triples; "terminal" → Luxe, retired "ice"/"royal" → Sapphire),
  // so no stored string ever errors or loses data.
  accentSkin: text("accent_skin").notNull().default("terminal"),
  // compact | comfortable — one root font-size (16px vs 17px); everything is
  // rem-sized so the whole interface scales together (app/globals.css).
  density: text("density").notNull().default("compact"),
  // ── Appearance (v2.99.97, migration 0048) — see lib/domain/appearance.ts ──
  // 0–100: how far the skin's hue is mixed into the chrome (canvas, sidebar,
  // card, border, rule). 50 = the shipped look; 0 = near-neutral; 100 = vivid.
  tintIntensity: integer("tint_intensity").notNull().default(50),
  // flat | soft | luxe | glow — panel gradient/glow treatment (html class).
  panelStyle: text("panel_style").notNull().default("luxe"),
  // JSON {dark:{accent,analytics,money,surface,card,border,background}, light:{…}}
  // of #rrggbb, only read when accent_skin = "custom"; parseCustomTheme() narrows.
  customTheme: text("custom_theme"),
  // Wallpaper: the stored file name under the app-data wallpaper dir (set by
  // the upload route, never by the settings form) and 0–100 image visibility.
  wallpaperStoredName: text("wallpaper_stored_name"),
  wallpaperOpacity: integer("wallpaper_opacity").notNull().default(35),
  // both | equity | fno — which book the user trades. Hides the other book's
  // screens and sets bucket defaults; never gates a route or a total.
  // See lib/domain/workspace.ts.
  workspace: text("workspace").notNull().default("both"),
  baseCurrency: text("base_currency").notNull().default("INR"),
  fyStartMonth: integer("fy_start_month").notNull().default(4), // April
  colorblindSafe: integer("colorblind_safe", { mode: "boolean" })
    .notNull()
    .default(false),
  defaultBuyOrders: integer("default_buy_orders").notNull().default(1),
  defaultSellOrders: integer("default_sell_orders").notNull().default(1),
  // Cumulative realised P&L already compounded into the bucket capitals (so the
  // "add realised P&L to capital" action never double-counts).
  pnlRolledIn: real("pnl_rolled_in").notNull().default(0),
  licenseKey: text("license_key"), // verified offline against the vendor public key (lib/license.ts)
  // T3.8 — opt-in EOD bhavcopy auto-MTM (off by default: the user decides when
  // the app is allowed to fetch from NSE and overwrite matched MTM prices).
  autoMtmEnabled: integer("auto_mtm_enabled", { mode: "boolean" }).notNull().default(false),
  lastAutoMtmDate: text("last_auto_mtm_date"), // bhavcopy date last applied (once-per-day guard)
  // OpenAlgo integration (v2.99.99) — OFF until the user reads the disclosure
  // and accepts it. Two columns because "never asked" and "asked, then turned
  // off" are different: the ack stores WHICH disclosure version was accepted
  // (lib/domain/openalgo-disclosure.ts), so a materially changed risk
  // statement re-prompts instead of inheriting an old consent. Both are
  // machine state, not journal data — see SETTINGS_MACHINE_COLUMNS.
  openalgoEnabled: integer("openalgo_enabled", { mode: "boolean" }).notNull().default(false),
  openalgoAckVersion: text("openalgo_ack_version"),
  // Telegram EOD digest (v3.6, migration 0053) — OFF until the user reads the
  // disclosure (lib/domain/telegram-disclosure.ts) and accepts it. Same
  // two-column consent shape as OpenAlgo above (the ack stores WHICH disclosure
  // version — an integer here); send time is IST "HH:MM"; last_sent_date is the
  // once-per-day guard. The bot token is a vault ciphertext envelope
  // (lib/vault.ts) and the chat id plain text — both REDACTED from backups and
  // baselines with the rest of the machine state (SETTINGS_MACHINE_COLUMNS;
  // the migration header records why broker_connections was the wrong home).
  telegramEnabled: integer("telegram_enabled", { mode: "boolean" }).notNull().default(false),
  telegramAckVersion: integer("telegram_ack_version"),
  // '15:45' since v4.6.0 (migration 0075): the F&O close (15:40) plus its mark
  // margin — equal to `DEFAULT_SEND_TIME` in lib/telegram/digest-gate.ts, pinned by
  // tests/migration-0075-telegram-send-time.test.ts. The DDL default is still
  // 0053's '15:35'; drizzle writes THIS value on every insert (the migration header).
  // '15:50' since v4.9.0 (migration 0082): F&O trades to 15:45 from 2026-12-07
  // (SEBI's CAS review), plus the margin — tests/migration-0082-*.test.ts.
  telegramSendTime: text("telegram_send_time").notNull().default("15:50"),
  lastTelegramSentDate: text("last_telegram_sent_date"),
  telegramTokenEnc: text("telegram_token_enc"),
  telegramChatId: text("telegram_chat_id"),
  // Telegram stop/target alerts (v4.7.0 C5, migration 0080) — Pro, OFF by
  // default, behind the same Telegram consent (disclosure v2). The optional
  // window is IST "HH:MM", both NULL = the market's own hours only; it NARROWS
  // the calendar's window and can never widen it. The summary date is the
  // once-per-IST-day claim for the "N more" line after the 20-a-day cap (Q18-i).
  // All four are MACHINE STATE (SETTINGS_MACHINE_COLUMNS): a switch that only
  // means anything beside a consent a restore does not carry, its window, and
  // job bookkeeping.
  telegramAlertsEnabled: integer("telegram_alerts_enabled", { mode: "boolean" }).notNull().default(false),
  telegramAlertFrom: text("telegram_alert_from"),
  telegramAlertTo: text("telegram_alert_to"),
  lastTelegramAlertSummaryDate: text("last_telegram_alert_summary_date"),
  // Auto-pull on launch (v3.6, WS3) — opt-in sweep of UNATTENDED broker
  // connections, once per day, never forcing past a collision. Machine state
  // for the same restore reasons as auto_mtm's pair.
  autoPullEnabled: integer("auto_pull_enabled", { mode: "boolean" }).notNull().default(false),
  lastAutoPullDate: text("last_auto_pull_date"),
  // Monetization v2 — offline full-Pro trial (TRIAL_DAYS). Since v4.9.0 W1
  // (UX-03) stamped ONCE at the first import or manual entry
  // (startTrialIfUnset, lib/queries/license.ts), never on a read; NULL = a
  // pending trial. Migration 0024 backfilled existing installs. See lib/license.ts.
  trialStartedAt: text("trial_started_at"),
  // Latest date this install has ever observed. Entitlement checks reason about
  // max(system clock, this) so winding the clock back cannot renew a trial or
  // revive an expired key. Ratchet, not a lock — see lib/license.ts#effectiveToday.
  clockHighWaterMark: text("clock_high_water_mark"),
  /**
   * The issue date of the newest signed revocation list this install has
   * accepted. A ratchet, like clock_high_water_mark above and for the same
   * reason: without it, replaying an older list would undo a revocation.
   * Redacted from backups with the other machine-state columns.
   */
  revocationListIssuedAt: text("revocation_list_issued_at"),
  // First-run onboarding (v3.7, migration 0057). NULL = the wizard has never
  // been finished OR skipped; "Skip for now" sets it, so a skipped wizard does
  // not return every launch. MACHINE STATE like trialStartedAt above: absent
  // from BASELINE_SETTINGS_FIELDS and present in SETTINGS_MACHINE_COLUMNS, so
  // a restored backup neither re-shows the wizard to someone who finished it
  // here nor hides it because the backup's author finished it there. The
  // migration backfilled it wherever trades already exist.
  onboardingCompletedAt: text("onboarding_completed_at"),
  // v4.9.0 W1 (UX-04, migration 0083): when the dashboard's First read card was
  // acknowledged ("Got it"). NULL = not yet — shown once, upgraders included.
  // MACHINE STATE like onboardingCompletedAt: SETTINGS_MACHINE_COLUMNS, never
  // in the baseline. The card stores no figure; this is the only thing kept.
  firstReadSeenAt: text("first_read_seen_at"),
  // Bhavcopy history backfill (v4.0, migration 0066) — the explicit
  // acknowledgement (an ISO timestamp: WHEN the person on THIS machine agreed
  // to up to 252 archive downloads) and the persisted run state (a versioned
  // JSON envelope, {v:1,…}, discarded rather than half-read when the shape is
  // alien). MACHINE STATE, both of them, and both in SETTINGS_MACHINE_COLUMNS:
  // a consent is a statement a person made on a machine, and a restored
  // "progress" describes downloads that happened somewhere else.
  bhavcopyBackfillAck: text("bhavcopy_backfill_ack"),
  bhavcopyBackfillProgress: text("bhavcopy_backfill_progress"),
  // Atlas regime thresholds (v4.6.0 W5, migration 0076, owner ruling AQ13) —
  // the four printed numbers the regime label is read against, as a versioned
  // JSON envelope {v:1, expansionAboveSma50Ppm, expansionNetHighLow,
  // contractionAboveSma50Ppm, contractionNetHighLow}, or NULL for the shipped
  // defaults (lib/atlas/regime.ts DEFAULT_REGIME_THRESHOLDS). A CHOICE about the
  // journal's analytics, not machine state: it TRAVELS in a backup (not in
  // SETTINGS_MACHINE_COLUMNS — two machines, one journal, one regime label) and
  // "back to my defaults" returns it to NULL (BASELINE_SETTINGS_FIELDS). The
  // label itself is never stored under a threshold: it is re-derived at read
  // time from the payload's inputs (lib/queries/atlas.ts, design review A3).
  atlasRegimeThresholds: text("atlas_regime_thresholds"),
  // Live Desk feed (v4.1, migration 0067) — which quote provider runs, how
  // fast the desk refreshes on screen, and the once-a-day guard for the
  // persisted mark. Default 'eod' keeps an upgraded install exactly where v4.0
  // left it: no new host until the user picks one. Selecting "openalgo" here
  // is NOT consent — lib/quotes/registry.ts re-applies openAlgoGate() (the two
  // machine-state consent columns above) on every selection and falls back to
  // 'eod', which is why these three may travel in a backup while the consent
  // may not. Refresh seconds is an ON-SCREEN interval (1–5, owner answer Q25);
  // ticks are never persisted, and last_live_mark_date is the "exactly one
  // persisted mark per position per day" stamp.
  liveFeedProvider: text("live_feed_provider").notNull().default("eod"),
  liveFeedRefreshSeconds: integer("live_feed_refresh_seconds").notNull().default(3),
  lastLiveMarkDate: text("last_live_mark_date"),
  // Broker live-feed consent (v4.2, migration 0069). ONE column for EVERY
  // broker feed: a JSON object mapping provider id → the disclosure version
  // that person accepted, `{"upstox":"1"}`. Angel One's key is already typed in
  // LIVE_FEED_DISCLOSURE_VERSIONS, so the release that ships its adapter needs
  // no second migration. Read only through `isFeedAckCurrent()`
  // (lib/domain/live-feed-disclosure.ts), which compares with `===` — an older
  // version, an absent key or an unreadable value is NO consent, and the feed
  // falls back to 'eod'. MACHINE STATE, like the OpenAlgo consent pair above: a
  // consent is a statement a person made on a machine, so it belongs in
  // SETTINGS_MACHINE_COLUMNS (lib/backup-format.ts) and outside the settings
  // baseline — a restored backup must never inherit somebody's acceptance.
  liveFeedAckJson: text("live_feed_ack_json"),
  // Option strategy shelf (v4.3, migration 0071) — the ids this person keeps
  // out of the full catalogue, as a versioned envelope
  // `{"v":1,"selected":[…]}`, read only through `parseShelf()`
  // (lib/domain/strategy-shelf.ts), which discards an alien version rather than
  // half-reading it. NOT machine state, and deliberately the opposite call to
  // liveFeedAckJson above: a consent is a statement a person made on a machine,
  // whereas a shelf is a PREFERENCE — the same kind of thing as theme or
  // density. So it TRAVELS in a backup (absent from SETTINGS_MACHINE_COLUMNS)
  // and it sits in BASELINE_SETTINGS_FIELDS, so "back to my defaults" returns
  // the shelf the user saved. Null = the DEFAULT_SHELF eight; storing a copy of
  // them would freeze this release's list into every upgraded database.
  strategyShelfJson: text("strategy_shelf_json"),
  // The risk-free rate (v4.4.0, migration 0073) — ONE dated setting read by
  // Sharpe, Sortino, alpha and the option Greeks through `getRiskFree()`
  // (lib/queries/settings.ts). PPM, never REAL (the risk_config ppm rule):
  // 70000 = 7%. `riskFreeAsOf` NULL = Vyuha's default assumption, not a market
  // quote; a user edit requires the date the rate was true on. A user CHOICE,
  // so it travels in a backup and sits in BASELINE_SETTINGS_FIELDS.
  riskFreeRatePpm: integer("risk_free_rate_ppm").notNull().default(70_000),
  riskFreeAsOf: text("risk_free_as_of"),
  // NSE F&O data (v4.9.0 W2, migrations 0085/0086, review W2-B "Consent") — two
  // opt-in switches, OFF by default, behind ONE disclosure (lib/domain/
  // nse-data-disclosure.ts; the accepted version is an integer like
  // telegramAckVersion, NULL = never accepted), and one once-per-day stamp per
  // job. ALL FIVE are MACHINE STATE (SETTINGS_MACHINE_COLUMNS; never in the
  // baseline): a consent is a statement a person made on a machine, and a
  // restored "last fetched" stamp would suppress today's run here.
  foMarksEnabled: integer("fo_marks_enabled", { mode: "boolean" }).notNull().default(false),
  nseDataAckVersion: integer("nse_data_ack_version"),
  lastFoMarksDate: text("last_fo_marks_date"),
  foBanEnabled: integer("fo_ban_enabled", { mode: "boolean" }).notNull().default(false),
  lastFoBanDate: text("last_fo_ban_date"),
  selectedAccountId: integer("selected_account_id").notNull().default(0), // 0 = all accounts
  updatedAt: text("updated_at").notNull().default(now),
});

// ---------------------------------------------------------------------------
// ipos — IPO applications (primary market). P&L derived from applied/listing/exit.
// ---------------------------------------------------------------------------
export const ipos = sqliteTable("ipos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().default(1),
  name: text("name").notNull(),
  broker: text("broker"),
  exchange: text("exchange").notNull().default("NSE"),
  board: text("board").notNull().default("mainboard"), // mainboard | sme (NSE Emerge / BSE SME)
  category: text("category"), // retail | shni | bhni | employee | shareholder
  discountPerShare: real("discount_per_share").notNull().default(0), // employee/shareholder/retail discount
  appliedPrice: real("applied_price").notNull().default(0), // per share (cut-off / issue price)
  lotSize: integer("lot_size").notNull().default(1),
  lotsApplied: integer("lots_applied").notNull().default(1),
  allotted: integer("allotted", { mode: "boolean" }).notNull().default(false),
  allottedQty: real("allotted_qty").notNull().default(0), // shares allotted
  listingPrice: real("listing_price"),
  exitPrice: real("exit_price"),
  appliedDate: text("applied_date"),
  allotmentDate: text("allotment_date"), // acquisition date — starts the tax holding period
  listingDate: text("listing_date"),
  exitDate: text("exit_date"),
  notes: text("notes"),
  /**
   * The holding this allotment became, when the two have been linked.
   *
   * IPO shares are credited without ever appearing as a buy, so the resulting
   * position arrives with no cost basis and no mark. The IPO record holds both
   * facts, and once linked it is the SOURCE OF TRUTH for them — saving the IPO
   * writes the basis and the mark onto the trade. Null means an ordinary
   * application with no holding attached yet.
   */
  tradeId: integer("trade_id"),
  createdAt: text("created_at").notNull().default(now),
  updatedAt: text("updated_at").notNull().default(now),
});

// ---------------------------------------------------------------------------
// restricted_securities — SEBI/exchange surveillance list (IND-8). Offline-first:
// the user pastes/imports the daily list (NSE F&O ban, ASM/GSM, circuit bands).
// The engine flags held/open positions against it.
// ---------------------------------------------------------------------------
export const restrictedSecurities = sqliteTable(
  "restricted_securities",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    symbol: text("symbol").notNull(), // underlying / scrip (upper-cased)
    category: text("category").notNull(), // fno_ban | asm | gsm | esm | circuit | other
    stage: text("stage"), // e.g. "ASM Stage II", "GSM Stage 4", "Long-term"
    note: text("note"),
    asOfDate: text("as_of_date").notNull(), // ISO date of the published list
    source: text("source"), // NSE | BSE | manual
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [
    index("restricted_symbol_idx").on(t.symbol),
    index("restricted_category_idx").on(t.category),
  ],
);

// ---------------------------------------------------------------------------
// ledger_entries — cash & fund-flow ledger (P0.2). Money stored as INTEGER PAISE
// (P0.1). Available capital is derived: opening (settings) + Σ signed amounts.
// ---------------------------------------------------------------------------
export const ledgerEntries = sqliteTable(
  "ledger_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull().default(1),
    date: text("date").notNull(), // ISO date
    bucket: text("bucket").notNull().default(""), // equity | active | ""
    type: text("type").notNull(), // deposit | withdrawal | charge | realised_pnl | mtf_interest | interest | dividend | dividend_tds | adjustment
    amountPaise: integer("amount_paise").notNull().default(0), // signed
    refTradeId: integer("ref_trade_id"),
    symbol: text("symbol"), // canonical ticker — set on dividend/dividend_tds entries for per-company TDS aggregation
    note: text("note"),
    source: text("source").notNull().default("manual"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("ledger_bucket_idx").on(t.bucket), index("ledger_date_idx").on(t.date)],
);

// ---------------------------------------------------------------------------
// audit_log — append-only change history (P0.3). Every trade/config/capital/ledger
// mutation records who/what/when with a before/after snapshot. Never updated/deleted.
// ---------------------------------------------------------------------------
export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ts: text("ts").notNull().default(now), // ISO datetime
    entity: text("entity").notNull(), // trade | charge_config | risk_config | settings | capital | ledger | restriction
    entityId: integer("entity_id"),
    action: text("action").notNull(), // create | update | delete | close | override
    summary: text("summary"),
    beforeJson: text("before_json", { mode: "json" }).$type<Record<string, unknown> | null>(),
    afterJson: text("after_json", { mode: "json" }).$type<Record<string, unknown> | null>(),
    source: text("source").notNull().default("ui"),
  },
  (t) => [index("audit_ts_idx").on(t.ts), index("audit_entity_idx").on(t.entity)],
);

// ---------------------------------------------------------------------------
// symbol_aliases — map a broker scrip name (e.g. "ADANI TOTAL GAS LIMITED") to the
// canonical NSE/BSE ticker ("ATGL"). Lets bhavcopy auto-MTM and the surveillance
// ban/ASM lists (which use tickers) match positions stored under full broker names.
// ---------------------------------------------------------------------------
export const symbolAliases = sqliteTable(
  "symbol_aliases",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    alias: text("alias").notNull(), // broker/full name (upper-cased)
    ticker: text("ticker").notNull(), // canonical exchange symbol (upper-cased)
    isin: text("isin"),
    note: text("note"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("symbol_alias_uq").on(t.alias)],
);

// ---------------------------------------------------------------------------
// benchmark_prices — index series (e.g. NIFTY 50) for alpha/beta vs the market
// (P1.1). Offline-first: the user pastes the daily closes. Unique per symbol+date.
// `close` is an index level (points), not money, so it stays REAL.
// ---------------------------------------------------------------------------
export const benchmarkPrices = sqliteTable(
  "benchmark_prices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    symbol: text("symbol").notNull().default("NIFTY"), // upper-cased index name
    date: text("date").notNull(), // ISO date
    close: real("close").notNull(),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("benchmark_symbol_date_uq").on(t.symbol, t.date),
    index("benchmark_symbol_idx").on(t.symbol),
  ],
);

// ---------------------------------------------------------------------------
// instruments — security master (P1.3): symbol ↔ ISIN ↔ sector ↔ lot_size ↔ expiry.
// Offline-first: the user pastes/imports it. Powers sector concentration, lot
// sizing and (later) Greeks/VaR. Unique per symbol (canonical upper-cased ticker).
// ---------------------------------------------------------------------------
export const instruments = sqliteTable(
  "instruments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    symbol: text("symbol").notNull(), // canonical ticker (upper-cased)
    name: text("name"), // full company / contract name
    isin: text("isin"),
    sector: text("sector"), // GICS-ish sector / industry label
    lotSize: integer("lot_size"), // derivatives lot size
    expiry: text("expiry"), // ISO date (derivatives)
    // results_date (0068) — the date this company reports, ISO `YYYY-MM-DD`.
    // USER-ENTERED, and there is no network source for it: no results calendar
    // is bundled and nothing fetches one. It is a DATE FACT about the company,
    // like `expiry` above it — never an instruction, and nothing on the Live
    // Desk is allowed to follow it with one. Nullable because "not recorded"
    // is the honest state; an invented date would be a claim about a company
    // Vyuha cannot make (invariant 6).
    resultsDate: text("results_date"),
    createdAt: text("created_at").notNull().default(now),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("instruments_symbol_uq").on(t.symbol), index("instruments_sector_idx").on(t.sector)],
);

// ---------------------------------------------------------------------------
// instrument_indices — NSE thematic index memberships (symbol × index name).
// Reference data, not account data: populated from the bundled NSE index map
// or from uploaded ind_*_list.csv constituent files, and refreshed by simply
// loading again (upserts on the unique pair). Powers edge-by-theme analytics
// and correlated-bet detection. A symbol legitimately appears many times —
// IRCTC sits in nine indices — which is exactly the signal.
// ---------------------------------------------------------------------------
export const instrumentIndices = sqliteTable(
  "instrument_indices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    symbol: text("symbol").notNull(), // canonical ticker (upper-cased)
    indexName: text("index_name").notNull(), // e.g. "Nifty India Railways PSU"
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("instrument_indices_pair_uq").on(t.symbol, t.indexName),
    index("instrument_indices_symbol_idx").on(t.symbol),
  ],
);

// ---------------------------------------------------------------------------
// price_history — EOD OHLC series (P1.3) built from bhavcopy. One row per
// symbol+date. Feeds auto-MTM, performance/benchmark series and (later) VaR.
// ---------------------------------------------------------------------------
export const priceHistory = sqliteTable(
  "price_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    symbol: text("symbol").notNull(), // upper-cased
    date: text("date").notNull(), // ISO date
    open: real("open"),
    high: real("high"),
    low: real("low"),
    close: real("close").notNull(),
    volume: real("volume"),
    source: text("source").notNull().default("bhavcopy"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("price_history_symbol_date_uq").on(t.symbol, t.date),
    index("price_history_date_idx").on(t.date),
  ],
);

// ---------------------------------------------------------------------------
// corporate_actions — split/bonus/dividend events (IND-13, V1 slice). Applying
// a split/bonus scales open positions' qty + every price level (avg cost, SL,
// TSL, target) so invested value and ₹ stop-distance are preserved; applying a
// dividend posts a ledger entry per currently-open matching position.
// appliedAt is set once, preventing double-application of the same event.
// ---------------------------------------------------------------------------
export const corporateActions = sqliteTable(
  "corporate_actions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    symbol: text("symbol").notNull(), // canonical ticker (upper-cased)
    type: text("type").notNull(), // split | bonus | dividend
    exDate: text("ex_date").notNull(), // ISO date
    fromUnits: real("from_units"), // split/bonus ratio "from" side (e.g. 1 in "1:5")
    toUnits: real("to_units"), // split/bonus ratio "to" side (e.g. 5 in "1:5")
    dividendPerShare: real("dividend_per_share"), // ₹ per share (dividend only)
    note: text("note"),
    appliedAt: text("applied_at"), // ISO datetime; null = not yet applied
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("corporate_actions_symbol_idx").on(t.symbol), index("corporate_actions_ex_date_idx").on(t.exDate)],
);

// ---------------------------------------------------------------------------
// mtf_margins — per-stock MTF own-margin overrides (broker × symbol).
// Reference data: the bundled snapshot in lib/data/mtf-margins.json is the
// baseline; rows here come from user-uploaded broker files and win over the
// bundle. marginPct is the TRADER'S OWN contribution % — the broker funds
// the remainder. Never account-scoped (a margin rate isn't a trade).
// ---------------------------------------------------------------------------
export const mtfMargins = sqliteTable(
  "mtf_margins",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    broker: text("broker").notNull(),
    symbol: text("symbol").notNull(), // canonical ticker (upper-cased)
    marginPct: real("margin_pct").notNull(),
    isin: text("isin"),
    asOf: text("as_of").notNull(), // ISO date the uploaded list was published/captured
    source: text("source").notNull(), // e.g. "upload: zerodha.json"
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("mtf_margins_pair_uq").on(t.broker, t.symbol), index("mtf_margins_broker_idx").on(t.broker)],
);

// ---------------------------------------------------------------------------
// playbooks — named setups with rule checklists (P2.4 behavioral journaling).
// Trades link via trades.playbook_id; per-playbook expectancy rolls up on the
// Discipline page. Archiving hides a playbook from pickers without orphaning
// the trades already tagged with it.
// ---------------------------------------------------------------------------
export const playbooks = sqliteTable("playbooks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  description: text("description"),
  rules: text("rules", { mode: "json" }).$type<string[]>().notNull().default([]),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(now),
  updatedAt: text("updated_at").notNull().default(now),
});

// ---------------------------------------------------------------------------
// margin_config — editable margin-rate approximation table (P1.2 margin slice).
// One row per BROKER × segment: % of notional blocked as margin (SPAN+exposure
// approx for derivatives; leverage haircut for intraday/MTF; 100% for delivery).
// Broker-specific because real leverage varies by broker (Dhan/Groww ~4x = 25%
// own-margin, Zerodha up to 5x = 20%) — a single flat rate across brokers
// understated/overstated funded-amount depending which broker you're on.
// The margin gauge on /risk is still an ESTIMATE — brokers' real SPAN files
// (and per-STOCK VaR margin) differ further.
// ---------------------------------------------------------------------------
export const marginConfig = sqliteTable(
  "margin_config",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    broker: text("broker").notNull(),
    segment: text("segment").notNull(),
    marginPct: real("margin_pct").notNull(), // e.g. 12 = 12% of notional
    note: text("note"),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("margin_config_broker_segment_uq").on(t.broker, t.segment)],
);

// ---------------------------------------------------------------------------
// trade_attachments — chart screenshots / images attached to a trade (P2.4).
// Bytes live on disk under <data-dir>/attachments/ (NOT in the DB and NOT in
// the JSON backup — the backup screen states this); rows here are the index.
// ---------------------------------------------------------------------------
export const tradeAttachments = sqliteTable(
  "trade_attachments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tradeId: integer("trade_id").notNull(),
    fileName: text("file_name").notNull(), // original upload name (display)
    storedName: text("stored_name").notNull(), // random name on disk
    mime: text("mime").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("trade_attachments_trade_idx").on(t.tradeId)],
);

// ---------------------------------------------------------------------------
// broker_connections — API credentials for broker auto-import (P2.1). Stored
// PLAINTEXT in the local single-user DB (stated in the UI); Kite access tokens
// expire daily and must be re-pasted. One row per broker.
// ---------------------------------------------------------------------------
export const brokerConnections = sqliteTable(
  "broker_connections",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull().default(1),
    broker: text("broker").notNull(), // zerodha | dhan | angelone | …
    apiKey: text("api_key").notNull(),
    accessToken: text("access_token").notNull(),
    /**
     * Broker-specific extra credentials as ONE vault-encrypted JSON blob
     * (Angel One: { clientCode, pin, totpSecret }). A blob rather than
     * columns because each broker's shape differs and every field in it is a
     * secret anyway — one venc: envelope covers them all. Redacted from
     * backups with the other credential columns.
     */
    authJson: text("auth_json"),
    lastPullAt: text("last_pull_at"), // ISO datetime of the last successful pull
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("broker_connections_account_broker_uq").on(t.accountId, t.broker)],
);

// ---------------------------------------------------------------------------
// angelone_instrument_tokens — symbol -> Angel One's own exchange token (0070).
//
// A CACHE OF A FACT ABOUT THE MARKET, not about a book. Angel One's quote
// endpoint is keyed by `symboltoken`, learned one symbol at a time from
// searchScrip at one request a second (there is no scrip-master download in
// this release), so the answers are kept here and survive a restart.
//
// NO account_id, deliberately and permanently: SBIN's NSE token is the same
// number in every account, so invariants 8/9 have nothing to own — the same
// reasoning as the bhavcopy (0066) and Atlas (0065) caches. `tradingsymbol`
// records WHICH series was chosen ("SBIN-EQ"), because searchScrip returns
// sixteen rows for SBIN and a wrong pick prices a different instrument under a
// right-looking name. `token` is TEXT: it is an identifier, never a quantity.
// ---------------------------------------------------------------------------
export const angeloneInstrumentTokens = sqliteTable(
  "angelone_instrument_tokens",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    exchange: text("exchange").notNull(), // NSE | BSE — the token space is per exchange
    symbol: text("symbol").notNull(), // canonical ticker, no series suffix
    tradingsymbol: text("tradingsymbol").notNull(), // Angel One's own decorated name
    token: text("token").notNull(),
    resolvedAt: text("resolved_at").notNull().default(now),
  },
  (t) => [uniqueIndex("angelone_instrument_tokens_exchange_symbol_uq").on(t.exchange, t.symbol)],
);

// ---------------------------------------------------------------------------
// accounts — first-class local portfolios. Existing journals migrate to id=1.
// ---------------------------------------------------------------------------
export const accounts = sqliteTable("accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  broker: text("broker"),
  accountRef: text("account_ref"),
  taxIdentity: text("tax_identity"),
  /**
   * Which of the broker's PRICING PLANS this account is on (the `plan` key in
   * charge_config, e.g. "plus"), and from when. v4.5.0 migration 0074.
   *
   * NULL = the user has not stated one, so pricing falls to "default" — the
   * free tier every account has unless it opts in. The DATE lives here and not
   * on the rate row because a paid tier is an opt-in, not a dated repricing of
   * the market: `broker_plan_from` blank means "always" (owner ruling U1).
   * Resolved by the pure `resolvePlan` in lib/engine/rates.ts, which also
   * refuses the plan when this account's broker is not the trade's broker.
   */
  brokerPlan: text("broker_plan"),
  brokerPlanFrom: text("broker_plan_from"),
  equityCapital: real("equity_capital"),
  activeCapital: real("active_capital"),
  /** Realised P&L already compounded into THIS account's capital. Lives here,
   *  not on settings: a global marker made compounding in one account mark
   *  every other account's P&L as rolled in (migration 0044). */
  pnlRolledIn: real("pnl_rolled_in").notNull().default(0),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(now),
  updatedAt: text("updated_at").notNull().default(now),
}, (t) => [uniqueIndex("accounts_name_uq").on(t.name)]);

// ---------------------------------------------------------------------------
// trading_sessions — deterministic pre-market plan -> post-market review.
// ---------------------------------------------------------------------------
export const tradingSessions = sqliteTable("trading_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().default(1),
  sessionDate: text("session_date").notNull(),
  market: text("market").notNull().default("NSE"),
  plannedSymbols: text("planned_symbols", { mode: "json" }).$type<string[]>().notNull().default([]),
  plannedPlaybookIds: text("planned_playbook_ids", { mode: "json" }).$type<number[]>().notNull().default([]),
  maxTrades: integer("max_trades"),
  maxLoss: moneyPaise("max_loss_paise"),
  cutoffTime: text("cutoff_time"),
  thesis: text("thesis"),
  status: text("status").notNull().default("planned"), // planned | reviewed
  reviewNotes: text("review_notes"),
  createdAt: text("created_at").notNull().default(now),
  updatedAt: text("updated_at").notNull().default(now),
}, (t) => [
  uniqueIndex("trading_sessions_account_date_uq").on(t.accountId, t.sessionDate),
  index("trading_sessions_date_idx").on(t.sessionDate),
]);

// ---------------------------------------------------------------------------
// settings_baseline — "My Default Settings". One row; captured on first run,
// replaced only by an explicit save. Payload shape and the preference/state
// split live in lib/domain/settings-baseline.ts.
// ---------------------------------------------------------------------------
export const settingsBaseline = sqliteTable("settings_baseline", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  capturedAt: text("captured_at").notNull().default(now),
  payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
});

// ---------------------------------------------------------------------------
// panel_dismissals — dismiss-with-memory for advisory panels. A dismissal is
// keyed on a FINGERPRINT of the situation it was shown for (see
// lib/domain/dismissals.ts): hidden while the facts are unchanged, returns the
// moment they move. Pruned of stale rows on read.
// ---------------------------------------------------------------------------
export const panelDismissals = sqliteTable("panel_dismissals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().default(1),
  panel: text("panel").notNull(),
  fingerprint: text("fingerprint").notNull(),
  dismissedAt: text("dismissed_at").notNull().default(now),
}, (t) => [uniqueIndex("panel_dismissals_uq").on(t.accountId, t.panel, t.fingerprint)]);

// ---------------------------------------------------------------------------
// regulatory_rule_packs — dated, attributable rule/config payloads.
// ---------------------------------------------------------------------------
export const regulatoryRulePacks = sqliteTable("regulatory_rule_packs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull(),
  category: text("category").notNull(),
  version: text("version").notNull(),
  effectiveFrom: text("effective_from").notNull(),
  effectiveTo: text("effective_to"),
  title: text("title").notNull(),
  sourceTitle: text("source_title").notNull(),
  sourceUrl: text("source_url").notNull(),
  payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  reviewedAt: text("reviewed_at"),
  createdAt: text("created_at").notNull().default(now),
}, (t) => [
  uniqueIndex("regulatory_rule_pack_code_version_uq").on(t.code, t.version),
  index("regulatory_rule_pack_effective_idx").on(t.effectiveFrom),
]);

// ---------------------------------------------------------------------------
// broker_reference (v3.9 "Trust the numbers") — figures the BROKER states, kept
// beside the figures Vyuha derives and never mixed into them. Migration 0062
// carries the full rationale; the two rules that matter at a call site:
//
//  - `figuresJson` is a JSON object of the canonical `ParsedFile.reported`
//    names (buyValue, sellValue, grossPnl, netPnl, totalCharges, qty, …). It is
//    TEXT, not a money column: these are the broker's numbers verbatim, and the
//    integer-paise convention (invariant 1) applies to money Vyuha owns.
//  - The unique index coalesces `asOf` to '' — SQLite treats NULLs in a unique
//    index as DISTINCT, so two FY totals (asOf NULL) would both be admitted and
//    the reconciliation would read the broker's side twice.
// ---------------------------------------------------------------------------
export const brokerReference = sqliteTable(
  "broker_reference",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull(),
    broker: text("broker").notNull(),
    sourceId: text("source_id").notNull(),
    scope: text("scope").notNull().$type<"fy" | "scrip" | "segment" | "holding" | "charge">(),
    key: text("key").notNull(),
    isin: text("isin"),
    symbol: text("symbol"),
    fy: text("fy"),
    asOf: text("as_of"),
    figuresJson: text("figures_json").notNull().default("{}"),
    note: text("note"),
    importBatchId: integer("import_batch_id"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("broker_reference_uq").on(
      t.accountId, t.broker, t.sourceId, t.scope, t.key, sql`coalesce(${t.asOf}, '')`,
    ),
    index("broker_reference_fy_idx").on(t.accountId, t.fy),
    index("broker_reference_isin_idx").on(t.accountId, t.isin),
  ],
);

// ---------------------------------------------------------------------------
// clinic_experiments — USER DATA (v4.7.0 C2, migration 0079): one pre-registered
// comparison started on an Edge Clinic cell. Only `startedAt` is stored; the
// baseline and the result are computed at read time from ONE ClinicTrade[]
// (lib/analytics/edge-clinic-note.ts). Account-owned: backups, purge snapshot,
// merge, scoped reads. NO foreign key (the migration header says why).
// ---------------------------------------------------------------------------
export const clinicExperiments = sqliteTable(
  "clinic_experiments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull(),
    cellKey: text("cell_key").notNull(),
    cellLabel: text("cell_label").notNull(),
    hypothesis: text("hypothesis").notNull(),
    startedAt: text("started_at").notNull(),
    targetN: integer("target_n").notNull(),
    status: text("status").$type<"open" | "checked" | "abandoned">().notNull().default("open"),
    checkedAt: text("checked_at"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("clinic_experiments_open_uq").on(t.accountId, t.cellKey).where(sql`${t.status} = 'open'`),
    index("clinic_experiments_account_idx").on(t.accountId),
  ],
);

// ---------------------------------------------------------------------------
// clinic_cache — DERIVED (v4.7.0 C2, migration 0079): the last Edge Clinic
// report per scope (`acct:<id>`, 0 = the All view) with the sha256 digest of the
// exact engine input. No account_id; never backed up; a digest mismatch makes a
// row stale, never fresh. `summary_json` (v4.8.0 P2, migration 0081) is the few
// hundred bytes the Arjun's Eye card prints, derived from the SAME report at the
// compute. NULL on a row cached before 0081 — but every such row was written by
// another engine version (v4.7.0's c3.x; v4.8.0 moved ENGINE_VERSION to c4.0), so
// the engine-version check refuses it first and the card reads it as nothing. Only
// a current-engine row whose summary is NULL is derived from its report on read.
// ---------------------------------------------------------------------------
export const clinicCache = sqliteTable("clinic_cache", {
  scopeKey: text("scope_key").primaryKey(),
  digest: text("digest").notNull(),
  engineVersion: text("engine_version").notNull(),
  reportJson: text("report_json").notNull(),
  computedAt: text("computed_at").notNull(),
  summaryJson: text("summary_json"),
});

// ---------------------------------------------------------------------------
// telegram_alerts_sent — MACHINE STATE (v4.7.0 C5, migration 0080): one row per
// Telegram stop/target alert sent, and the row IS the claim — inserted BEFORE
// the send (`ON CONFLICT DO NOTHING`, changes === 1 → this caller dials) and
// deleted again if the send fails, so a failure costs nothing and the next run
// retries. The unit is (trade, symbol, kind, IST day): no same-day re-arm
// (Q18-d); the symbol keeps a restored DIFFERENT trade under a reused id from
// being silenced (review R6). NO account_id, deliberately (design D7/R7):
// `trades.id` is unique across accounts and the one reader reads every
// account (TG3). `level` / `mark` are per-unit PRICES → REAL (invariant 1).
// Never backed up (not in BACKUP_TABLES); pruned past seven days.
// ---------------------------------------------------------------------------
export const telegramAlertsSent = sqliteTable(
  "telegram_alerts_sent",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tradeId: integer("trade_id").notNull(),
    symbol: text("symbol").notNull(),
    kind: text("kind").$type<"sl" | "tsl" | "target">().notNull(),
    istDate: text("ist_date").notNull(),
    level: real("level").notNull(),
    mark: real("mark").notNull(),
    sentAt: text("sent_at").notNull(),
  },
  (t) => [uniqueIndex("telegram_alerts_sent_uq").on(t.tradeId, t.symbol, t.kind, t.istDate)],
);

// ---------------------------------------------------------------------------
// trade_tickets — v4.9.0 W2 (FE-01, migration 0084): a plan written down BEFORE
// the fill. Account-owned (account_id NOT NULL, no default — getWriteAccountId,
// invariant 9). Immutable after the write except the link, the grade, the thesis
// and the cancel stamp. `riskAmount` is MONEY (paise at rest, NULL unless a ₹
// budget was typed — NULL is not 0); every level is REAL (invariant 1). A trade
// is linked by at most one ticket (partial UNIQUE). The verdict is derived at
// read time, never stored. No foreign key (the migration header says why).
// ---------------------------------------------------------------------------
export const tradeTickets = sqliteTable(
  "trade_tickets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: integer("account_id").notNull(),
    createdAt: text("created_at").notNull().default(now),
    symbol: text("symbol").notNull(),
    isin: text("isin"),
    segment: text("segment").notNull(),
    exchange: text("exchange"),
    side: text("side").$type<"long" | "short">().notNull(),
    contractExpiry: text("contract_expiry"),
    strike: real("strike"),
    optionType: text("option_type"),
    plannedEntry: real("planned_entry"),
    plannedSl: real("planned_sl"),
    plannedTarget: real("planned_target"),
    plannedQty: real("planned_qty"),
    decisionPrice: real("decision_price"),
    decisionPriceAt: text("decision_price_at"),
    riskAmount: moneyPaise("risk_amount_paise"),
    validThrough: text("valid_through").notNull(),
    thesis: text("thesis"),
    matchedTradeId: integer("matched_trade_id"),
    matchSource: text("match_source").$type<"auto" | "manual">(),
    autoMatchOff: integer("auto_match_off", { mode: "boolean" }).notNull().default(false),
    matchedAt: text("matched_at"),
    grade: text("grade"),
    gradeNote: text("grade_note"),
    gradedAt: text("graded_at"),
    cancelledAt: text("cancelled_at"),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [
    index("trade_tickets_account_created_idx").on(t.accountId, t.createdAt),
    uniqueIndex("trade_tickets_matched_trade_uq").on(t.matchedTradeId).where(sql`${t.matchedTradeId} IS NOT NULL`),
  ],
);

// ---------------------------------------------------------------------------
// fo_contract_marks — v4.9.0 W2 (FE-02, migration 0085): NSE's F&O bhavcopy,
// one row per contract per trading day. MARKET DATA: no account_id / trade_id.
// `strikePaise` is an INTEGER key (NULL for a future); prices are REAL levels.
// The unique key folds the NULLs of a future (coalesce) — SQLite treats NULLs as
// distinct, so the plain key let one future insert twice (0085's header).
// ---------------------------------------------------------------------------
export const foContractMarks = sqliteTable(
  "fo_contract_marks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tradDt: text("trad_dt").notNull(),
    tckrSymb: text("tckr_symb").notNull(),
    instr: text("instr").$type<"STO" | "IDO" | "STF" | "IDF">().notNull(),
    xpryDt: text("xpry_dt").notNull(),
    actlXpryDt: text("actl_xpry_dt").notNull(),
    strikePaise: integer("strike_paise"),
    optnTp: text("optn_tp").$type<"CE" | "PE">(),
    clsPric: real("cls_pric"),
    sttlmPric: real("sttlm_pric"),
    opnPric: real("opn_pric"),
    prvsClsgPric: real("prvs_clsg_pric"),
    ttlTradgVol: integer("ttl_tradg_vol"),
    newBrdLotQty: integer("new_brd_lot_qty"),
    sourceSha256: text("source_sha256").notNull(),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [
    uniqueIndex("fo_contract_marks_uq").on(
      t.tradDt,
      t.tckrSymb,
      t.instr,
      t.actlXpryDt,
      sql`coalesce(${t.strikePaise}, -1)`,
      sql`coalesce(${t.optnTp}, '')`,
    ),
    index("fo_contract_marks_symbol_expiry_idx").on(t.tckrSymb, t.actlXpryDt),
    index("fo_contract_marks_trad_dt_idx").on(t.tradDt),
  ],
);

// ---------------------------------------------------------------------------
// fo_ban_history / fo_ban_days — v4.9.0 W2 (FE-03, migration 0086). A day with
// a fo_ban_days row was read and validated ('listed' | 'nil' = stated empty); a
// day with NO row is UNKNOWN, never "not banned". MARKET DATA, no account_id.
// ---------------------------------------------------------------------------
export const foBanHistory = sqliteTable(
  "fo_ban_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tradeDate: text("trade_date").notNull(),
    symbol: text("symbol").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    fetchedAt: text("fetched_at").notNull().default(now),
  },
  (t) => [uniqueIndex("fo_ban_history_uq").on(t.tradeDate, t.symbol)],
);

export const foBanDays = sqliteTable("fo_ban_days", {
  tradeDate: text("trade_date").primaryKey(),
  status: text("status").$type<"listed" | "nil">().notNull(),
  sourceSha256: text("source_sha256").notNull(),
  fetchedAt: text("fetched_at").notNull().default(now),
});

// ---------------------------------------------------------------------------
// ca_packets — v4.9.0 W2 (TX-14, migration 0087): one generated CA packet per
// TAX PERSON and FY, HASHES ONLY (no money column, no figure). NO account_id —
// the person (lib/queries/tax-scope.ts) owns it; `accountIdsJson` is the account
// set it covered. Named in prose in tests/account-isolation.test.ts.
// ---------------------------------------------------------------------------
export const caPackets = sqliteTable(
  "ca_packets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    personKey: text("person_key").notNull(),
    personLabel: text("person_label").notNull(),
    accountIdsJson: text("account_ids_json").notNull(),
    fy: text("fy").notNull(),
    generatedAt: text("generated_at").notNull().default(now),
    appVersion: text("app_version"),
    layoutVersion: integer("layout_version"),
    cellsSha256: text("cells_sha256").notNull(),
    sheetHashesJson: text("sheet_hashes_json").notNull(),
    rowHashesJson: text("row_hashes_json").notNull(),
    auditHighWaterId: integer("audit_high_water_id"),
  },
  (t) => [index("ca_packets_person_fy_idx").on(t.personKey, t.fy)],
);

// ---------------------------------------------------------------------------
// atlas_breadth_history — DERIVED (v4.9.0 W2, FE-04, migration 0088): breadth
// inputs per session, bound to the bars by `inputChecksum`; ppm integers, NULL =
// not computable. The regime label is re-derived at read time, never stored.
// No account_id; never backed up (rebuilt from price_history).
// ---------------------------------------------------------------------------
export const atlasBreadthHistory = sqliteTable("atlas_breadth_history", {
  asOf: text("as_of").primaryKey(),
  aboveSma50Ppm: integer("above_sma50_ppm"),
  netHighLow: integer("net_high_low"),
  coveragePpm: integer("coverage_ppm"),
  specVersion: text("spec_version").notNull(),
  inputChecksum: text("input_checksum").notNull(),
  generatedAt: text("generated_at").notNull().default(now),
});

// Type exports
export type Trade = typeof trades.$inferSelect;
export type ClinicExperimentRow = typeof clinicExperiments.$inferSelect;
export type ClinicCacheRow = typeof clinicCache.$inferSelect;
export type TradeTicketRow = typeof tradeTickets.$inferSelect;
export type NewTradeTicketRow = typeof tradeTickets.$inferInsert;
export type FoContractMarkRow = typeof foContractMarks.$inferSelect;
export type FoBanHistoryRow = typeof foBanHistory.$inferSelect;
export type FoBanDayRow = typeof foBanDays.$inferSelect;
export type CaPacketRow = typeof caPackets.$inferSelect;
export type AtlasBreadthHistoryRow = typeof atlasBreadthHistory.$inferSelect;
export type Playbook = typeof playbooks.$inferSelect;
export type NewTrade = typeof trades.$inferInsert;
export type ChargeConfigRow = typeof chargeConfig.$inferSelect;
export type RiskConfigRow = typeof riskConfig.$inferSelect;
export type Settings = typeof settings.$inferSelect;
export type ImportBatch = typeof importBatches.$inferSelect;
export type ClassificationOverride = typeof classificationOverrides.$inferSelect;
export type CapitalSnapshot = typeof capitalSnapshots.$inferSelect;
export type MtmPrice = typeof mtmPrices.$inferSelect;
export type Ipo = typeof ipos.$inferSelect;
export type NewIpo = typeof ipos.$inferInsert;
export type RestrictedSecurity = typeof restrictedSecurities.$inferSelect;
export type NewRestrictedSecurity = typeof restrictedSecurities.$inferInsert;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type NewLedgerEntry = typeof ledgerEntries.$inferInsert;
export type AuditEntry = typeof auditLog.$inferSelect;
export type NewAuditEntry = typeof auditLog.$inferInsert;
export type SymbolAlias = typeof symbolAliases.$inferSelect;
export type NewSymbolAlias = typeof symbolAliases.$inferInsert;
export type BenchmarkPrice = typeof benchmarkPrices.$inferSelect;
export type NewBenchmarkPrice = typeof benchmarkPrices.$inferInsert;
export type Instrument = typeof instruments.$inferSelect;
export type NewInstrument = typeof instruments.$inferInsert;
export type PriceHistoryRow = typeof priceHistory.$inferSelect;
export type NewPriceHistoryRow = typeof priceHistory.$inferInsert;
export type CorporateAction = typeof corporateActions.$inferSelect;
export type NewCorporateAction = typeof corporateActions.$inferInsert;
export type MarginConfigRow = typeof marginConfig.$inferSelect;
export type TradeAttachment = typeof tradeAttachments.$inferSelect;
export type BrokerConnection = typeof brokerConnections.$inferSelect;
export type AngelOneInstrumentToken = typeof angeloneInstrumentTokens.$inferSelect;
export type NewAngelOneInstrumentToken = typeof angeloneInstrumentTokens.$inferInsert;
export type Account = typeof accounts.$inferSelect;
export type TradingSession = typeof tradingSessions.$inferSelect;
export type RegulatoryRulePack = typeof regulatoryRulePacks.$inferSelect;
export type BrokerReferenceRow = typeof brokerReference.$inferSelect;
export type NewBrokerReferenceRow = typeof brokerReference.$inferInsert;
export type AtlasDailyRow = typeof atlasDaily.$inferSelect;
export type NewAtlasDailyRow = typeof atlasDaily.$inferInsert;
export type AtlasMetricRow = typeof atlasMetric.$inferSelect;
export type NewAtlasMetricRow = typeof atlasMetric.$inferInsert;
export type AtlasStalenessRow = typeof atlasStaleness.$inferSelect;
export type NewAtlasStalenessRow = typeof atlasStaleness.$inferInsert;
