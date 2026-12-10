import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { settings as settingsTable } from "@/lib/db/schema";
import { recordAudit } from "@/lib/audit";
import { isNseDataAckCurrent, NSE_DATA_DISCLOSURE } from "@/lib/domain/nse-data-disclosure";
import { lastNseDataRuns } from "@/lib/jobs/fo-bhavcopy";
import { runNseDataAfterEnable } from "@/lib/jobs/fo-ban";
import { getNewestFoMarksDate } from "@/lib/queries/fo-marks";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";
// The GET reads the database and process state: never prerendered.
export const dynamic = "force-dynamic";

/**
 * v4.9.0 W2 FE-02/FE-03 — the two NSE F&O switches (Settings → NSE F&O data).
 * A route handler + client fetch + router.refresh(), never a server action
 * (AGENTS.md conventions). Body: { foMarksEnabled, foBanEnabled, acknowledge? }.
 *
 * Switching EITHER on needs the CURRENT disclosure acknowledged — stored, or
 * acknowledged in this very request (`acknowledge: true` records the current
 * version). Refused server-side; the card's checkbox is a convenience, not the
 * gate. Switching off never needs anything and deletes nothing already stored.
 */
export const POST = tenantRoute(async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.foMarksEnabled !== "boolean" || typeof body.foBanEnabled !== "boolean") {
    return NextResponse.json({ ok: false, message: "Bad request" }, { status: 400 });
  }
  const s = db
    .select({ id: settingsTable.id, ack: settingsTable.nseDataAckVersion, marks: settingsTable.foMarksEnabled, ban: settingsTable.foBanEnabled })
    .from(settingsTable)
    .get();
  if (!s) return NextResponse.json({ ok: false, message: "No settings row." }, { status: 500 });
  const ack = body.acknowledge === true ? NSE_DATA_DISCLOSURE.version : s.ack;
  if ((body.foMarksEnabled || body.foBanEnabled) && !isNseDataAckCurrent(ack)) {
    return NextResponse.json({ ok: false, message: "Read and accept what each switch downloads first." }, { status: 400 });
  }
  db.update(settingsTable)
    .set({ foMarksEnabled: body.foMarksEnabled, foBanEnabled: body.foBanEnabled, nseDataAckVersion: ack ?? null })
    .where(eq(settingsTable.id, s.id))
    .run();
  recordAudit({
    entity: "settings",
    action: "update",
    summary: `NSE F&O data: marks ${body.foMarksEnabled ? "on" : "off"}, ban list ${body.foBanEnabled ? "on" : "off"}${
      body.acknowledge === true ? ` (disclosure v${NSE_DATA_DISCLOSURE.version} accepted)` : ""
    }`,
  });
  revalidatePath("/settings");
  // UB-F4 (fix lane FX-MKT): a switch turned ON by THIS save runs its job once,
  // now — otherwise nothing downloads until the dashboard's runner fires at the
  // next launch, and a window left open never sees "once each trading evening".
  // Fired with `void`, exactly like app/api/mtm/auto: the save never waits on NSE.
  const on = { marks: body.foMarksEnabled && !s.marks, ban: body.foBanEnabled && !s.ban };
  const started = [...(on.marks ? ["marks"] : []), ...(on.ban ? ["ban"] : [])];
  if (started.length) void runNseDataAfterEnable(on);
  return NextResponse.json({ ok: true, message: started.length ? "Saved — the first download has started." : "Saved.", started });
});

/**
 * The card's status line (UB-F4 + design review D6): the newest STORED F&O
 * marks session (not the job's stamp) and each job's last outcome in this
 * server process. Market data and job state — nothing account-scoped.
 */
export const GET = tenantRoute(async function GET() {
  return NextResponse.json({ ok: true, newestFoMarksDate: getNewestFoMarksDate(), runs: lastNseDataRuns() });
});
