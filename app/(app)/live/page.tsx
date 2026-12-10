import { PageHeader } from "@/components/layout/page-header";
import { TrackerClient } from "@/components/live/tracker-client";
import { DESK_COPY } from "@/components/live/desk-copy";
import { loadLiveDesk } from "@/components/live/load-desk";
import { getEntitlement } from "@/lib/queries/license";
import { getRulebookToday } from "@/lib/queries/rulebook";
import { RulebookStrip } from "@/app/sessions/_components/rulebook-strip";
import { bindRequestTenant } from "@/lib/platform/storage/tenant-context";

/**
 * `/live` — the Live Desk tracker (v4.0).
 *
 * FORCE-DYNAMIC because it reads the journal: every DB-backed page in this app
 * is, and a cached open-position table is a wrong number on screen.
 *
 * NOT WRAPPED IN A WHOLE-PAGE GATE, deliberately (invariant 7, owner ruling
 * Q55). The tracker's own record — positions, mark, P&L — is free; R, risk at
 * stop, heat and the chart overlay are the Pro capability. `PRO_FEATURES`
 * carries `/live` as a `partial: true` row, and `tests/pro-gating.test.ts`
 * enforces both halves of that: the partial entry must read `getEntitlement`,
 * and it must not carry a page gate.
 *
 * THE ENTITLEMENT GOES TO THE LOADER, not just to the client. Passing it only
 * as a prop leaves every Pro figure computed on the server and shipped in the
 * RSC payload, where a locked chip on screen hides nothing at all.
 *
 * The loader lives in `components/live/load-desk.ts` — see its header for why
 * it is not (yet) in `lib/queries/`.
 */
export const dynamic = "force-dynamic";

export default async function LiveDeskPage() {
  await bindRequestTenant();
  const pro = getEntitlement().pro;
  const data = await loadLiveDesk({ pro });

  return (
    <>
      <PageHeader title={DESK_COPY.title} description={DESK_COPY.description} />
      {/* v4.9.0 FE-11: today's rulebook — a server-rendered slot; components/live/* and the free-wire payload are untouched. */}
      <div className="px-6 pt-4">
        <RulebookStrip result={getRulebookToday()} />
      </div>
      <TrackerClient data={data} pro={pro} />
    </>
  );
}
