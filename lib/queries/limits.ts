import { todayIstIso } from "@/lib/domain/trading-day";
import "server-only";
import { db } from "@/lib/db";
import { riskConfig } from "@/lib/db/schema";
import { getTrades } from "@/lib/queries/trades";
import { getBucketCapital } from "@/lib/queries/bucket-capital";
import { getRealisedRows } from "@/lib/queries/realised-rows";
import { entryDateOf, entryLegOf, exitDateOf } from "@/lib/domain/side";
import { SEGMENT_BUCKET, type Segment } from "@/lib/domain/constants";
import { resolvePerTradeCap, type RiskRules, type PortfolioState } from "@/lib/risk/limits";

type RiskConfigRow = typeof riskConfig.$inferSelect;

/**
 * Resolve the effective rule set for a bucket+segment by overlaying, per field,
 * the most specific configured value: global < bucket < segment. A null at a more
 * specific scope does NOT clear a broader value (it just doesn't override).
 */
export function resolveRules(bucket: string, segment: string): RiskRules {
  const rows = db.select().from(riskConfig).all();
  const pick = (scope: string, key: string) => rows.find((r) => r.scope === scope && r.key === key);
  const layers: (RiskConfigRow | undefined)[] = [
    pick("global", ""),
    bucket ? pick("bucket", bucket) : undefined,
    segment ? pick("segment", segment) : undefined,
  ];

  const field = <K extends keyof RiskConfigRow>(k: K): RiskConfigRow[K] | null => {
    let v: RiskConfigRow[K] | null = null;
    for (const layer of layers) {
      if (layer && layer[k] != null) v = layer[k];
    }
    return v;
  };

  return {
    // D1 (v4.4.0): the cap through THE resolver, so a breach check and the R
    // an import stores measure against the same number (the legacy seed
    // literal on a bucket/segment row inherits — lib/risk/limits.ts).
    perTradeMaxLoss: resolvePerTradeCap(rows, bucket, segment),
    dailyLossStop: field("dailyLossStop") as number | null,
    maxOpen: field("maxOpen") as number | null,
    maxTradesDay: field("maxTradesDay") as number | null,
    concentrationPct: field("concentrationPct") as number | null,
  };
}

/**
 * The per-trade cap for one bucket + segment, read now — the figure the manual
 * form states ("from SL, else your ₹X cap") and the save stores, through the
 * one resolver. Null = no cap configured, and then no R (invariant 6).
 */
export function getPerTradeCap(bucket: string, segment: string): number | null {
  return resolvePerTradeCap(db.select().from(riskConfig).all(), bucket, segment);
}

/** Capital for a bucket scope ("" / "all" → both buckets combined).
 *  0 means NOT CONFIGURED (a clean install seeds exactly that) — never a
 *  stand-in number. The old ₹13L/₹4L fallbacks made the concentration check
 *  compute a % of fictional capital on every fresh install (invariant 6);
 *  `evaluateLimits` now reports that rule as "skipped" instead.
 *
 *  ACCOUNT-FIRST (v3.7): `getPortfolioState` counts the SELECTED account's open
 *  positions, so the concentration limit must divide by that account's capital —
 *  the global settings row let a small account inherit a large one's headroom
 *  and pass a check it should have failed. Imported from ./bucket-capital, not
 *  ./capital, so the pre-trade path does not inherit the ipos import graph. */
function bucketCapital(bucket: string): number {
  const cap = getBucketCapital();
  if (bucket === "equity") return cap.equityCapital;
  if (bucket === "active") return cap.activeCapital;
  return cap.totalCapital;
}

/**
 * Live portfolio state for the pre-trade check, scoped to the order's bucket.
 * @param bucket  equity | active | "" (all)
 * @param symbol  canonical symbol of the prospective order
 * @param today   ISO date (defaults to now)
 */
export function getPortfolioState(bucket: string, symbol: string, today = todayIstIso()): PortfolioState {
  const all = getTrades();
  const inBucket = bucket ? all.filter((t) => t.bucket === bucket) : all;
  const sym = symbol.trim().toUpperCase();

  const open = inBucket.filter((t) => t.isOpen);
  const openCount = open.length;

  // v4.9.0 FX-UI-b (D5, UB-F1) — SIDE-AWARE, the rule session-review uses:
  // a trade is "today's" when it OPENED today (a short opens on its sale), so
  // closing yesterday's position is not a new trade.
  const tradesToday = inBucket.filter((t) => entryDateOf(t) === today).length;

  // Realised today = the realised rows (P&L basis) CLOSED today (a short closes
  // on its buy-back), so a short covered today at a loss and a partial exit of a
  // still-open staged ladder both count; `!isOpen && sellDate` missed both.
  const netToday = getRealisedRows(inBucket, "average")
    .filter((r) => exitDateOf(r) === today)
    .reduce((s, r) => s + r.netPnl, 0);
  const realisedLossToday = netToday < 0 ? -netToday : 0;

  // Open quantity × the ENTRY side's price (an open short is its sale), never
  // qty 0 for a short.
  const existingSymbolValue = open
    .filter((t) => t.symbol.toUpperCase() === sym || t.tradingsymbol.toUpperCase() === sym)
    .reduce((s, t) => s + Math.abs(t.buyQty - t.sellQty) * entryLegOf(t).price, 0);

  return {
    capital: bucketCapital(bucket),
    openCount,
    tradesToday,
    realisedLossToday: Math.round(realisedLossToday * 100) / 100,
    existingSymbolValue: Math.round(existingSymbolValue * 100) / 100,
  };
}

/** Best-effort bucket for a segment when the caller didn't classify one. */
export function bucketForSegment(segment: string): string {
  return SEGMENT_BUCKET[segment as Segment] ?? "";
}
