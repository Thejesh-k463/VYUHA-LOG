// v4.9.0 release-audit FX-DATA box 2 (SA-F2): an account PURGE leaves the tax
// person's CA packets (`ca_packets`, person-keyed, no account_id) with no owner
// when it removed the person's last account. lib/queries/account-delete.ts now
// snapshots those packets into the Trash envelope (`accountRows.caPackets`) and
// deletes them in the purge transaction; lib/trash.ts brings them back. A person
// with an account left — by key or by an id in the packet's set — keeps them.
// One temp database for this file (tests/helpers/temp-db.ts).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";

let t: TempDb;
let accdel: typeof import("@/lib/queries/account-delete");
let trash: typeof import("@/lib/trash");

beforeAll(async () => {
  t = await openTempDb("fx-data-purge-packets", { seed: true });
  accdel = await import("@/lib/queries/account-delete");
  trash = await import("@/lib/trash");
  t.db.update(t.schema.accounts).set({ taxIdentity: "AAAPA0000A" }).run();
  for (const [id, name, taxIdentity] of [
    [2, "Wife main", "BBBPB0000B"],
    [3, "Wife second", "BBBPB0000B"],
    [4, "Son", "CCCPC0000C"],
    [5, "Blank book", null],
  ] as [number, string, string | null][]) {
    t.db.insert(t.schema.accounts).values({ id, name, taxIdentity }).run();
  }
}, 120_000); // temp-db open + migrations; CI is >15x slower
afterAll(() => t?.cleanup());

function packet(personKey: string, accountIds: number[]): number {
  return t.db
    .insert(t.schema.caPackets)
    .values({ personKey, personLabel: personKey, accountIdsJson: JSON.stringify(accountIds), fy: "2025-26", cellsSha256: "c", sheetHashesJson: "{}", rowHashesJson: "{}" })
    .returning({ id: t.schema.caPackets.id })
    .get().id;
}
const ids = () => t.db.select({ id: t.schema.caPackets.id }).from(t.schema.caPackets).all().map((r) => r.id).sort((a, b) => a - b);

describe("account purge and CA packets (SA-F2)", () => {
  it("purging a person's LAST account snapshots + deletes their packets; the Trash restore brings them back", () => {
    const son = packet("CCCPC0000C", [4]);
    const blank = packet("account:5", [5]);
    const keep = packet("AAAPA0000A", [1]);
    const res = accdel.deleteAccount({ accountId: 4, mode: "purge", connections: "delete" });
    expect(res.ok, res.message).toBe(true);
    expect(ids(), "the son's packet is left with no owner").toEqual([blank, keep].sort((a, b) => a - b));
    const back = trash.restoreTrashSnapshot(res.snapshotId!);
    expect(back.ok, back.message).toBe(true);
    expect(ids()).toEqual([son, blank, keep].sort((a, b) => a - b));
    const row = t.db.select().from(t.schema.caPackets).all().find((p) => p.id === son)!;
    expect(row).toMatchObject({ personKey: "CCCPC0000C", accountIdsJson: "[4]", fy: "2025-26" });
  });

  it("an unassigned account (key account:<id>) is its own person: purging it takes its packet", () => {
    const before = ids();
    const blank = t.db.select().from(t.schema.caPackets).all().find((p) => p.personKey === "account:5")!.id;
    const res = accdel.deleteAccount({ accountId: 5, mode: "purge", connections: "delete" });
    expect(res.ok, res.message).toBe(true);
    expect(ids()).toEqual(before.filter((id) => id !== blank));
  });

  it("a person with an account LEFT keeps every packet (same key, or an id in the packet's set)", () => {
    const byKey = packet("BBBPB0000B", [2]);
    const bySet = packet("OLD-IDENTITY", [2, 3]);
    const before = ids();
    const res = accdel.deleteAccount({ accountId: 2, mode: "purge", connections: "delete" });
    expect(res.ok, res.message).toBe(true);
    expect(ids()).toEqual(before);
    expect(ids()).toEqual(expect.arrayContaining([byKey, bySet]));
  });
});
