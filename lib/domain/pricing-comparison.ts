// PRICING COMPARISON — competitor facts for the /pricing page (PURE; its only
// import is lib/domain/pricing.ts, which is itself pure and browser-safe).
//
// Every cell below was read from the named product's public pages on
// COMPARISON_AS_OF (2026-08-15) or from third-party 2026 reviews where the
// official page was unreachable — those rows are flagged `thirdParty` and the
// UI must render the flag. Cells that could not be verified say "Not stated";
// nothing here is a guess dressed as a fact, and nothing is an outcome claim
// (no "trade better", no performance language — SEBI posture, see
// docs/owner/MONETIZATION_PLAN.md §5).
//
// ₹ conversions use ~₹88/USD and are deliberately labelled approximate.
//
// Vyuha's OWN cells are DERIVED from lib/domain/pricing.ts (pure, browser-safe,
// the single source of truth) — never typed here. A hand-typed copy of the old
// annual price survived the 2026-08-31 reprice on this row and on five other
// surfaces; tests/price-surfaces.test.ts now scans prose for the same drift.
// Owner approved this table for shipping on 2026-08-15 (full seven-product
// version, cheap Indian competitors INCLUDED — hiding them would be the
// dishonesty the product positions against).

import { formatInr, priceLabel, skuById } from "./pricing";
import { brokersWithNativeParser } from "@/lib/import/registry-meta";

/** The date every competitor cell was last read from its source. */
export const COMPARISON_AS_OF = "2026-08-15";

export interface CompetitorRow {
  name: string;
  market: "Global" | "India";
  model: string;
  /** Cheapest paid tier, ₹/yr equivalent, as display text (approx conversions stay approximate). */
  cheapestPaid: string;
  dataLocation: string;
  indianBrokers: string;
  chargesEngine: string;
  limits: string;
  /** Pricing sourced from third-party 2026 reviews (official page unreachable) — rendered as †. */
  thirdParty?: true;
}

export const COMPETITORS: readonly CompetitorRow[] = [
  {
    name: "TradeZella",
    market: "Global",
    model: "Subscription",
    cheapestPaid: "≈ ₹27,700/yr",
    dataLocation: "Web-hosted",
    indianBrokers: "Zerodha listed as coming soon; CSV upload",
    chargesEngine: "Not stated",
    limits: "1 account on base tier",
  },
  {
    name: "Edgewonk",
    market: "Global",
    model: "Subscription",
    cheapestPaid: "≈ ₹17,300/yr",
    dataLocation: "Web-hosted",
    indianBrokers: "Not stated",
    chargesEngine: "Not stated",
    limits: "Unlimited trades",
  },
  {
    name: "TraderSync",
    market: "Global",
    model: "Subscription",
    cheapestPaid: "≈ ₹15,800/yr",
    dataLocation: "Web-hosted",
    indianBrokers: "Not stated",
    chargesEngine: "Not stated",
    limits: "Feature caps per tier",
    thirdParty: true,
  },
  {
    name: "Tradervue",
    market: "Global",
    model: "Subscription",
    cheapestPaid: "≈ ₹31,600/yr",
    dataLocation: "Web-hosted",
    indianBrokers: "Not stated",
    chargesEngine: "Not stated",
    limits: "Limited free tier (stocks/ETFs)",
    thirdParty: true,
  },
  {
    name: "TradesViz",
    market: "Global",
    model: "Subscription",
    cheapestPaid: "₹12,600/yr (their own ₹ price)",
    dataLocation: "Web-hosted",
    indianBrokers: "Yes — Zerodha and others",
    chargesEngine: "Not stated",
    limits: "Free: 3,000 executions/mo, stocks only",
  },
  {
    // v4.9.0 W0 LB-13 (owner ruling 2026-11-20 (2)): refreshed from their own
    // page (onetradejournal.com/best-trading-journal-india, checked 11 Oct 2026):
    // "₹499/mo or ₹3,999/year", "There is no broker sync or CSV import". The
    // 15 Aug row (₹1,999–2,499/yr, 5 brokers, parses charges) was contradicted.
    name: "OneTradeJournal",
    market: "India",
    model: "Freemium subscription",
    cheapestPaid: "₹3,999/yr (or ₹499/mo)",
    dataLocation: "Web-hosted",
    indianBrokers: "No — manual entry, no broker sync or CSV import",
    chargesEngine: "Estimates charges",
    limits: "Not stated",
  },
  {
    name: "TradeDiary",
    market: "India",
    model: "Freemium subscription",
    cheapestPaid: "₹999/yr",
    dataLocation: "Web-hosted",
    indianBrokers: "Yes — 4 brokers",
    chargesEngine: "Not stated",
    limits: "Free: 10 trades/mo",
  },
];

