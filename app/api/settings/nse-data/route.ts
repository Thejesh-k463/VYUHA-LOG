import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { settings as settingsTable } from "@/lib/db/schema";
import { recordAudit } from "@/lib/audit";
import { isNseDataAckCurrent, NSE_DATA_DISCLOSURE } from "@/lib/domain/nse-data-disclosure";

export const runtime = "nodejs";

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
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.foMarksEnabled !== "boolean" || typeof body.foBanEnabled !== "boolean") {
    return NextResponse.json({ ok: false, message: "Bad request" }, { status: 400 });
  }
  const s = db.select({ id: settingsTable.id, ack: settingsTable.nseDataAckVersion }).from(settingsTable).get();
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
  return NextResponse.json({ ok: true, message: "Saved." });
}
