// HELP DESK CONTENT (PURE — data only).
//
// One entry per screen, keyed by the SAME href the sidebar uses, so the help
// desk can never describe a screen that does not exist or miss one that does —
// a test joins this registry against NAV_ITEMS and fails on any drift.
//
// Voice rules, same as the rest of the product: say what the screen answers,
// name its honesty rules where it has them, and never oversell. "What it will
// NOT do" is part of the description wherever the product deliberately refuses
// something, because those refusals are design, not gaps.

import { OPTIONS_HELP, searchOptionsHelp, type OptionsHelpEntry } from "@/lib/domain/options-help";
import { hubForHref, hubTabHref, type Hub } from "@/lib/domain/hubs";
import { HELP_TASKS } from "@/lib/domain/help-topics";
import { RECONCILE_FEEDS } from "@/lib/analytics/reconcile";

/** Broker Truth's feeds by their registry names, short form ("Dhan DP Charges (XLS) — …" → "Dhan DP Charges"). */
function reconcileFileList(): string {
  const names = RECONCILE_FEEDS.map((f) => f.label.split(/ \(| — /)[0]);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * v4.6.0 W3 — seven screens became TABS of three analytics hubs. Each keeps its
 * own entry, keyed by its tab URL (the one spelling, `hubTabHref`); a typo in
 * the hub path or tab id throws at load rather than keying help to nothing.
 */
function tabHref(hubPath: string, tabId: string): string {
  const hub = hubForHref(hubPath);
  if (!hub || !hub.tabs.some((t) => t.id === tabId)) throw new Error(`help-content: no hub tab ${hubPath}?tab=${tabId}`);
  return hubTabHref(hub, tabId);
}

/** A hub's own search words, derived: the words of its label plus every tab label. */
function hubKeywords(hub: Hub): string[] {
  const words = hub.label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return [...new Set([...words, ...hub.tabs.map((t) => t.label.toLowerCase())])];
}

const hubEntry = (hubPath: string, answers: string, body: string): HelpEntry => {
  const hub = hubForHref(hubPath);
  if (!hub) throw new Error(`help-content: no hub ${hubPath}`);
  return { href: hub.href, title: hub.label, answers, body: [body], keywords: hubKeywords(hub) };
};

export interface HelpEntry {
  href: string;
  title: string;
  /** The question this screen answers, in one line. */
  answers: string;
  body: string[];
  /** Terms a trader might search for. */
  keywords: string[];
  /** Things this screen deliberately does not do. */
  refusals?: string[];
}

export const HELP_ENTRIES: HelpEntry[] = [
  {
    href: "/",
    title: "Dashboard",
    answers: "How is my trading doing overall, right now?",
    body: [
      "Equity curve with drawdown, a magnitude-scaled daily P&L calendar, win rate, profit factor and streaks — the whole book at a glance.",
      "Every headline KPI is clickable and opens a derivation: Net P&L splits into gross minus every charge with your best and worst day, and those rows deep-link to the trades that add up to them exactly.",
    ],
    keywords: ["overview", "equity curve", "calendar", "kpi", "net pnl", "win rate"],
  },
  {
    href: "/live",
    title: "Live Desk",
    answers: "Where do my open positions stand, and what is at risk if every stop is hit?",
    body: [
      "Every open position with the levels you recorded and the arithmetic between them: mark, unrealised P&L, open R against the risk frozen at entry, risk at stop, and portfolio heat — the sum of that risk over your capital, printed with its denominator.",
      // v4.7.0 C4 — the Positions tab (design C4-DESIGN-2026-10-04, D13 / H4).
      "Beside the Charts view, a Positions tab lists the same open positions as a ledger — each stop with where it came from and whether it sits below, at or beyond entry, partial bookings before charges, results dates and any bonus or split you recorded — and Enter or a click opens a card with the arithmetic of that position's levels; R, risk at stop, heat, concentration by industry cohort, the Risk lens and the card's size calculator are Pro.",
      // THREE sources in v4.1, and the third is the one that needs its
      // consent named in the same breath: `OPENALGO_FEED_ENABLED`
      // (lib/quotes/types.ts:61) puts the OpenAlgo provider in the registry,
      // and `readGateFromDb()` (lib/quotes/openalgo.ts:156-162 — the settings
      // select through `if (!gate.allowed) return { state: "disabled" … }`)
      // refuses every request until the disclosure is accepted and the switch
      // is on. The refresh range is clamped to 1-5 s
      // (lib/quotes/openalgo.ts:59-71, `clampRefreshSeconds()`) and
      // nothing is persisted per tick (lib/quotes/persist-mark.ts header).
      // v4.7.0 C7: the bridge sentence below names the stream — one socket per
      // bridge in the live window (`createOpenAlgoStream()`,
      // lib/quotes/openalgo-stream.ts), the slider as the FALLBACK for a key
      // quiet for `STREAM_QUIET_MS` (30 s) via `pump()` in
      // lib/quotes/openalgo.ts, and both stopping at the route's window-end
      // unsubscribe (app/api/live/stream/route.ts, owner answer Q4).
      "Marks are end-of-day by default. Which source prices the desk — the stored end-of-day bhavcopy, a mark you type, the OpenAlgo bridge you run on your own machine, which is opt-in and can be picked only once you have accepted its disclosure, Upstox on the read-only Analytics token you already saved, or Angel One on the client code, PIN and TOTP secret you already saved — each of which you pick the same way — is chosen in Settings → Live feed, and the desk names the source and flags a mark older than the newest one on the screen.",
      "The OpenAlgo bridge is opt-in: its row in Settings → Live feed can be picked only after you switch the integration on and accept the disclosure in Settings → Integrations, it asks your own bridge at 127.0.0.1 unless you entered another address — during market hours over one price stream to that same machine while this screen is open, and at the interval you set (1 to 5 seconds) only for a symbol the stream has not priced for 30 seconds or while the stream is unavailable, both stopping at the end of the live window — and its prices refresh on screen only — one mark per position per day is what reaches your journal, written after the close or when you press Save today's mark, whichever comes first: this screen reconnects its stream once at 15:46 IST, after the closing auction, while you have it open and the mark is written then, or the next time you open it that day. A price you type yourself is that day's mark: the automatic close-of-session mark does not overwrite it, and typing after the close replaces the automatic one; any bhavcopy applied for that day — the Auto-MTM job if you have switched it on, a file you drop or paste yourself, or the history backfill — replaces it with the exchange close. Whether a mark already exists is decided per symbol per IST day, so a second account's open positions get their own mark on the same day. At the weekend or on an exchange holiday nothing is written. If the bridge cannot be reached, the desk offers to reconnect once a day rather than on every visit.",
      // v4.2. The fourth source, and the one that reuses a credential the user
      // already has: the SAME Analytics token as the trade pull
      // (lib/import/api/upstox.ts), so a regeneration breaks both at once —
      // said plainly here because the desk going quiet and the import failing
      // on the same afternoon otherwise reads as two faults.
      "Upstox is the fourth source, and the same rules apply: it is opt-in, its row in Settings → Live feed stays greyed until you have saved your Upstox Analytics token under Import → Connect broker, it prices nothing until you pick it there, and it reuses that token — the same read-only token the trade import uses, which Upstox issues for about a year, so there is no daily sign-in. While this screen is open Vyuha asks api.upstox.com for the instrument keys of the open positions of the selected account, at most 500 of them, every 1 to 5 seconds, and sends nothing else about them — no quantity, no entry price, no P&L, no account. Only if you have also switched on Telegram stop/target messages (Pro, on the Telegram card in Settings), the same host is asked about once a minute during market hours while Vyuha is open, minimised included, for the equity positions of every account that carry a recorded stop, trailing stop or target — the same keys and nothing else. Equities only in this release. Futures and options rows are not priced by this feed: each shows the position's recorded close, or a dash when no close is recorded, and says so on the row. The prices stay on this machine — never uploaded, never resold — except the one price each Telegram stop/target message carries to your own chat, once you have switched those on. Regenerating the Analytics token at account.upstox.com revokes the old one, which stops the trade import and this source at the same moment.",
      // v4.2. The fifth source, and the second that reuses a credential the
      // user already saved — this one the client code, PIN and TOTP secret of
      // the SmartAPI trade pull. Where that secret comes from is Import Help's
      // Angel One card (lib/domain/import-help-content.ts) and is POINTED AT
      // rather than restated: two help cards teaching one enrollment is how
      // they drift. The cadence is stated as the tiers themselves, because
      // there is no slider under this source to describe instead.
      "Angel One is the fifth source, and the same rules apply: it is opt-in, its row in Settings → Live feed stays greyed until you have saved your Angel One client code, PIN and TOTP secret under Import → Connect broker, it prices nothing until you pick it there, and it reuses those — the same credentials the SmartAPI trade pull uses, so there is no second login to set up (where the TOTP secret comes from is on the Angel One card in Import Help). Vyuha opens each API session itself, without asking you — at most once a day while Vyuha stays open, again after a relaunch, after Angel One's 5 AM IST session flush, or when you re-save the credentials, and again when you switch the selected account, including to or from All accounts — from a one-time code it derives from that secret. If a sign-in is refused, Vyuha tries at most three times and then stops until you re-save the credentials or relaunch Vyuha. If Angel One reports an accepted session invalid, Vyuha signs in at most three times in a row without a priced answer in between, and then stops until you re-save the credentials or relaunch Vyuha. While this screen is open Vyuha asks apiconnect.angelone.in — already the host the Angel One trade pull uses, so no new host is added — for the open positions of the selected account, at most 500 of them, in batches of 50 symbols at about one request a second, and sends nothing else about them: no quantity, no entry price, no P&L, no account. The interval follows the size of your book instead of a slider, counted in the distinct scrips those positions come to rather than in the positions themselves — 3 seconds up to 50 scrips, 5 seconds from 51 to 200, 10 seconds from 201 to 500 — and the desk prints that line where the slider would be. Only if you have also switched on Telegram stop/target messages (Pro, on the Telegram card in Settings), the same host is asked about once a minute during market hours while Vyuha is open, minimised included — which can open the day's session even when this screen was never opened — for the equity positions of every account that carry a recorded stop, trailing stop or target, through the one session this screen last used, and for nothing else about them. Equities only in this release. Futures and options rows are not priced by this feed: each shows the position's recorded close, or a dash when no close is recorded, and says so on the row. The prices stay on this machine — never uploaded, never resold — except the one price each Telegram stop/target message carries to your own chat, once you have switched those on.",
      // v4.7.0 C5 (ruling Q18, design D14, review R9). The ONE paragraph naming
      // the alerts, with their consent AND their Pro gate in the same breath
      // (tests/help-content.test.ts). It names no broker on purpose: the help
      // never pairs Upstox or Angel One with the word "alert" (the equities-only
      // consequence lives on the Settings card instead).
      "Telegram stop/target alerts are part of Vyuha Pro and are off until you turn them on: switch on Telegram in Settings → Alerts — Telegram, accept its disclosure, then switch on Stop / target alerts on the same card. From then on, during market hours and about once a minute while Vyuha is open — minimised included, more often while this screen is open — Vyuha asks the price source you picked for the prices of every account's open positions that carry a recorded stop, trailing stop or target, each only while its own market is trading and never in the pre-open, and sends one message to your own Telegram chat when a price is through one of those levels: the symbol, the price it was checked at, the recorded level, the time of the check in IST and the source's name, plus the account's name when you have more than one — never a quantity and never a rupee figure. The end-of-day source and a mark you type give no alerts, commodity and currency positions are never checked, at most 20 go out a day and then one summary line, and one per trade per kind per day. An alert arrives only while Vyuha is open and the source answers, so it is best-effort and never a risk control; the journal is the record.",
      "A row with no stop recorded is left out of heat and says so, rather than being counted as risk-free: while some rows lack a stop, heat is marked as a lower bound, and when none has one, heat and open risk show — with how many of your positions have a stop, never 0.00 %. On the Positions tab, Add stops opens Edit levels on the first position without one, for the stop you planned at entry. Positions, marks and P&L are free; R, risk at stop, heat and the chart overlay are Pro.",
    ],
    keywords: ["live", "desk", "open positions", "mark", "heat", "risk at stop", "open r", "tracker", "quotes", "upstox", "analytics token", "angel one", "smartapi", "totp"],
    refusals: [
      "Places, modifies and cancels nothing, and names no trade to take. It reports what is recorded and what a position would give back if the stop is hit — stops are not guaranteed fills, and the desk says so.",
    ],
  },
  {
    href: "/risk",
    title: "Portfolio Risk",
    answers: "What am I exposed to at this moment, and what would a bad day cost?",
    body: [
      "Live exposure, open risk at stop, allocation and sector concentration; VaR/CVaR, beta-weighted exposure and NIFTY stress scenarios; option Greeks with a three-tier IV fallback ending at the real India VIX.",
      "Pre-trade limit checks are advisory with an override — and overrides are recorded, so you can later see what ignoring the guardrail cost.",
      "This is also where you enter a current (mark) price for holdings that have none — an unmarked holding has no unrealised result anywhere in the app.",
    ],
    keywords: ["var", "cvar", "greeks", "margin", "exposure", "stress", "mark price", "current price", "sebi"],
    refusals: ["Never places, closes or modifies an order. Breach alerts say 'check a live quote' — the app acts on nothing by itself."],
  },
  {
    href: "/strategies",
    title: "Option Strategies",
    answers: "What did the signals I traded on say, and what do my open option legs add up to?",
    body: [
      // v4.4.0 fix list. The Signal book shipped in 4.3.0 as this screen's FIRST
      // tab with no Help Desk entry. Facts from components/strategies/signal-book.tsx
      // (the table, free; `withholdSignalAnalytics` withholds the three blocks
      // server-side on a free build), components/trades/signal-section.tsx (the
      // +30 / +60 / −25 prefill, options only on Add) and lib/analytics/signal-book.ts
      // (`ADHERENCE_TOL_PCT` = 2 with the ₹0.05 floor; the day-range caveat).
      "The first tab, Signal book, lists every option trade that recorded the signal it was taken on: the model (S1 or S2), call or put, the contract, spot, the S/R zone, distance and moneyness, strike OI and its change, OI value, the score, the T1 / T2 / SL ladder, how the trade exited, lots and net P&L. You record a signal on the Add trade form — F&O, Option, then Record the signal — or in the Signal section of the trade's Edit form. T1, T2 and SL are pre-filled at +30%, +60% and −25% of your entry, and you can change any of them. Anything you did not record shows as a dash, never as a zero; lots need a recorded lot size.",
      "Vyuha does not produce the signal — it records the one you took and reads it back. The table is your own record and is free on every tier. The three read-backs under it are part of Vyuha Pro: rule adherence (did each exit match the level it claims, judged against that trade's own levels, within 2% of the level or ₹0.05, whichever is larger), edge by model, direction and exit (win rate, expectancy, and R measured on the signal's own SL), and how often the day's recorded range reached T1, T2 or the SL. The day's high and low are the whole session's range, not the range since entry, so a level the day reached may have been reached before the position existed, and the tab says so beside those figures.",
      "The second tab, Structures you hold, is the catalogue of your open option legs:",
      // v4.3 wave 2. The old sentence said "by underlying and expiry", which
      // described a grouping the catalogue no longer uses: expiry became a LEG
      // attribute so a calendar stays one position instead of splitting in two.
      "Groups your open legs per underlying symbol, carrying expiry as an attribute of each leg rather than as a second grouping key — so a calendar or a diagonal stays one position instead of splitting into two. A symbol whose legs together fit no single shape is split per expiry, so each expiry is read on its own.",
      "Recognises the structure against a catalogue of 40 named shapes — verticals, straddles, strangles, condors, butterflies, ratios, backspreads, calendars, synthetics, the box and the jade lizard among them — and draws the exact expiry payoff with breakevens, max profit and max loss. On a group carrying more than one expiry the curve is drawn at the nearest one, the far legs are valued at intrinsic only, and the card states that instead of printing a confident max profit.",
      // v4.3 audit round 3 (D-1, D-2). This paragraph described an app that was
      // never built: it advertised user-named shapes ("named the way you name
      // it") when the shelf is a SELECTION of catalogue tiles, and it called the
      // recognition free when `withholdForFree`
      // (components/strategies/strategy-copy.ts) renames every non-`legacyFree`
      // match to "Custom (n legs)" server-side for a free user. Both sentences
      // were pinned BY VALUE in the test, which is how they passed a green gate;
      // they are pinned by the catalogue's own counts now.
      "The grouping, the payoff curve and the gross figures — labelled before charges — are free for every book, and the sixteen shapes Vyuha named before 4.3 keep their names on the free tier wherever the legs still form one of them: a position in the underlying, long or short, or a second expiry can turn legs once named a long call, a short call, a long put or a short put into a covered call, a covered put, a protective put, a protective call, a calendar or a diagonal, and the free tier reads that book as its leg count. The other twenty-four names are part of Vyuha Pro: on the free tier a group matching one of them reads as its leg count rather than as a name. The shelf is Pro too — a selection of catalogue tiles pinned above the named groups, with undo, redo and restore-defaults — and so is the picker that edits it. Nothing here carries a name of your own: a shelf tile is a shape from the catalogue.",
      "Every one of the 40 shapes is written up in the Options section of the Help Desk — the legs, how the payoff is computed, who uses it and what it risks — free on every tier. A named card here links straight to its entry; a Custom card — a group that matches no shape, or a match whose name is withheld on the free tier — links to the top of the Options section.",
    ],
    keywords: ["payoff", "straddle", "strangle", "iron condor", "spread", "breakeven", "catalogue", "shapes", "butterfly", "calendar", "synthetic", "jade lizard", "shelf", "signal", "signal book", "adherence", "t1", "open interest"],
    refusals: [
      // v4.7.0 C5: "no alerts" became false for the APP (the Pro Telegram
      // stop/target alerts ship), so the refusal now says which alerts exist —
      // none of them about a signal.
      "The Signal book generates no signal: Vyuha has no scanner, no zone engine, no OI feed and no signal alerts — its only alerts are the Pro Telegram stop/target alerts on levels you recorded yourself. It records the signal you traded on and reads your own record back.",
    ],
  },
  {
    href: "/options-journal",
    title: "Options Seller Journal",
    answers: "As an option seller, where does my premium actually go — and which habits pay?",
    body: [
      "Premium capture, IV recorded at entry and exit, DTE, hedge status and expiry outcomes per contract.",
      "Depth reports: expectancy by days-to-expiry band, hedged vs unhedged as an honest gap (you chose which trades to hedge, so it is not a controlled experiment), roll chains against what the first leg alone booked, IV rank within your own recorded history, and premium kept per day of risk.",
    ],
    keywords: ["theta", "premium", "iv", "dte", "hedge", "roll", "adjustment", "seller"],
    refusals: ["IV rank places an entry between the lowest and highest IV of your own recorded entries for that underlying, not a market feed — and it says so on the card."],
  },
  {
    href: "/equity",
    title: "Equity Tracker",
    answers: "What are my delivery and MTF holdings worth, and what is the financing costing me?",
    body: [
      "Every equity position with invested value, unrealised P&L, days held and R — MTF rows show the broker-funded portion, accrued interest, effective leverage and a warning when interest has eaten the paper gain.",
    ],
    keywords: ["holdings", "delivery", "mtf", "interest", "leverage", "unrealised"],
  },
  {
    href: "/active",
    title: "Trade F&O Tracker",
    answers: "Where do my open F&O positions stand?",
    body: ["Open futures and options with entry, mark, unrealised P&L, current R against plan, and days to expiry."],
    keywords: ["fno", "futures", "options", "open positions", "expiry"],
  },
  {
    href: "/atlas",
    title: "Market Atlas",
    answers: "What was the market doing around my trades — breadth, regime, sectors and cap bands?",
    body: [
      "Advance/decline breadth, a regime classification, sector rotation and cap-band behaviour, computed on this machine from the bhavcopy bars already stored in your journal. Every figure uses a published definition and renders with the denominator it was computed over.",
      "No Chartink data is used. There is no proprietary score, no hidden filter and no parity claim — the owner's own widgets are not computed in Vyuha.",
      "A Coverage tab states how many sessions and symbols the read stands on, and a thin day prints an em dash instead of a number. Pro.",
    ],
    keywords: ["atlas", "breadth", "regime", "sectors", "rotation", "cap bands", "advance decline", "market context", "bhavcopy"],
    refusals: [
      "Describes the market that is in your own stored bars, historically — it names no stock and forecasts nothing.",
    ],
  },
  {
    href: "/targets/equity",
    title: "Targets — Equity",
    answers: "Am I on plan in the equity book?",
    body: ["Position sizing against bucket capital, monthly target ladder and progress."],
    keywords: ["targets", "sizing", "capital"],
  },
  {
    href: "/targets/active",
    title: "Targets — Trade F&O",
    answers: "Am I on plan in the F&O book?",
    body: ["The same target ladder and sizing view for the active/F&O bucket."],
    keywords: ["targets", "fno", "sizing"],
  },
  {
    href: "/surveillance",
    title: "Surveillance",
    answers: "Is anything I hold on an exchange watchlist?",
    body: ["Upload the official NSE files — fo_secban.csv (F&O ban) and REG_IND (ASM/GSM/ESM stages) — or paste any list by hand; either way it is matched against your open positions with severity and what each listing means. You supply the file; the desktop app fetches nothing."],
    keywords: ["asm", "gsm", "ban", "circuit", "watchlist"],
  },
  {
    href: "/calculator",
    title: "Trade Calculator",
    answers: "What will this trade cost, and what is it worth at target and at stop?",
    body: ["Exact round-trip charges from the same engine that books real trades, net at target, net at stop, charge-adjusted reward:risk and breakeven — equity, F&O or MTF, projected across N trades."],
    keywords: ["charges", "breakeven", "reward risk", "brokerage", "calculator"],
  },
  {
    href: "/sizing-lab",
    title: "Sizing Lab",
    answers: "What quantity does my own risk rule allow on this setup?",
    body: [
      "One setup, seven sizing methods computed side by side — fixed rupee amount, fixed fractional (% risk), volatility / Turtle unit (N), % volatility, Kelly and fractional Kelly, fixed ratio and equal weight — each with the formula printed beside the size it produced, and a typed reason instead of a number when an input is missing.",
      "The stop comes from the method you pick (manual, structure, ATR or percent), a deploy cap bounds what one idea can occupy, and round-trip charges are folded into the risk when the charges toggle is on. Lot sizes are respected, so an F&O size is a whole number of lots.",
      "Kelly's win rate and payoff are yours to type, or can be filled from your journal on a click: measured over one account's trades with a stop or a typed risk (cap-unit R is not a risk), at least 30 of them, with the Clinic's ceiling printed beside the fields.",
      "Nothing here changes your Live Desk defaults on its own: the risk percentage, deploy cap, stop method, ATR length and ATR multiple are written to Settings only when you press the write-back button, and the dialog shows the stored value next to the new one first.",
    ],
    keywords: ["sizing", "position size", "quantity", "kelly", "turtle", "atr stop", "deploy cap", "risk per trade", "lab", "lot size"],
    refusals: [
      "Computes sizes from the numbers you enter; it does not rank the methods for you or name a size to use.",
    ],
  },
  {
    href: "/trades",
    title: "Trades",
    answers: "The journal itself — every trade with its charges, R and tags.",
    body: [
      "Add, open, close, edit, journal, stage and delete trades. One dropdown covers status and outcome together, and every option carries a live count so the numbers always add up.",
      "Select rows with the checkboxes for bulk delete — the confirmation shows exactly what will go, and past ten trades you type the count. Deleting a trade takes its notes, tags and chart attachments with it.",
      "An open position with no current price appears under Open but in neither 'in gain' nor 'in loss' — a missing price is never read as breakeven.",
      "A row an import closed against a position you already held carries an Un-close button. It reopens the position exactly as it was and writes the closing execution back as its own row, with the bill the broker stated for it — nothing is re-estimated. Deleting or merging such a row is refused until it is un-closed, so a half-undone close can never exist.",
      // FIX-A J-3: the Data Quality join's own door, beside the import's.
      "A position you closed from Data Quality with a sale the book had stored beside it carries Undo Data Quality join instead: the position reads open again exactly as it was before the join and the sale comes back from Deleted items as its own row — the pair is then listed in Data Quality again. It needs the sale's entry in Deleted items, which a backup does not carry.",
    ],
    keywords: ["journal", "add trade", "delete", "bulk", "select", "filter", "unmarked", "un-close", "auto-close"],
  },
  {
    href: "/lenses",
    title: "Lenses",
    answers: "Where do these trades come from, and which slice of the book is actually working?",
    body: [
      "The same journal cut six ways — by month, broker, trade type, import file, setup and outcome. A tab strip switches the cut without leaving the page; each group carries its own net P&L and charges, and — with a Pro licence — win rate, profit factor, expectancy and average R.",
      "Open a group to see the trades behind it and the figures for that group alone. This is the fastest way to see exactly what one imported file produced, in isolation, when an import has gone wrong.",
      "Every cut is a partition: each trade appears in exactly one group and the groups add up to the whole book. Trades with no usable date, no setup recorded, or an import record that has since been deleted get their own honest group rather than being dropped.",
      "Any group can be deleted from here. The confirmation shows the same resolved set the group counted, and a snapshot is saved first so it can be undone from Backup & Restore.",
    ],
    keywords: ["group", "by month", "by broker", "by import", "breakdown", "tabs", "setup", "outcome", "segment", "per-file"],
    refusals: [
      "Overlapping cuts are not offered here. One trade belongs to several NSE themes and can carry several mistake tags, so those totals exceed the book by design — they live in their own reports, labelled as lenses rather than breakdowns.",
      "Win rate, profit factor and expectancy are blank for a group with nothing closed — and for one whose closed trades all lack a cost basis, since a rate over no priced trade is not a rate — rather than shown as zero; and a LOCKED figure looks like a Pro chip, never like a blank, so \"not entitled\" can never be mistaken for \"no data\".",
      "Grouping, counts, P&L and deleting a group are free on every tier: isolating and undoing a bad import is journal hygiene, not analytics.",
    ],
  },
  {
    href: "/sessions",
    title: "Session Plan",
    answers: "Did I trade the plan I wrote before the open?",
    body: ["Watchlist, playbooks, trade-count and loss budgets, and a cutoff — reviewed after the close by a deterministic diff of plan against journal. The same inputs always give the same verdict; there is no model in the loop."],
    keywords: ["plan", "review", "watchlist", "cutoff", "discipline", "adherence"],
  },
  {
    href: "/review",
    title: "Trade Review Desk",
    answers: "Which trades have I not read back yet, and how did I actually trade this week?",
    body: [
      "The open week's Process Score with the arithmetic beside it: five components, each stating its own numerator, denominator and what it could read — a component with nothing honest to measure shows a dash, not a zero, and drops out of the average.",
      "A queue of closed trades carrying no review stamp. Each row opens the same journal dialog the Trades screen uses, and saving it stamps the trade; a trade with nothing to add can be stamped directly and reopened later.",
      "A weekly ritual for the week just gone — what closed, what it netted and cost, the widest expectancy gaps by mistake tag, best and worst by R, why positions were closed, and a free-text note. Completing a week stores the score that was on screen at that moment, next to the score recomputed today.",
    ],
    keywords: ["review", "process score", "weekly", "ritual", "queue", "reviewed", "journal", "sunday"],
    refusals: [
      "No counterfactual anywhere: mistake tags report the expectancy gap against untagged trades, never a P&L you would have had.",
      "A week with fewer than ten closed trades states that instead of scoring, and a week-over-week comparison is left blank across a gap rather than measured against a non-adjacent week.",
      "In-app only — the ritual sends no reminder, by Telegram or anything else.",
    ],
  },
  {
    href: "/arjuns-eye",
    title: "Arjun's Eye",
    answers: "What kind of trader am I, and where does my edge actually come from?",
    body: [
      "Expectancy by Indian session and weekday, whether you cut winners and hold losers, how a loss changes your next trade, and whether your biggest positions are your best.",
      "Three honesty rules are enforced in code: no finding below 15 trades, no invented session for a trade whose time is unknown, and every finding is an observation — there is a test asserting none says 'you should'.",
    ],
    keywords: ["behaviour", "session", "tilt", "revenge", "expectancy", "edge"],
  },
  {
    href: "/playbooks",
    title: "Playbooks",
    answers: "Which setups do I trade, and do I follow their rules?",
    body: ["25 preset setups across 7 global ecosystems plus your own, each with editable rules. Journaling a trade shows its playbook's rules as a followed/broken checklist; broken rules land on Discipline with their real cost. Nothing is auto-seeded — a playbook becomes yours only when you add it."],
    keywords: ["setups", "rules", "checklist", "orb", "vcp", "canslim"],
  },
  {
    href: "/ipos",
    title: "IPOs",
    answers: "What happened to my IPO applications, allotments and exits?",
    body: ["Applications through allotment, listing and exit with category discounts, SME lots, refund amounts and a tax estimate. An allotment linked from Trades gets its cost basis from the issue price you enter here — one source of truth, so the numbers cannot drift."],
    keywords: ["ipo", "allotment", "listing", "gmp", "issue price"],
  },
  {
    href: "/import",
    title: "Import",
    answers: "Get broker files into the journal, honestly.",
    body: [
      "Eight brokers auto-detected (Zerodha, Dhan, Groww, Angel One, Upstox, Paytm Money, Fyers, Nuvama), de-duplicated, with a charge reconciliation panel before anything commits. Tradebooks and P&L exports are treated as different kinds because they are — a P&L file states neither product nor time, so the product question is asked once, before commit.",
      "If a file's rows look like trades already recorded from a different file kind, the preview says so before you commit — the two kinds state different facts, so the duplicate check cannot match them silently.",
      "A sale of a position this account already holds CLOSES it — oldest lot first — instead of landing as a second, opposite row beside it. The preview says what it would close before anything is written, the result says what it did, and a per-import checkbox, \"Keep sells as separate rows\", turns it off for that one import or pull. A sale that states no date closes nothing: both rows stay open and Data Quality asks you for the date. Anything closed this way can be undone from the row's Un-close button on Trades.",
      "Imported files are listed below with the trades each still owns; deleting one asks whether the trades go too.",
      "Live API pulls for Zerodha, Dhan, Angel One and Upstox are built in, and for Fyers, Kotak Neo and Nuvama (documented, not yet verified with a real account — each reads today's trades only). One more path — OpenAlgo — appears here only after you switch it on in Settings → Integrations: it is separate open-source software you run yourself, and through it Groww, Upstox, Paytm Money, Kotak and Fyers also get a same-day pull. It reads today's executed trades only, and sizes are repaired and counted when the API reports zero, so check a repaired row against your contract note before committing.",
    ],
    keywords: ["dhan", "zerodha", "groww", "csv", "duplicate", "delete import", "reconciliation", "openalgo", "api pull"],
    refusals: ["MTF is never GUESSED from a file. In most exports it is indistinguishable from delivery — identical STT, identical stamp duty, financing in the ledger — so the app asks rather than assuming. Angel One's tax P&L is the one exception: it carries an explicit MTF Qty column, and a stated figure is read, not inferred."],
  },
  {
    href: "/import-help",
    title: "Import Help",
    answers: "Where do I get each broker's files, and how do the API connections work?",
    body: [
      "One card per import path: which exports Vyuha reads (generated from the same registry the import screen uses, so the list can never overstate it), where each file is downloaded from the broker, and how the four API connections and the two-part OpenAlgo path are set up.",
      "Verification status is stated honestly — Upstox layouts are verified, value behaviour is verified for the realised-P&L export (one populated file, matched to Upstox's own figures to the paisa) and pinned against Vyuha's own arithmetic for the trade report (which states no P&L), the PDF source reads text without importing trades, and brokers with no published format go to the column mapper, where you say whose file it is.",
    ],
    keywords: ["import help", "download", "tradebook", "api key", "access token", "totp", "openalgo", "kite connect", "smartapi", "column mapper"],
  },
  {
    href: "/reports/reconcile",
    title: "Broker Truth",
    answers: "Does my journal agree with what my broker's own statement says?",
    body: [
      "Your broker's stated figures beside Vyuha's, per segment, per financial year and per scrip, with the difference and what accounts for it. Nothing is averaged or corrected into anything else: the two sides stay two sides, and the delta is shown as it falls.",
      "Every reason is a counted fact from your own book — unpriced sales and what they sold for, charges the file states nothing about, quantity still open against a scrip the broker calls realised, a product the file files elsewhere. A gap with no knowable cause is shown with no cause.",
      "Charges the broker states is its own table: a DP fee per financial year, a contract note’s charges for one trading day, a ledger’s own charge tables. Each line is one broker’s statement against that broker’s own trades, and a fee your book has no column for — or a year that broker sold nothing in — is shown with no Vyuha side and no difference at all.",
      // Named and counted from RECONCILE_FEEDS (v4.6.0 audit DA-3: "Seven files" outlived four new feeds).
      `${RECONCILE_FEEDS.length} files fill it in: ${reconcileFileList()}. The figures they state are the broker’s numbers, kept beside yours — never merged into your trades.`,
    ],
    keywords: ["reconcile", "broker truth", "reconciliation", "realised pnl", "statement", "delta", "holdings", "mismatch", "broker figures"],
  },
  {
    href: "/cash",
    title: "Cash & Ledger",
    answers: "What has moved in and out of the account besides trades?",
    body: ["Deposits, withdrawals, charges, dividends, TDS, margin penalties and MTF interest — the running balance the trades sit on. Dhan ledger files import directly, including the broker's own weekly MTF interest postings."],
    keywords: ["ledger", "deposit", "withdrawal", "dividend", "tds", "penalty"],
  },
  {
    href: "/corporate-actions",
    title: "Corporate Actions",
    answers: "A split, bonus or dividend happened — keep my positions honest.",
    body: ["Applies splits and bonuses to open positions (quantity up, cost and stops down, invested value provably preserved) and posts dividends to the ledger with TDS handling. Each event applies once and is locked."],
    keywords: ["split", "bonus", "dividend", "corporate action"],
  },
  {
    href: "/reports/performance",
    title: "Performance",
    answers: "Risk-adjusted, how good is this really?",
    body: ["Sharpe, Sortino, Calmar, CAGR, volatility, max drawdown, monthly returns, XIRR and TWR, benchmark alpha/beta against a pasted NIFTY series, Monte-Carlo risk of ruin, and a shareable stat card that defaults to percentages and never uploads anything."],
    keywords: ["sharpe", "xirr", "twr", "alpha", "beta", "monte carlo", "share card"],
  },
  {
    href: "/reports/monthly",
    title: "Report (PDF)",
    answers: "One printable monthly statement.",
    body: ["Scorecard, equity curve, monthly matrix, top playbooks and mistake economics, print-styled — use the Print button and save as PDF."],
    keywords: ["pdf", "print", "monthly report"],
  },
  hubEntry(
    "/reports/edge-clinic",
    "Where does my edge come from, and what is leaking it?",
    "One screen, four tabs: Clinic (graded findings, a weekly note and experiments; the whole-book grade is free), Setups (expectancy by setup, segment and NSE theme, with stop tuning and MAE/MFE), Discipline (the weekly Process Score) and Scaling & Replay (whether adding to a position helped).",
  ),
  hubEntry(
    "/reports/capital",
    "What does the capital I tie up earn, and how do I trade around expiry?",
    "One screen, two tabs: Return on Margin (P&L over the capital the market actually blocked) and Expiry (expiry-day P&L against other days, and what expires next). An equity-only workspace leaves the Expiry tab off the strip; a link to it still opens.",
  ),
  hubEntry(
    "/reports/costs",
    "What does trading cost me, and would another broker have cost less?",
    "One screen, two tabs: Charges & MTF Leak (every charge head over time, MTF interest and the peak-margin penalty tracker) and Broker Costs (your whole book re-priced on every broker's rate card).",
  ),
  {
    href: tabHref("/reports/costs", "charges"),
    title: "Charges & MTF Leak",
    answers: "Where does my gross P&L actually go?",
    body: ["Every charge head over time, MTF interest as its own leak, and the peak-margin penalty tracker."],
    keywords: ["charges", "leak", "stt", "brokerage", "penalty"],
  },
  {
    href: tabHref("/reports/costs", "broker-compare"),
    title: "Broker Costs",
    answers: "Would my history have been cheaper on another broker?",
    body: ["Your entire book re-priced on every broker's rate card, free and paid plans listed separately with subscriptions amortised. Only a broker that priced every trade can be called cheapest — a partial total always flatters, so it is marked and excluded from the ranking."],
    keywords: ["broker comparison", "cheapest", "rate card", "plans"],
  },
  {
    href: "/reports/advance-tax",
    title: "Advance Tax",
    answers: "What are my instalments, and what does missing one cost?",
    body: [
      "The 15/45/75/100 schedule prefilled from realised FY P&L, with deferment interest per instalment (s.425 of the Income-tax Act, 2025 — the old §234C). A shortfall can show no interest: s.425(2) waives it entirely where at least 12% is paid by 15 June or 36% by 15 September, and there is no equivalent tolerance for December or March. The s.424 short-payment interest (the old §234B) is stated as a caveat, not computed — it cannot be assessed in a forward planner.",
      "A dated challan ledger records what you actually paid — date, amount, and optionally the BSR code and challan serial. Each instalment is measured against what had been paid by its own due date, so a March payment is not credited to a June rung, and the safe harbour is decided by date.",
    ],
    keywords: ["advance tax", "234b", "234c", "instalment", "s.425", "safe harbour", "challan", "bsr", "paid"],
    refusals: [
      "Anything paid after 31 March is named as self-assessment tax, not advance tax, and is excluded from every rung.",
      "Challans are your own transcriptions of your own receipts — nothing is fetched from the department, and BSR code and serial stay optional because a real receipt often omits them.",
    ],
  },
  {
    href: "/reports/harvest",
    title: "Tax Harvest",
    answers: "Which unrealised losses are worth realising before year-end?",
    body: [
      "Open delivery lots with unrealised losses set against realised FY gains, with the estimated tax saved. F&O and intraday are excluded — business income does not harvest.",
      "Alongside it, three things a trade book can compute exactly: which of your losses can meet gains THIS year rather than only future business income; how much of your STT was deductible because it sat on a business-head leg and how much was forfeited on a delivery leg; and how many days each open lot has until it turns long-term. Vyuha never names a security to sell and never tells you to wait before buying back — India has no wash-sale rule, and a journal that invents a waiting period is teaching you law that does not exist.",
      // v4.9.0 W0 (B-TAX): the s.112 / s.112A split and the blank "tax saved".
      "An s.112 gain (gold, silver, international funds) gets no ₹1.25 lakh exemption — that exemption is for s.112A equity gains only.",
      "Tax saved shows — when the loss could meet more than one kind of gain at different rates, because the saving then depends on a choice the law leaves to you.",
    ],
    keywords: ["harvesting", "ltcg", "stcg", "losses", "set-off", "stt", "holding period"],
  },
  {
    href: tabHref("/reports/capital", "expiry"),
    title: "Expiry Analytics",
    answers: "How do I trade expiry day, and what expires next?",
    body: ["Expiry-day P&L split against ordinary days, and the calendar of upcoming expiries from open positions."],
    keywords: ["expiry", "weekly", "calendar"],
  },
  {
    href: tabHref("/reports/capital", "rom"),
    title: "Return on Margin",
    answers: "What did the capital actually blocked earn?",
    body: [
      "The denominator is what the market really blocks: premium for long options, margin against the underlying for short ones, a percentage for futures, only your own capital for MTF. ROM per day is weighted by capital-days, so a scalper and a swing trader become comparable.",
      "Annualised figures are clamped and marked — a book losing 10% a day extrapolates to an impossible number, and the report says so rather than printing it.",
    ],
    keywords: ["rom", "margin", "capital", "return"],
  },
  {
    // v4.7.0 C2 — the Edge Clinic's default tab.
    href: tabHref("/reports/edge-clinic", "clinic"),
    title: "Clinic",
    answers: "What does the evidence in my own record say, and how strong is it?",
    body: [
      "Every cell of your book — the whole book, each segment, each setup tag and setup grade, and the F&O cuts — is graded insufficient, unclear, likely or established, corrected for testing many cells at once. A weekly note lists at most three findings, each proposing one experiment over your next 20 trades.",
      "The whole-book grade and the trades it still needs are free; the full report, the weekly note and experiments are Pro. The report is computed once per change to your book, off the page, and reused until something it reads changes. Experiments start in one account at a time, never in the All-accounts view.",
      "The sizing ceiling counts only trades with a stop or a typed risk — cap-unit R is not a risk — and needs 30 of them in a cell.",
      // v4.8.0 F1 — the decay card in a cell's Detail.
      // FIX-A D-2: the rupee-line rule stated as the card computes it
      // (`everyRIsARisk`, components/edge-clinic/decay-card.tsx): the sample is
      // the trades that CARRY an R; none of those from the default per-trade cap,
      // none unclassified, at least one from a stop or a typed risk. A trade with
      // no R at all is outside the sample and does not bar the line.
      "A cell with at least 60 trades carrying an R shows a decay card in its Detail: the average R of the first half of its trades (usual) beside the average since the trade where a possible drop was flagged — or, when no drop is detected, the average of the trades after that first half — and a small line of the 30-trade rolling average. The line stating rupees for every ₹1,000 risked appears only when every trade in the cell has a stop or a typed risk, counting only the trades that carry an R: a trade with no R is not in the card's sample, and one R from the default per-trade cap, or one that cannot be classified, hides the line.",
    ],
    keywords: ["clinic", "evidence", "grade", "weekly note", "experiment", "multiple comparisons", "edge decay", "kelly"],
    refusals: [
      "A grade describes the evidence in your past record. It is not advice and names no trade to take.",
      "No counterfactual rupee figure is offered: a finding states a mean R and its interval.",
    ],
  },
  {
    href: tabHref("/reports/edge-clinic", "setups"),
    title: "Edge / Setups",
    answers: "Which setups make money, and are my stops in the right place?",
    body: ["Expectancy by setup tag and segment, MAE/MFE excursions from your own EOD history, and a stop-tuning report in R — explicitly descriptive, not prescriptive."],
    keywords: ["expectancy", "mae", "mfe", "stops", "setup"],
  },
  {
    href: tabHref("/reports/edge-clinic", "scaling"),
    title: "Scaling & Replay",
    answers: "Did adding to positions help, and what did the trade look like day by day?",
    body: ["Staged positions against a clearly-labelled first-entry-only counterfactual, and an EOD replay of any trade with entries, exits and stops marked."],
    keywords: ["scaling", "pyramid", "replay", "average down"],
  },
  {
    href: tabHref("/reports/edge-clinic", "discipline"),
    title: "Discipline",
    answers: "What are my broken rules costing me, in rupees?",
    body: [
      "The weekly Process Score — the same five components the Review Desk shows (planned, risk-cap, daily-stop, rules-followed, reviewed), each with its own numerator, denominator and coverage.",
      "Cost of mistakes as an expectancy gap (never a fake counterfactual), trading by emotion, entry-time breaches, and the per-rule cost table. The SEBI reality-check card sets your F&O results against the published loss statistics.",
    ],
    keywords: ["mistakes", "rules", "emotion", "sebi", "adherence", "process score", "weekly"],
    refusals: [
      "A week with fewer than ten closed trades is not scored: it states what was short and is left out of averages rather than counted as a zero, and every average states how many weeks it could score.",
      "A per-trade cap or daily stop you never configured is not substituted with a default — that component reports nothing to measure against and drops out of the score.",
    ],
  },
  {
    href: "/reports/tax",
    title: "Tax Summary",
    answers: "STCG, LTCG, set-off and carry-forward for one tax person.",
    body: [
      // B6 (v4.5.0) — the page is per TAX PERSON, not per account: a return is
      // filed by a person, and one person's accounts are one return (wave TP,
      // lib/queries/tax-scope.ts). The old "for my book" described the
      // account-scoped screen it stopped being.
      "The scope is ONE tax person — every account carrying that person's tax identity, whichever one is selected; in the All-accounts view with more than one person in the book, the page asks which person before it states a figure.",
      "Dual-regime rates around the 23-Jul-2024 cutover, 31-Jan-2018 grandfathering with per-share FMV entry, full sections 70–74 set-off and carry-forward, and dividend TDS by company and FY.",
      // v4.9.0 W0 (B-TAX): s.70 — the F&O loss meets speculative profit first.
      "A same-year F&O loss first meets your speculative (intraday) profit — the same business head, s.70 — and only what is left meets capital gains.",
    ],
    keywords: ["stcg", "ltcg", "set-off", "carry forward", "grandfathering", "fmv"],
  },
  {
    href: "/reports/itr",
    title: "ITR Pack (India)",
    answers: "What goes in which box of the return?",
    body: [
      "Head-wise segregation, ICAI Guidance Note turnover, a 44AB/44AD read, and schedule-format line items — Schedule CG, BP and CFL in the return's own item codes, with the form indicated (ITR-2 or ITR-3).",
      "STT is excluded from capital-gains deductions but allowed as a business expense, so the Schedule CG balance is deliberately higher than the net P&L shown elsewhere — that is the law, not a bug.",
    ],
    keywords: ["itr", "44ab", "turnover", "schedule cg", "audit"],
    refusals: ["A preparation aid, not filing advice — the cautions are part of the output and your CA remains the source of record."],
  },
  {
    href: "/reports/ais",
    title: "AIS Reconcile",
    answers: "Does my journal agree with what the tax department was told?",
    body: ["Paste your AIS/Form 26AS rows and they are reconciled against the journal's dividends, TDS and equity sales, difference by difference."],
    keywords: ["ais", "26as", "reconcile", "tds"],
  },
  {
    href: "/audit",
    title: "Audit Log",
    answers: "Who changed what, when — including deletes.",
    body: ["Append-only history of every mutation with before/after snapshots. A deleted trade's full row lives here — it is the only in-app record after a delete."],
    keywords: ["audit", "history", "changes", "deleted"],
  },
  {
    href: "/data-quality",
    title: "Data Quality",
    answers: "Which numbers elsewhere in the app cannot be trusted yet, and why?",
    body: [
      "One confidence score over missing cost basis, marks, stops, MTF funding, option metadata, instrument coverage, IPO links and missing attachment files — each with a direct route to fix it. Critical means it changes money; info means coverage.",
      "An open position whose closing trade the book stored as a row of its own is listed with both rows' names; when the two names share only a contract month — one is the exchange's compact monthly or future name, which states no expiry day — nothing is joined until you confirm they are one contract.",
      // FIX-A J-3 (owner 2026-10-05): every Data Quality join can be undone.
      "A join can be undone from Trades (the row's menu → Undo Data Quality join): the position reads open again exactly as it was and the removed row comes back from Deleted items as its own row, so the pair is listed here again. Deleted items are kept beside the journal and are not part of a backup, so a join cannot be undone on a machine restored from one — the row is then recoverable only from the audit log's record of the delete.",
    ],
    keywords: ["quality", "score", "missing", "confidence", "stale", "month", "undo", "un-join"],
  },
  {
    href: "/rule-packs",
    title: "Rule & Rate Packs",
    answers: "Which dated regulatory assumptions is the app running on?",
    body: ["SEBI derivatives rules and broker-rate assumptions carry effective dates, source URLs, versions and review dates. The compliance radar reads the active pack — not hard-coded copy."],
    keywords: ["sebi", "rules", "rates", "sources", "versions"],
  },
  {
    href: "/backup",
    title: "Backup & Restore",
    answers: "Your entire trading life, in one file you control.",
    body: [
      "Complete versioned exports of every table and screenshot attachment, optional AES-256 encryption, and a restore preview before anything is replaced. Restore is atomic — any failure leaves the journal exactly as it was.",
      "This is also the honest way to start over: export first, then restore an empty backup. There is deliberately no one-click wipe anywhere in the app.",
    ],
    keywords: ["backup", "restore", "export", "encrypt", "sqlite"],
  },
  {
    href: "/aliases",
    title: "Symbol Aliases",
    answers: "Map broker scrip names to one canonical symbol.",
    body: ["'BHARAT COKING COAL LTD' and its ticker are the same instrument — aliases make every report agree on that."],
    keywords: ["alias", "symbol", "mapping"],
  },
  {
    href: "/instruments",
    title: "Instruments",
    answers: "Sectors, ISINs and lot sizes for everything you trade.",
    body: ["The instrument master behind sector concentration and lot-size checks. Curate it here as new names enter the book."],
    keywords: ["instruments", "sector", "isin", "lot size"],
  },
  {
    href: "/settings",
    title: "Settings",
    answers: "Capital, risk limits, rates, appearance — and your saved defaults.",
    body: [
      "Capital buckets, risk and charge/margin rate tables (every statutory rate is editable — nothing is hard-coded), theme, accent skins, colorblind-safe mode and licence activation.",
      "Your first configuration is kept as My Default Settings; change anything freely and one click returns your preferences and the margin and risk tables to that baseline. Charge rows you had edited when these defaults were saved return to those values; rows unedited then follow this version's rate card. Trades and journal data are never part of that restore.",
      // The same consent covers both uses of the instance from v4.1: the
      // trade pull, and the Live Desk price poll. `openAlgoGate()` is the one
      // gate both paths call — lib/quotes/openalgo.ts:161, `const gate =
      // openAlgoGate({ enabled: …, ackVersion: … })` inside `readGateFromDb()`,
      // and the import route — so a single acceptance is the truthful
      // description. (:155 was blank; the number was six lines low.)
      "Integrations (advanced) is where the OpenAlgo connection is switched on. It is off on every install, the switch opens a disclosure you have to accept, and the acceptance is written to the Audit Log with the version of the risks you read. Turning it off hides it again and leaves every trade already imported exactly where it is.",
      "That same acceptance is what lets the Live Desk price your open positions from one of its five sources — the stored end-of-day bhavcopy, a mark you type, your own OpenAlgo bridge, which is opt-in, offered only behind that disclosure, and answers on 127.0.0.1 unless you enter another address, Upstox, or Angel One — chosen in Settings → Live feed. It sends the trading symbols of your open positions and nothing else about them, and its prices refresh on screen only.",
      // v4.2. The token is generated in the user's OWN browser at Upstox, and
      // it is the SAME one the trade pull already uses — so the revocation
      // consequence belongs beside it rather than in a support reply.
      "The Upstox source needs no separate credential: it reuses the Analytics token you save under Import → Connect broker, which you generate once in your own browser at account.upstox.com → Apps → Analytics. Upstox issues that token read-only and for about a year, so there is no daily sign-in, and it is stored encrypted at rest and sent nowhere except Upstox. Regenerating it there revokes the old one — which breaks the trade import and the Live Desk source at the same moment, so paste the new one back under Import → Connect broker.",
      // v4.2. The second reused credential, and the one whose daily sign-in is
      // performed BY THE APP — said plainly, because "signs in for you" is the
      // kind of sentence a reader is entitled to see stated rather than
      // discovered.
      "The Angel One source needs no separate credential either: it reuses the client code, PIN and TOTP secret you save under Import → Connect broker, and it is opt-in behind its own disclosure. Vyuha opens each API session by itself — at most once a day while Vyuha stays open, again after a relaunch, after Angel One's 5 AM IST session flush, or when you re-save the credentials, and again when you switch the selected account, including to or from All accounts — from a one-time code it derives from that TOTP secret, so there is nothing to click. If a sign-in is refused, Vyuha tries at most three times and then stops until you re-save the credentials or relaunch Vyuha. If Angel One reports an accepted session invalid, Vyuha signs in at most three times in a row without a priced answer in between, and then stops until you re-save the credentials or relaunch Vyuha. Those credentials are encrypted at rest and sent nowhere except Angel One's own API host.",
      // v4.2 fix wave (B-13). The BLOCKED state existed on the card and in no
      // written surface: `feedBlockState()` in components/settings/live-feed-card.tsx
      // fires whenever the STORED pick and the EFFECTIVE provider disagree,
      // which is what a re-versioned disclosure or a restored backup produces.
      // Naming the control's exact label is the point — a description of a
      // button a reader cannot find by its words is not help.
      "If the feed you picked can no longer run — its disclosure changed since you accepted it, or a backup was restored on a machine that never accepted it, so your consent is asked for again — Settings → Live feed says the feed is blocked, the desk stays on end-of-day prices meanwhile, and — for the Upstox and Angel One feeds — Review and accept reopens that feed's sheet so you can read it and accept it again, while for OpenAlgo, whose consent lives on the Integrations screen, the block is stated in words and you switch the integration back on under Settings → Integrations.",
      "HOW YOUR CREDENTIALS ARE HELD. Broker API keys, secrets and access tokens are never stored as readable text: each one is encrypted with AES-256-GCM before it touches the database, under a key held by your operating system's own credential store. If an older install ever wrote one in the clear, Vyuha rewrites it as ciphertext on the next launch rather than leaving it there. Nothing in this app describes itself as encrypted unless it is.",
      "WHERE YOUR DATA LIVES. On Vyuha Desktop your journal is one SQLite file on your own machine. There is no account to create and no copy of your trades anywhere else — not a synced folder, not a cloud drive, not a database anyone else operates. Deleting the file deletes the data. A web platform is in development; it will state its own storage terms before you can use it.",
      "WHAT LEAVES THE MACHINE. Vyuha ships no analytics, no crash reporter and no session recorder, so there is no third-party code in it that could see your screen or your book. The only outbound call it makes without your say-so is the update and licence-revocation check at launch. Everything else is something you switched on: an end-of-day price download, a broker pull you trigger, the Live Desk price poll to the feed you picked as the desk's source — your own OpenAlgo bridge (in market hours also one price stream to that same machine), Upstox, or Angel One, which Vyuha signs in to from a one-time code derived from the TOTP secret you enrolled, at most once a day while Vyuha stays open, again after a relaunch, after Angel One's 5 AM IST session flush, or when you re-save the credentials, and again when you switch the selected account, including to or from All accounts — or, if you enabled them, the once-a-day auto-pull of your saved brokers at launch, the end-of-day Telegram digest, which sends your own recorded numbers to Telegram's servers, and — Pro, behind the same Telegram disclosure and a switch of their own — the Telegram stop/target messages, which ask your chosen source for open positions' prices about once a minute during market hours while Vyuha is open and send Telegram the symbol, the price it was checked at, the level you recorded, the time of the check in IST and the source's name, plus the account's name when you have more than one — never a quantity or a rupee figure. OpenAlgo is shaped so your broker credentials go into YOUR OpenAlgo instance and never into Vyuha.",
      "THE v3.6 CARDS. Alerts — Telegram sends the day's numbers from your own journal to a Telegram bot you create yourself: off by default, behind a disclosure that says plainly the content transits Telegram's servers. Since v4.7 the same card carries Stop / target alerts, part of Vyuha Pro and switched on separately behind that same disclosure (the Live Desk entry describes them); its one status line says why alerts are paused when they are, and the Pro line shows instead on a free licence. Expected capital goals records a ₹ or % target per capital bucket and measures progress against your own realised record — never a projection. Auto-pull saved brokers on launch (under Integrations) is a once-a-day opt-in that runs the same pull you would start by hand — anything the manual flow would stop and ask about still stops and asks.",
    ],
    keywords: ["settings", "capital", "rates", "theme", "default", "restore defaults", "licence", "integrations", "openalgo", "upstox", "analytics token", "angel one", "smartapi", "totp", "privacy", "security", "encryption", "credentials", "api key", "vault", "telemetry", "offline", "telegram", "alerts", "goals", "auto-pull"],
  },

  {
    href: "/help",
    title: "Help Desk",
    answers: "This screen — what every part of Vyuha does, searchable.",
    body: ["Every screen described with what it answers, what it refuses to do, and a direct link. Search by what you are trying to accomplish — 'stop loss', 'tax', 'delete'."],
    keywords: ["help", "guide", "documentation", "how to"],
  },
];

/**
 * ONE search over BOTH registries (v4.3 wave 2).
 *
 * The help desk grew a second kind of entry — the 40 option structures in
 * `lib/domain/options-help.ts`, which are not screens and deliberately carry no
 * href (a ghost href would fail the join against NAV_ITEMS above). Rather than
 * leave the desk and the palette to search two registries and merge them by
 * hand in two places, `searchHelp(query)` returns the TYPED UNION of both, in
 * one order: screens first, then structures.
 *
 * The two-argument form is unchanged — it is what the screen grid filters with,
 * and it still returns `HelpEntry[]`.
 */
export type HelpHit =
  | { kind: "screen"; entry: HelpEntry }
  | { kind: "options"; entry: OptionsHelpEntry };

/** Case-insensitive search across title, answers, body and keywords. */
export function searchHelp(query: string): HelpHit[];
export function searchHelp(entries: HelpEntry[], query: string): HelpEntry[];
export function searchHelp(a: HelpEntry[] | string, b?: string): HelpEntry[] | HelpHit[] {
  if (typeof a === "string") {
    return [
      ...searchScreens(HELP_ENTRIES, a).map((entry) => ({ kind: "screen", entry }) as const),
      ...searchOptionsHelp(OPTIONS_HELP, a).map((entry) => ({ kind: "options", entry }) as const),
    ];
  }
  return searchScreens(a, b ?? "");
}

function searchScreens(entries: HelpEntry[], query: string): HelpEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((e) =>
    [e.title, e.answers, ...e.body, ...e.keywords, ...(e.refusals ?? [])].some((s) => s.toLowerCase().includes(q)),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// HELP TOPICS (v4.6.0 W4, owner ruling H4) — the task-first layer.
//
// A topic is a HELP_ENTRIES entry joined with its HELP_TASKS record (the steps,
// the one trap, the related screens) from ./help-topics.ts, keyed by the SAME
// href. The join runs at module load and THROWS on a missing or an orphan
// href: a topic card for a screen that does not exist, or a screen whose card
// silently has no steps, is the drift this registry exists to make impossible.
// The entry's body and refusals are untouched — they render under "In detail".
// ─────────────────────────────────────────────────────────────────────────────

/** The task-first layer of a help topic (v4.6.0 W4, ruling H4). Keyed by the entry's href. */
export interface HelpTask {
  /** 3–5 imperative steps, each one sentence, ≤ 20 words. */
  steps: string[];
  /** The one thing that goes wrong on this screen, one or two sentences. */
  watchOut: string;
  /** hrefs of other HELP_ENTRIES (never ids); 0–4. */
  related: string[];
  /** File stem under public/help/<name>.webp — only for a top-level screen with stable demo content. */
  screenshot?: string;
}

export interface HelpTopic extends HelpEntry, HelpTask {
  /** `helpTopicId(href)` — the `/help#<id>` fragment that opens this topic. */
  id: string;
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * The URL-fragment id of a topic, derived from its href (PURE, deterministic).
 * `"/"` → `"topic-dashboard"`; `"/reports/edge-clinic?tab=setups"` →
 * `"topic-reports-edge-clinic-setups"`. Always `topic-` + `[a-z0-9-]`, so it can
 * never collide with an Options anchor (`options-<id>`).
 */
export function helpTopicId(href: string): string {
  const [pathPart, query = ""] = href.split("#")[0].split("?");
  const base = pathPart === "/" || pathPart === "" ? "dashboard" : slug(pathPart);
  const values = [...new URLSearchParams(query).values()].map(slug).filter(Boolean);
  return `topic-${[base, ...values].filter(Boolean).join("-")}`;
}

/**
 * Join entries with their task records. Throws naming the offending href(s) on
 * an entry with no record, or a record with no entry. Exported so the throw is
 * testable against a hand-built registry.
 */
export function joinHelpTopics(entries: readonly HelpEntry[], tasks: Readonly<Record<string, HelpTask>>): HelpTopic[] {
  const hrefs = new Set(entries.map((e) => e.href));
  const orphans = Object.keys(tasks).filter((h) => !hrefs.has(h));
  if (orphans.length) throw new Error(`help-content: HELP_TASKS names no help entry: ${orphans.join(", ")}`);
  const missing = entries.filter((e) => !tasks[e.href]).map((e) => e.href);
  if (missing.length) throw new Error(`help-content: help entry has no HELP_TASKS record: ${missing.join(", ")}`);
  return entries.map((e) => ({ ...e, ...tasks[e.href], id: helpTopicId(e.href) }));
}

/** Every help entry with its task layer, in HELP_ENTRIES order. */
export const HELP_TOPICS: HelpTopic[] = joinHelpTopics(HELP_ENTRIES, HELP_TASKS);

/** The two fields a "?" link needs — small enough to hand to every page header. */
export const HELP_TOPIC_LINKS: { href: string; id: string }[] = HELP_TOPICS.map((t) => ({ href: t.href, id: t.id }));

/**
 * Topics matching `query`: everything `searchHelp` matches on the entry
 * (title, answers, body, keywords, refusals) PLUS the task layer — a step or a
 * watch-out line. An empty query returns every topic.
 */
export function searchTopics(query: string, topics: readonly HelpTopic[] = HELP_TOPICS): HelpTopic[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...topics];
  const onEntry = new Set(searchScreens([...topics], q).map((e) => e.href));
  return topics.filter((t) => onEntry.has(t.href) || [...t.steps, t.watchOut].some((s) => s.toLowerCase().includes(q)));
}
