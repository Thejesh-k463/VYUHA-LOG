import { todayIstIso } from "@/lib/domain/trading-day";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { DashboardClient } from "@/components/dashboard/dashboard-client";
import { AutoMtmRunner } from "@/components/system/auto-mtm-runner";
import { TelegramRunner } from "@/components/system/telegram-runner";
import { AutoPullRunner } from "@/components/system/auto-pull-runner";
import { BreachBanner } from "@/components/risk/breach-banner";
import { ReviewOpenCard } from "@/components/review/review-open-card";
import { GettingStartedStrip, GettingStartedPill, FirstReadCard } from "@/components/dashboard/getting-started-strip";
import { getFirstRead, firstReadSeen } from "@/lib/queries/first-read";
import { getGettingStartedFacts } from "@/lib/queries/getting-started";
import { SectionArrangeProvider } from "@/components/layout/section-stack";
import { RearrangeControls } from "@/components/layout/rearrange-controls";
import { scanBreachesForSelectedAccount } from "@/lib/jobs/auto-mtm";
import { getSelectedAccountId } from "@/lib/queries/accounts";
import { mountsClientRunners } from "@/lib/platform/scheduler/port";
import { getDashboardTrades, getDashboardAggregate } from "@/lib/queries/trades";
import { parseDashboardFilters } from "@/lib/analytics/dashboard-aggregate";
import { getEntitlement } from "@/lib/queries/license";
import { dashboardInsight } from "@/components/dashboard/dashboard-insight";
import { getSettings, getGlobalRisk } from "@/lib/queries/settings";
import { getBucketCapital } from "@/lib/queries/bucket-capital";
import { getGoalView, getAggregateGoalProgress } from "@/lib/queries/goals";
import { goalProgress } from "@/lib/analytics/goal";
import { dailyPnl } from "@/lib/analytics/metrics";
import { inrCompact } from "@/lib/format";
import { asWorkspace, defaultBucket, type Workspace } from "@/lib/domain/workspace";
import { bindRequestTenant } from "@/lib/platform/storage/tenant-context";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The cockpit's figures. v4.7.0 C0 (LEDGER L-51 / D-16): the page used to hand
 * DashboardClient EVERY `DashTrade` row (13.1 MB of HTML on the 25,001-row perf
 * book) so the browser could filter and total them. The filters are search
 * params now and the maths runs here, once, over the same read; the client
 * receives `DashboardAggregate` — bounded by days, months and groups, never by
 * the trade count. Async only for `searchParams`, and kept a CHILD so the page
 * itself stays a synchronous element tree (tests walk it for the banner).
 */
async function DashboardFigures({
  searchParams,
  workspace,
  monthlyBase,
  monthlyStretch,
}: {
  searchParams?: Promise<SearchParams>;
  workspace: Workspace;
  monthlyBase: number | null;
  monthlyStretch: number | null;
}) {
  const sp = (await searchParams) ?? {};
  const filters = parseDashboardFilters(sp, defaultBucket(workspace));
  const aggregate = getDashboardAggregate(filters);
  return (
    <DashboardClient
      workspace={workspace}
      aggregate={aggregate}
      {...dashboardInsight(filters, getEntitlement().pro)}
      monthlyBase={monthlyBase}
      monthlyStretch={monthlyStretch}
    />
  );
}