const ANNUAL = priceLabel(skuById("annual"));
const LIFETIME = priceLabel(skuById("lifetime"));
// Monthly (owner ruling 2026-09-18) is an INTRODUCTORY price, so its cell
// carries the month-two price too — a comparison table that quoted ₹999
// against competitors' full rates would be the overstatement this file exists
// to avoid.
const MONTHLY = priceLabel(skuById("monthly"));
const MONTHLY_THEN = formatInr(skuById("monthly").thenInr!);

/** Vyuha's own row, phrased in the same vocabulary as the competitor cells. */
export const VYUHA_ROW = {
  name: "Vyuha",
  model: `Monthly ${MONTHLY} first month then ${MONTHLY_THEN}/mo · Annual ${ANNUAL} · Lifetime ${LIFETIME} once`,
  cheapestPaid: `${MONTHLY} first month (then ${MONTHLY_THEN}/mo) · ${ANNUAL} — or ${LIFETIME} ever`,
  dataLocation: "Your own PC with Vyuha Desktop; a web platform is in development",
  // The broker count is the import registry's (v4.6.0 audit DC-1: it read "6"
  // while the registry held 8). The API-pull count is pinned against the pull
  // route by tests/positioning-copy.test.ts, which the registry cannot state.
  indianBrokers: `${brokersWithNativeParser().length} brokers auto-detected + column mapper + 4 broker-API pulls`,
  chargesEngine: "Computes STT/CTT, stamp duty, GST, exchange & SEBI charges from configurable rates",
  limits: "Core journal never gated — no trade or account caps",
} as const;

/**
 * Why Vyuha, without outcome claims: every line is architecture or arithmetic,
 * verifiable by reading the product, never a promise about trading results.
 */
export const WHY_VYUHA: readonly { claim: string; detail: string }[] = [
  {
    claim: "Three-year cost is a subtraction, not a subscription",
    detail:
      `Lifetime is ${LIFETIME} once. Three years of the global journals above runs ≈ ₹47,000–95,000 at their current prices.`,
  },
  {
    claim: "Your data lives on your machine",
    detail:
      "There is no Vyuha server to send it to. Every product in this table is a web app with a login; Vyuha is a desktop app with a file.",
  },
  {
    claim: "The only lifetime licence in the table",
    detail: "Every competitor listed is subscription-only. Vyuha is the one product here you can stop paying for and keep.",
  },
  {
    claim: "Indian statutory charges are computed, not copied",
    detail:
      "STT/CTT, stamp duty, GST, exchange and SEBI charges from a broker × plan × segment × exchange rate table — exchange and SEBI charges within ₹0.02 of a real 92-row Dhan report (STT and stamp duty still read higher — stated, not hidden). None above states an independent charges engine; parsing the charges a broker already reported is not computing them.",
  },
  {
    claim: "The core journal is never metered",
    detail:
      "Recording trades, every importer, backups — free forever, no monthly trade cap, no account cap. Free tiers above meter trades, executions or accounts.",
  },
  {
    claim: "Works with no internet at all",
    detail: "Journal on a train, in a dealing room, anywhere — the app never needs a connection to record or analyse.",
  },
];
