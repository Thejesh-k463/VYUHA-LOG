import { describe, it, expect } from "vitest";
import { explainPacketChange, NOT_ITEMISED_AFTER_RESTORE, type AuditEntryLike } from "@/lib/analytics/audit-diff";

/**
 * v4.9.0 W2 B-TAX (TX-14) — the audit log EXPLAINS a CA packet's "changed since";
 * it never decides it. Pure; no database.
 */

const e = (id: number, over: Partial<AuditEntryLike> = {}): AuditEntryLike => ({
  id, ts: "2026-12-10 00:00:00", entity: "trade", entityId: id, action: "update", summary: null,
  beforeJson: null, afterJson: null, source: "ui", ...over,
});

describe("explainPacketChange", () => {
  it("lists only entries after the high-water mark that name one of the person's accounts, or a book-wide rate", () => {
    const r = explainPacketChange(
      [
        e(5, { afterJson: { accountId: 1 } }), // before the packet
        e(11, { beforeJson: { accountId: 1 }, afterJson: { accountId: 1 } }),
        e(12, { afterJson: { accountId: 3 } }), // another person's account
        e(13, { entity: "charge_config", afterJson: { rate: 0.1 } }), // book-wide
        e(14, { entity: "restriction" }), // no account, not a tax input
        e(15, { beforeJson: { accountId: 3 }, afterJson: { accountId: 2 } }), // moved into the person
      ],
      { highWater: 10, currentMaxId: 15, accountIds: [1, 2] },
    );
    expect(r.itemised).toBe(true);
    expect(r.entries.map((x) => x.id)).toEqual([11, 13, 15]);
  });

  it("a trade edit whose snapshots name no account is attributed through the caller's owner lookup", () => {
    const owners = new Map([[21, 1], [22, 3]]);
    const r = explainPacketChange(
      [
        e(21, { entityId: 21, beforeJson: { sellPrice: 100 }, afterJson: { sellPrice: 110 } }),
        e(22, { entityId: 22, beforeJson: { sellPrice: 100 }, afterJson: { sellPrice: 110 } }),
      ],
      { highWater: 10, currentMaxId: 22, accountIds: [1, 2], accountOfEntity: (ent, id) => (ent === "trade" && id != null ? owners.get(id) ?? null : null) },
    );
    expect(r.entries.map((x) => x.id)).toEqual([21]);
  });

  it("after a backup restore the changes are not itemised", () => {
    const viaEntry = explainPacketChange([e(11, { source: "backup", entity: "settings" })], { highWater: 10, currentMaxId: 11, accountIds: [1] });
    expect(viaEntry).toEqual({ itemised: false, reason: NOT_ITEMISED_AFTER_RESTORE, entries: [] });
    // An older backup's audit log ends BELOW the packet's high-water mark.
    const viaShrink = explainPacketChange([e(3, { afterJson: { accountId: 1 } })], { highWater: 10, currentMaxId: 3, accountIds: [1] });
    expect(viaShrink.itemised).toBe(false);
  });
});
