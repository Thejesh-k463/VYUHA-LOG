// WHAT VYUHA ASSUMED FOR YOU (v4.9.0 W1 B-FIRST, UX-05; owner ruling B5 "keep
// the ₹9,500 seed; findings in rupees; a 'What VYUHA assumed for you' card").
// PURE — no DB, no React (invariant 2).
//
// Lists every value the app SEEDED that the user has not changed, each with the
// seeded value in rupees / units, ONE plain sentence of what it changes, and
// where to change it. A value the user changed is not listed. The SEEDED side
// is never written here: the caller reads it from the seed itself
// (`seedRiskConfig` / `SEED_MARGIN_ROWS` in lib/db/seed-core.ts, the schema
// default of `settings.fy_start_month`), so no seeded number exists twice.
//
// "Unchanged" is "equal to the seeded value": a user who typed the same number
// back sees it listed, which says nothing false — it IS the value assumed.
// Not listed, on purpose: capital (blank is a real answer and the reports print
// "—" rather than invent a base — invariant 6, so nothing is assumed there) and
// compounding (`pnl_rolled_in` is accounting state the user drives, not a
// seeded choice).

export interface SeededValues {
  /** risk_config global per-trade cap, rupees (null = none seeded). */
  perTradeMaxLoss: number | null;
  /** settings.fy_start_month default, 1–12. */
  fyStartMonth: number;
  /** margin_config eq_mtf own-margin %, per broker. */
  mtfMarginPctByBroker: Record<string, number>;
}

export interface CurrentValues {
  perTradeMaxLoss: number | null;
  fyStartMonth: number;
  mtfMarginPctByBroker: Record<string, number>;
  /** Accounts as the user set them up: the broker, and the plan (null = the broker's default plan). */
  accounts: { name: string; broker: string | null; brokerPlan: string | null }[];
  /** Brokers whose charge_config sells more than one plan — only there is "default" a choice. */
  multiPlanBrokers: readonly string[];
}

export interface Assumption {
  id: string;
  label: string;
  /** The seeded value as printed: "₹9,500", "April", "25%". */
  value: string;
  /** One sentence: what this value changes. */
  effect: string;
  href: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Whole rupees, Indian grouping, no decimals (a cap is set in whole rupees). */
function rupees(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export const ASSUMPTIONS_COPY = {
  title: "What VYUHA assumed for you",
  lead: "These values came with the app and have not been changed. Each one shapes a number you see; change any of them where it is edited.",
  change: "Change",
} as const;

export function listAssumptions(seeded: SeededValues, current: CurrentValues): Assumption[] {
  const out: Assumption[] = [];

  if (seeded.perTradeMaxLoss != null && current.perTradeMaxLoss === seeded.perTradeMaxLoss) {
    out.push({
      id: "per-trade-cap",
      label: "Per-trade risk cap",
      value: rupees(seeded.perTradeMaxLoss),
      effect: "A trade with no stop of its own is measured in R against this amount, and the risk checks flag a trade that could lose more.",
      href: "/settings",
    });
  }

  if (current.fyStartMonth === seeded.fyStartMonth) {
    out.push({
      id: "fy-start",
      label: "Financial year starts",
      value: MONTHS[seeded.fyStartMonth - 1] ?? String(seeded.fyStartMonth),
      effect: "The tax heads and every yearly report group trades by this year.",
      href: "/settings",
    });
  }

  const brokersInUse = [...new Set(current.accounts.map((a) => a.broker).filter((b): b is string => !!b))].sort();
  for (const broker of brokersInUse) {
    const s = seeded.mtfMarginPctByBroker[broker];
    if (s == null || current.mtfMarginPctByBroker[broker] !== s) continue;
    out.push({
      id: `mtf-margin:${broker}`,
      label: `MTF own margin (${broker})`,
      value: `${s}%`,
      effect: "Your own cash in an MTF trade is estimated at this share of its value when the broker's file does not state it.",
      href: "/risk",
    });
  }

  for (const a of current.accounts) {
    if (!a.broker || a.brokerPlan != null || !current.multiPlanBrokers.includes(a.broker)) continue;
    out.push({
      id: `plan:${a.name}`,
      label: `Charges plan (${a.name})`,
      value: `${a.broker}'s default plan`,
      effect: "Every trade in this account is charged at this plan's rates.",
      href: "/settings",
    });
  }

  return out;
}