export default async function DashboardPage({ searchParams }: { searchParams?: Promise<SearchParams> } = {}) {
  await bindRequestTenant();
  const runners = mountsClientRunners();
  const settings = getSettings();
  const risk = getGlobalRisk();
  // The 13 DashTrade fields are selected in SQL (getDashboardTrades) instead
  // of fetching all 74 columns and projecting here — same rows, same order,
  // same values, ~4× less row-mapping work at 25k trades (perf sweep 2026-08-29).
  // Server-side only since v4.7.0 C0: the header count and the goal badge read
  // it here, and DashboardFigures aggregates the same cached read.
  const dash = getDashboardTrades();

  // ACCOUNT-FIRST (v3.7): the "Total ₹XL" tile read the GLOBAL settings row
  // while the goal badge three lines below already resolved per-account — the
  // same header could show account A's capital next to account B's goal.
  const bucketCapital = getBucketCapital();
  const total = bucketCapital.totalCapital;

  // Compact goal badge (v3.6) — renders ONLY when a goal exists. One goal is
  // summarised (total bucket preferred); the full read lives on /reports/
  // performance. Maths runs on the dash projection already loaded.
  const goalView = getGoalView();
  const goal = goalView.goals.find((g) => g.bucket === "total") ?? goalView.goals[0];
  let goalBadge: string | null = null;
  if (goal) {
    const today = todayIstIso();
    const bc = bucketCapital; // same resolution as the "Total" tile above
    const cap = goal.bucket === "equity" ? bc.equityCapital : goal.bucket === "active" ? bc.activeCapital : bc.totalCapital;
    const rel = goal.bucket === "total" ? dash : dash.filter((t) => t.bucket === goal.bucket);
    const realised = [...dailyPnl(rel).entries()].map(([date, net]) => ({ date, net }));
    // All-accounts view: the honest aggregate is the SUM of each account's own
    // frozen-baseline walk (getAggregateGoalProgress) — walking the blended
    // series from the earliest baseline double-counts pre-baseline profit and
    // lets goal-less accounts inflate the numerator.
    const gp = goalView.aggregate
      ? (getAggregateGoalProgress(today).get(goal.bucket) ??
        goalProgress(goal, { currentCapital: null, realised: [], today }))
      : goalProgress(goal, {
          currentCapital: cap > 0 ? cap : null,
          realised,
          today,
        });
    const label = goal.bucket === "active" ? "F&O" : goal.bucket === "equity" ? "equity" : "";
    goalBadge = gp.measurable
      ? gp.status === "achieved"
        ? `Goal met ${label}`.trim()
        : `Goal ${gp.progressPct != null ? `${Math.round(gp.progressPct)}%` : inrCompact(gp.targetLevel ?? 0)} ${label}`.trim()
      : null; // unmeasurable: the performance page explains; a badge can't say "—" honestly
  }

  // The cockpit's cards are user-movable (DashboardClient's SectionStack,
  // PAGE_SECTIONS.dashboard); the runners, the breach banner and the review
  // nag stay pinned above them — a warning that can be dragged below the fold
  // is a warning that was not given. No Rearrange on an empty book: the
  // first-run branch renders no cards to move.
  // v4.9.0 W1 B-FIRST (W1-REVISE (d)) — ONE of three: the getting-started
  // strip while the selected book holds no trade; the First read (realised
  // P&L by tax head, read live, shown once) once it does; then a header pill.
  // A book with trades but nothing realised yet goes straight to the pill.
  const facts = getGettingStartedFacts();
  const firstRead = facts.trades > 0 && !firstReadSeen() ? getFirstRead() : null;
  const pick: "strip" | "first-read" | "pill" =
    facts.trades === 0 ? "strip" : firstRead && firstRead.kind !== "none" ? "first-read" : "pill";

  return (
    <SectionArrangeProvider page="dashboard">
      <PageHeader
        title="Dashboard"
        description="Combined cockpit — P&L, risk and edge across both buckets."
        actions={
          <div className="flex items-center gap-2">
            {pick === "pill" && <GettingStartedPill facts={facts} />}
            {goalBadge && <Badge variant="secondary">{goalBadge}</Badge>}
            <Badge variant="secondary">Total ₹{(total / 100000).toFixed(1)}L</Badge>
            <Badge variant="secondary">{dash.length} trades</Badge>
            {dash.length > 0 && <RearrangeControls page="dashboard" />}
          </div>
        }
      />
      <div className="space-y-5 p-6">
        {/* v5.0 W3a (D-SCHED): desktop only — on web the server tick runs these jobs (auto-pull never: D48). */}
        {runners && <AutoMtmRunner />}
        {runners && <TelegramRunner />}
        {runners && <AutoPullRunner />}
        {/* U-2: the banner is told WHOSE breaches these are — the same
            selection that scoped the scan — so its opt-in desktop notification
            keeps one record per account and an account switch re-announces
            nothing. `getSelectedAccountId()` is React-cached, so this is the
            same read, not a second one that could disagree. */}
        <BreachBanner breaches={scanBreachesForSelectedAccount()} accountId={getSelectedAccountId()} />
        <ReviewOpenCard />
        {/* v4.6.0 W4 (row 9.5; six steps since v4.9.0 B-2): the first steps, above the movable sections
            and below every warning. Facts are read here, scoped (invariant 8). */}
        {pick === "strip" && <GettingStartedStrip facts={facts} />}
        {pick === "first-read" && firstRead && firstRead.kind !== "none" && <FirstReadCard view={firstRead} />}
        <DashboardFigures
          searchParams={searchParams}
          workspace={asWorkspace(settings?.workspace)}
          monthlyBase={risk?.monthlyTargetBase ?? null}
          monthlyStretch={risk?.monthlyTargetStretch ?? null}
        />
      </div>
    </SectionArrangeProvider>
  );
}
