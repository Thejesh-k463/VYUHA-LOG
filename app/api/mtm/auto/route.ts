import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { runAutoMtm } from "@/lib/jobs/auto-mtm";
import { isAutoMtmEnabled, runBhavcopyCatchup } from "@/lib/jobs/bhavcopy-catchup";
import { runFoMarks } from "@/lib/jobs/fo-bhavcopy";
import { runFoBan } from "@/lib/jobs/fo-ban";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";

/** Trigger an opt-in auto-MTM run (no-op unless enabled in Settings; at most
 *  once per bhavcopy date). Fired in the background on app open by
 *  AutoMtmRunner — never blocks anything, never throws to the client.
 *
 *  v4.6.0 W5 (Q51 A1): AFTER the day's top-up, and ONLY when the same toggle is
 *  on, the freshness catch-up fills up to ten missing past sessions at the
 *  backfill's pace. It is fired with `void` — the response never waits on it —
 *  and the shared progress envelope plus a process lock keep it to one run at
 *  a time (lib/jobs/bhavcopy-catchup.ts). */
export const POST = tenantRoute(async function POST() {
  const outcome = await runAutoMtm();
  if (outcome.ran) {
    for (const p of ["/", "/risk", "/equity", "/active", "/reports/performance", "/strategies"]) revalidatePath(p);
  }
  if (isAutoMtmEnabled()) {
    void runBhavcopyCatchup().catch(() => {
      /* offline, blocked, or refused — the envelope says which; never thrown to the client */
    });
  }
  // v4.9.0 W2 FE-02 / FE-03: the two opt-in NSE F&O downloads ride the same
  // background trigger. Each is a no-op unless its OWN switch is on AND the NSE
  // data disclosure is acknowledged (checked inside the job, server-side); both
  // run one after the other (the host sees one request at a time) and are fired
  // with `void` like the catch-up above: a hanging host (3 attempts x 30 s per
  // file) must never hold the runner's response.
  void (async () => {
    await runFoMarks().catch(() => null);
    await runFoBan().catch(() => null);
  })();
  // The body stays the auto-MTM outcome only (pinned: tests/seams-v42-fix4 S5a).
  return NextResponse.json({ ok: true, ...outcome });
});
