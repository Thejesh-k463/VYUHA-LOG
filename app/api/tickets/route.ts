import { NextResponse } from "next/server";
import { getSelectedAccountId } from "@/lib/queries/accounts";
import { todayIstIso } from "@/lib/domain/trading-day";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  cancelTicket,
  createTicket,
  gradeTicket,
  linkTicket,
  listTicketViews,
  runTicketMatcher,
  setGradeNote,
  setThesis,
  THESIS_GRADES,
  unlinkTicket,
} from "@/lib/queries/trade-tickets";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The ticket list for the selected account (All accounts: every account, writes refused). */
export const GET = tenantRoute(async function GET() {
  const today = todayIstIso();
  return NextResponse.json({ ok: true, today, allView: getSelectedAccountId() === 0, tickets: listTicketViews(today) });
});

/**
 * Trade Ticket writes (v4.9.0 W2, FE-01). The decisions live in
 * lib/queries/trade-tickets.ts; this route parses, calls and revalidates.
 * Clients use fetch + router.refresh() (never a server action — recorded
 * convention). Refused under All accounts (403, matching /api/goals).
 * There is NO "edit levels" action: a ticket's levels are immutable.
 */

const num = z.number().finite().nullable().optional();
const dateISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    symbol: z.string().min(1).max(64),
    isin: z.string().max(20).nullable().optional(),
    segment: z.string().min(1).max(32),
    exchange: z.string().max(8).nullable().optional(),
    side: z.enum(["long", "short"]),
    contractExpiry: dateISO.nullable().optional(),
    strike: num,
    optionType: z.enum(["CE", "PE"]).nullable().optional(),
    plannedEntry: num,
    plannedSl: num,
    plannedTarget: num,
    plannedQty: num,
    riskAmount: num,
    validThrough: dateISO.nullable().optional(),
    thesis: z.string().max(4000).nullable().optional(),
  }),
  z.object({ action: z.literal("cancel"), id: z.number().int().positive() }),
  z.object({ action: z.literal("grade"), id: z.number().int().positive(), grade: z.enum(THESIS_GRADES), note: z.string().max(2000).nullable().optional() }),
  z.object({ action: z.literal("note"), id: z.number().int().positive(), note: z.string().max(2000).nullable() }),
  z.object({ action: z.literal("thesis"), id: z.number().int().positive(), thesis: z.string().max(4000).nullable() }),
  z.object({ action: z.literal("link"), id: z.number().int().positive(), tradeId: z.number().int().positive() }),
  z.object({ action: z.literal("unlink"), id: z.number().int().positive() }),
]);

const PATHS = ["/calculator", "/review"];

export const POST = tenantRoute(async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const p = schema.safeParse(body);
  if (!p.success) return NextResponse.json({ ok: false, message: p.error.issues[0]?.message ?? "Bad request" }, { status: 400 });
  const d = p.data;
  const res =
    d.action === "create"
      ? createTicket(d)
      : d.action === "cancel"
        ? cancelTicket(d.id)
        : d.action === "grade"
          ? gradeTicket(d.id, d.grade, d.note ?? null)
          : d.action === "note"
            ? setGradeNote(d.id, d.note)
          : d.action === "thesis"
            ? setThesis(d.id, d.thesis)
            : d.action === "link"
              ? linkTicket(d.id, d.tradeId)
              : unlinkTicket(d.id);
  if (!res.ok) return NextResponse.json(res, { status: res.forbidden ? 403 : 400 });
  // A new ticket may already have its fill in the book (written before an import of an earlier day's file).
  if (d.action === "create") {
    try {
      runTicketMatcher(null);
    } catch (err) {
      console.error("[tickets] matcher after create failed", err);
    }
  }
  for (const path of PATHS) revalidatePath(path);
  return NextResponse.json(res);
});
