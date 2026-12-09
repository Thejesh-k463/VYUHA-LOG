import "server-only";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/lib/db";
import { marginConfig, settings } from "@/lib/db/schema";
import { seedRiskConfig, SEED_MARGIN_ROWS } from "@/lib/db/seed-core";
import { getAccounts } from "@/lib/queries/accounts";
import { getGlobalRisk, getSettings } from "@/lib/queries/settings";
import { brokerPlanOptions } from "@/lib/queries/broker-plan";
import { ASSUMPTIONS_COPY as C, listAssumptions, type CurrentValues, type SeededValues } from "@/lib/domain/assumptions";

/**
 * v4.9.0 W1 B-FIRST (UX-05, owner ruling B5) — "What VYUHA assumed for you":
 * the seeded values the user has not changed, at the top of /settings, gone
 * when there are none. Every SEEDED number is read from the seed itself, never
 * restated here (lib/domain/assumptions.ts says why each item is or is not on
 * the list).
 */

/** The global risk row the seed would insert — read by running the seed's own
 *  row list against a recorder instead of the database. */
function seededGlobalCap(): number | null {
  const rows: { scope?: string; perTradeMaxLoss?: number | null }[] = [];
  const recorder = {
    insert: () => ({
      values: (row: { scope?: string; perTradeMaxLoss?: number | null }) => {
        rows.push(row);
        return { onConflictDoNothing: () => ({ run: () => ({ changes: 0 }) }) };
      },
    }),
  };
  seedRiskConfig(recorder as unknown as Parameters<typeof seedRiskConfig>[0]);
  return rows.find((r) => r.scope === "global")?.perTradeMaxLoss ?? null;
}

export function readSeededValues(): SeededValues {
  return {
    perTradeMaxLoss: seededGlobalCap(),
    fyStartMonth: Number((settings.fyStartMonth as unknown as { default: unknown }).default),
    mtfMarginPctByBroker: Object.fromEntries(SEED_MARGIN_ROWS.filter((r) => r.segment === "eq_mtf").map((r) => [r.broker, r.marginPct])),
  };
}

export function readCurrentValues(): CurrentValues {
  const mtf = db.select({ broker: marginConfig.broker, pct: marginConfig.marginPct }).from(marginConfig).where(eq(marginConfig.segment, "eq_mtf")).all();
  return {
    perTradeMaxLoss: getGlobalRisk()?.perTradeMaxLoss ?? null,
    fyStartMonth: getSettings()?.fyStartMonth ?? Number.NaN,
    mtfMarginPctByBroker: Object.fromEntries(mtf.map((r) => [r.broker, r.pct])),
    accounts: getAccounts()
      .filter((a) => !a.archived)
      .map((a) => ({ name: a.name, broker: a.broker, brokerPlan: a.brokerPlan })),
    multiPlanBrokers: Object.keys(brokerPlanOptions()),
  };
}

export function AssumptionsCard() {
  const items = listAssumptions(readSeededValues(), readCurrentValues());
  if (items.length === 0) return null;
  return (
    <div className="px-6 pt-6">
      <Card data-testid="assumptions-card">
        <CardHeader>
          <CardTitle>{C.title}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-xs text-muted-foreground">{C.lead}</p>
          <ul className="space-y-2">
            {items.map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{a.label}</span>
                <span className="num">{a.value}</span>
                <span className="text-xs text-muted-foreground">{a.effect}</span>
                <Link href={a.href} className="text-xs text-accent underline-offset-2 hover:underline">{C.change}</Link>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
