import "server-only";
import { filterDashRows, type DashboardFilters } from "@/lib/analytics/dashboard-aggregate";
import { kpiEvidence, type KpiEvidenceSet } from "@/lib/analytics/evidence";
import { getDashboardTrades } from "@/lib/queries/trades";
import { getClinicCard } from "@/lib/queries/edge-clinic";

/**
 * v4.9.0 W2 FE-07 — the two extra props the dashboard's KPI band reads, split on
 * the SERVER like /lenses:
 *  * `evidence` — PRO. Computed over the SAME filtered, scoped rows as
 *    `aggregate.kpis` (`filterDashRows` over `getDashboardTrades()`, the
 *    aggregate's own read, invariant 8). Null on the free wire, so the payload
 *    carries no interval at all (tests/dashboard-insight-wire.test.ts).
 *  * `clinicStillNeeded` — the Edge Clinic's whole-book "trades still needed",
 *    its FREE teaser (owner ruling 2026-10-03 (d)), read from the cache and
 *    never recomputed here; null when the Clinic states none.
 * Kept out of app/page.tsx because a page module may export only its page and
 * segment config.
 */
export function dashboardInsight(
  filters: DashboardFilters,
  pro: boolean,
): { evidence: KpiEvidenceSet | null; clinicStillNeeded: number | null } {
  const evidence = pro ? kpiEvidence(filterDashRows(getDashboardTrades(), filters)) : null;
  const still = getClinicCard().teaser?.tradesStillNeeded ?? null;
  return { evidence, clinicStillNeeded: still != null && still > 0 ? still : null };
}
