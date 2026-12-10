import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import pkg from "@/package.json";
import {
  accountNamesOf,
  caPacketGeneratedAt,
  caPacketChange,
  caPacketDigests,
  getCaPacketModel,
  getItrPrefill,
  listCaPackets,
  recordCaPacket,
} from "@/lib/queries/ca-packet";
import { getEntitlement } from "@/lib/queries/license";
import { CA_PACKET_ENABLED, CA_PACKET_HELD_MESSAGE } from "@/lib/domain/ca-packet-gate";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * v4.9.0 W2 B-TAX (TX-14) — the CA packet entry point. The decisions live in
 * lib/queries/ca-packet.ts (temp-DB tested); this route parses, calls and
 * revalidates. The client uses fetch + router.refresh() (never a server action).
 *
 * POST {person?, fy} — build the packet for the TAX PERSON (lib/queries/tax-scope.ts),
 *   record its hashes (ca_packets stores no figure) and return the sheets + the
 *   ITR-3 prefill fragments for the client to write the XLSX / JSON.
 * GET ?person=&fy= — the person's recorded packets (stored columns only);
 * GET ?person=&id= — that packet's "changed since", on demand (recomputed
 *   hashes; the audit log only explains).
 * Under All accounts with more than one person there is no packet: 400 with the
 * reason, never a merged one (invariant 6).
 */

const FY = z.string().regex(/^\d{4}-\d{2}$/, "The FY must look like 2025-26");
const postSchema = z.object({ person: z.string().max(200).nullable().optional(), fy: FY });

const NO_PERSON = "Pick a tax person first — a packet is never built across two people.";

/**
 * /reports/itr sits behind <ProGate>; mirror its ONLY blocking branch (as
 * /api/tax-itr does) so this endpoint is not a side door around the gate.
 */
function proBlocked(): NextResponse | null {
  // Held until the owner's legal read (TX-19) — checked before the Pro gate.
  if (!CA_PACKET_ENABLED) return NextResponse.json({ ok: false, message: CA_PACKET_HELD_MESSAGE }, { status: 404 });
  const ent = getEntitlement();
  if (ent.state === "licensed" || ent.pro || ent.enforcement === "banner") return null;
  return NextResponse.json({ ok: false, message: "Vyuha Pro required." }, { status: 403 });
}

export const POST = tenantRoute(async function POST(req: Request) {
  const blocked = proBlocked();
  if (blocked) return blocked;
  const body = await req.json().catch(() => null);
  const p = postSchema.safeParse(body);
  if (!p.success) return NextResponse.json({ ok: false, message: p.error.issues[0]?.message }, { status: 400 });
  const model = getCaPacketModel(p.data.person ?? null, p.data.fy);
  if (!model) return NextResponse.json({ ok: false, message: NO_PERSON }, { status: 400 });
  const id = recordCaPacket(model, pkg.version);
  const digests = caPacketDigests(model);
  const prefill = getItrPrefill(p.data.person ?? null, p.data.fy);
  revalidatePath("/reports/itr");
  return NextResponse.json({ ok: true, id, appVersion: pkg.version, cellsSha256: digests.cellsSha256, generatedAt: caPacketGeneratedAt(id), accountNames: accountNamesOf(model.accountIds), model, prefill });
});

export const GET = tenantRoute(async function GET(req: Request) {
  const blocked = proBlocked();
  if (blocked) return blocked;
  const url = new URL(req.url);
  const person = url.searchParams.get("person");
  const fy = url.searchParams.get("fy");
  if (fy != null && !FY.safeParse(fy).success) return NextResponse.json({ ok: false, message: "The FY must look like 2025-26" }, { status: 400 });
  // ?id= — ONE packet's "changed since", computed on demand (a model rebuild).
  const idParam = url.searchParams.get("id");
  if (idParam != null) {
    const id = Number(idParam);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, message: "Bad packet id." }, { status: 400 });
    const change = caPacketChange(id, person);
    if (!change) return NextResponse.json({ ok: false, message: "No such packet for this tax person." }, { status: 404 });
    return NextResponse.json({ ok: true, change });
  }
  // The list itself is stored columns only — no model is rebuilt to list packets.
  const packets = listCaPackets(person)
    .filter((r) => fy == null || r.fy === fy)
    .map((r) => ({ id: r.id, fy: r.fy, generatedAt: r.generatedAt, appVersion: r.appVersion, cellsSha256: r.cellsSha256 }));
  return NextResponse.json({ ok: true, packets });
});
