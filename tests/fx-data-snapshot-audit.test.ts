// v4.9.0 release-audit FX-DATA (SB2-F3 + the UI handoff): a snapshot restore
// through app/api/snapshots/route.ts replaces the whole journal exactly as a
// backup restore does, so it writes the same audit row (source "backup" — the
// value lib/analytics/audit-diff.ts reads as "restored, not itemised") and
// refreshes the same six paths as app/api/backup/route.ts.
// One temp database for this file (tests/helpers/temp-db.ts).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";

const revalidated = vi.hoisted(() => [] as string[]);
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => void revalidated.push(p) }));

let t: TempDb;
let route: typeof import("@/app/api/snapshots/route");
let diff: typeof import("@/lib/analytics/audit-diff");

beforeAll(async () => {
  t = await openTempDb("fx-data-snapshot-audit", { seed: true });
  route = await import("@/app/api/snapshots/route");
  diff = await import("@/lib/analytics/audit-diff");
}, 120_000); // temp-db open + migrations; CI is >15x slower
afterAll(() => t?.cleanup());

const post = (body: unknown) =>
  route.POST(new Request("http://127.0.0.1:3000/api/snapshots", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) }));

describe("snapshot restore route (SB2-F3)", () => {
  // A take + a restore = three sqlite.backup copies and three worker verifies
  // plus one full restore: ~1-2 s locally (tests/snapshots.test.ts measures the
  // restore block at 290-1100 ms), so 60 s for the >15x slower Windows runner.
  it("writes the backup route's audit row and revalidates the same six paths", async () => {
    const take = (await (await post({ action: "take" })).json()) as { ok: boolean; taken: string[] };
    expect(take.ok).toBe(true);
    const name = take.taken[0];
    const maxBefore = (t.sqlite.prepare("SELECT coalesce(max(id),0) AS m FROM audit_log").get() as { m: number }).m;
    revalidated.length = 0;
    // D6 through the SECOND restore route: the snapshot carries fo_contract_marks.
    t.sqlite.prepare("UPDATE settings SET last_fo_marks_date = '2026-12-09'").run();

    const res = await post({ action: "restore", name });
    const r = (await res.json()) as { ok: boolean; message: string };
    expect(r.ok, r.message).toBe(true);

    const rows = t.sqlite
      .prepare("SELECT id, entity, entity_id AS entityId, action, summary, source, before_json AS beforeJson, after_json AS afterJson FROM audit_log WHERE id > ? ORDER BY id")
      .all(maxBefore) as { id: number; entity: string; entityId: number | null; action: string; summary: string; source: string; beforeJson: string | null; afterJson: string | null }[];
    const audit = rows.find((e) => e.source === "backup");
    expect(audit, "no audit row for the snapshot restore").toBeDefined();
    expect(audit).toMatchObject({ entity: "settings", action: "update" });
    expect(audit!.summary).toContain(name);
    expect((t.sqlite.prepare("SELECT last_fo_marks_date AS d FROM settings").get() as { d: string | null }).d, "D6 via the snapshot route").toBeNull();
    expect(revalidated.sort()).toEqual(["/", "/audit", "/cash", "/ipos", "/risk", "/trades"]);

    // The CA-packet explainer reads it as a restore: not itemised.
    const entries = rows.map((e) => ({ ...e, ts: "", beforeJson: null, afterJson: null }));
    const ex = diff.explainPacketChange(entries, { highWater: maxBefore, currentMaxId: rows.at(-1)!.id, accountIds: [1] });
    expect(ex.itemised).toBe(false);
  }, 60_000);
});
