import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { closePosition } from "@/lib/import/commit";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";

/** Close an open position at an exit price → realised P&L (feeds dashboards & capital). */
export const POST = tenantRoute(async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const id = Number(body?.tradeId);
  const exitPrice = Number(body?.exitPrice);
  if (!Number.isFinite(id) || !Number.isFinite(exitPrice) || exitPrice <= 0) {
    return NextResponse.json({ ok: false, message: "Valid exit price required." }, { status: 400 });
  }
  const res = closePosition(id, exitPrice, body?.exitDate ?? null);
  if (res.ok) {
    for (const p of ["/risk", "/equity", "/active", "/", "/trades"]) revalidatePath(p);
  }
  // R2-DQ N11 — a staged position is closed on its own ladder, never here.
  return NextResponse.json(res, res.code === "STAGED" ? { status: 409 } : undefined);
});
