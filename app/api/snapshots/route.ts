import { NextResponse } from "next/server";
import { listSnapshots, snapshotKind } from "@/lib/queries/snapshots";
import { restoreSnapshot, runSnapshotJob, snapshotsDir } from "@/lib/jobs/snapshots";
import { CROSS_ORIGIN_MESSAGE, isSameOrigin } from "@/app/api/atlas/origin";

/**
 * FE-14 rolling verified snapshots (v4.9.0 W3, B-SNAP).
 *
 * `GET`  — the catalogue (directory listing + sidecars; lib/queries/snapshots).
 * `POST {action:"auto"}`    — the once-a-day run, fired by <SnapshotRunner>;
 *                             a no-op when today's IST daily exists.
 * `POST {action:"take"}`    — the card's "Take now" (re-takes today's daily).
 * `POST {action:"restore", name}` — pre-restore snapshot, then restore.
 *
 * Local only, no egress. Every POST writes (a file, or the whole journal), so
 * the same-origin check is not optional.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(listSnapshots(snapshotsDir()));
}

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ ok: false, message: CROSS_ORIGIN_MESSAGE }, { status: 403 });
  let body: { action?: unknown; name?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "Expected a JSON body." }, { status: 400 });
  }
  if (body.action === "auto" || body.action === "take") {
    const r = await runSnapshotJob({ force: body.action === "take" });
    return NextResponse.json(r, { status: r.ok ? 200 : 500 });
  }
  if (body.action === "restore") {
    const name = typeof body.name === "string" ? body.name : "";
    if (!snapshotKind(name)) return NextResponse.json({ ok: false, message: "Not a snapshot name." }, { status: 400 });
    const r = await restoreSnapshot(name);
    return NextResponse.json(r, { status: r.ok ? 200 : 409 });
  }
  return NextResponse.json({ ok: false, message: "Unknown action." }, { status: 400 });
}
