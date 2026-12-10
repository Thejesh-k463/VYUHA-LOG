import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * v4.9.0 (owner 2026-12-10, "Gate it in code (Recommended)"): the CA packet ships HELD until the
 * owner's legal read of its wording (TX-19). Red when the switch is flipped without that read,
 * when the route stops refusing, or when the ITR page renders the card unguarded.
 */

// If the gate failed, the route would reach these; they must never be called.
const ent = vi.fn(() => ({ pro: true, state: "licensed", enforcement: "block" }));
vi.mock("@/lib/queries/license", () => ({ getEntitlement: ent }));
vi.mock("@/lib/queries/ca-packet", () => {
  const boom = () => {
    throw new Error("the held CA packet route reached the packet queries");
  };
  return {
    accountNamesOf: boom,
    caPacketGeneratedAt: boom,
    caPacketChange: boom,
    caPacketDigests: boom,
    getCaPacketModel: boom,
    getItrPrefill: boom,
    listCaPackets: boom,
    recordCaPacket: boom,
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

describe("the CA packet is held (TX-19)", () => {
  it("the switch is off", async () => {
    const { CA_PACKET_ENABLED } = await import("@/lib/domain/ca-packet-gate");
    expect(CA_PACKET_ENABLED).toBe(false);
  });

  it("POST and every GET answer 404 with the held message, before the Pro check", async () => {
    const { CA_PACKET_HELD_MESSAGE } = await import("@/lib/domain/ca-packet-gate");
    const route = await import("@/app/api/ca-packet/route");
    const post = await route.POST(new Request("http://x/api/ca-packet", { method: "POST", body: JSON.stringify({ fy: "2025-26" }) }));
    const list = await route.GET(new Request("http://x/api/ca-packet?fy=2025-26"));
    const one = await route.GET(new Request("http://x/api/ca-packet?id=1"));
    for (const res of [post, list, one]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ ok: false, message: CA_PACKET_HELD_MESSAGE });
    }
    expect(ent).not.toHaveBeenCalled();
  });

  it("the ITR page renders the packet card only behind the switch", () => {
    const src = readFileSync(path.join(process.cwd(), "app/(app)/reports/itr/page.tsx"), "utf8");
    expect(src).toContain('from "@/lib/domain/ca-packet-gate"');
    const uses = src.split("<CaPacketPanel").length - 1;
    expect(uses).toBe(1);
    const before = src.slice(0, src.indexOf("<CaPacketPanel"));
    const guard = before.lastIndexOf("{CA_PACKET_ENABLED && packs.length > 0 && (");
    expect(guard, "the card's block opens with the switch").toBeGreaterThan(-1);
    expect(before.slice(guard).includes(")}"), "no block closes between the guard and the panel").toBe(false);
  });
});
