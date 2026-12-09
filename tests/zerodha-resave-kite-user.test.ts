import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W1 SE-09 (STATE §0.4 item 22, pre-existing): a Zerodha RE-SAVE that
 * carries an API secret drops the `kiteUserId` stamped into auth_json by the
 * first session exchange. `packAuth.zerodha` (app/api/import/broker/route.ts)
 * packs `{ apiSecret }` alone and is called with no stored blob, so the save
 * replaces the whole blob — and the next exchange for a DIFFERENT Zerodha
 * user is no longer refused (the 409 at the exchange compares against the
 * stamp), it simply re-stamps the new user.
 *
 * FIXED in v4.9.0 W1 (B-RESID box 2): `packAuth.zerodha` now receives the
 * stored blob and carries `kiteUserId` over when the key box is left empty.
 * Also pinned: a newly typed key does NOT inherit the old stamp.
 *
 * NO NETWORK: fetch throws file-wide. ONE temp database per file; the route
 * is imported dynamically after openTempDb.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
process.env.VYUHA_VAULT_PROVIDER = "machine";

let t: TempDb;
let route: typeof import("@/app/api/import/broker/route");
let vault: typeof import("@/lib/vault");

// Measured locally 2026-12-10: this hook took 3.3–3.5 s over three runs (file alone, other builders
// on the machine) — migrate + seed + the broker route's import graph; at/over the 3 s hook budget for
// that reason. 30 s is for the Windows CI runner (> 15× slower on SQLite-file work, AGENTS.md Testing).
beforeAll(async () => {
  t = await openTempDb("zerodha-resave-kite-user", { seed: true });
  route = await import("@/app/api/import/broker/route");
  vault = await import("@/lib/vault");
}, 30_000);
afterAll(() => {
  vi.unstubAllGlobals();
  t?.cleanup();
});
beforeEach(() => {
  t.sqlite.prepare("DELETE FROM broker_connections").run();
  vi.stubGlobal("fetch", () => {
    throw new Error("TEST GUARD: the route reached the network");
  });
});
afterEach(() => vi.unstubAllGlobals());

const post = (body: unknown) =>
  route.POST(new Request("http://localhost/api/import/broker", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));

/** A pre-vault plaintext row reads fine through readSecret (the documented compatibility path). */
function seedBound() {
  t.sqlite
    .prepare("INSERT INTO broker_connections (account_id, broker, api_key, access_token, auth_json) VALUES (1, 'zerodha', 'kite-api-key', '', ?)")
    .run(JSON.stringify({ apiSecret: "old-secret", kiteUserId: "AB1234" }));
}
function storedAuth(): { apiSecret?: string; kiteUserId?: string } {
  const row = t.sqlite.prepare("SELECT auth_json FROM broker_connections WHERE broker = 'zerodha'").get() as { auth_json: string | null };
  const read = vault.readSecret(row.auth_json);
  if (!read.ok) throw new Error(`expected readable auth_json, got: ${read.reason}`);
  return JSON.parse(read.value) as { apiSecret?: string; kiteUserId?: string };
}

describe("a Zerodha re-save keeps the stamped Kite user id (SE-09)", () => {
  it("positive control: the seeded row is bound to AB1234 before the save", () => {
    seedBound();
    expect(storedAuth()).toEqual({ apiSecret: "old-secret", kiteUserId: "AB1234" });
  });

  it("re-saving with a NEW API secret and the key box left empty keeps kiteUserId", async () => {
    seedBound();
    const res = await post({ action: "save", broker: "zerodha", apiKey: "", apiSecret: "new-secret" });
    expect(res.status).toBe(200);
    expect(storedAuth()).toEqual({ apiSecret: "new-secret", kiteUserId: "AB1234" });
  });

  it("a newly TYPED key is a rebinding: the old stamp is not carried to it", async () => {
    seedBound();
    const res = await post({ action: "save", broker: "zerodha", apiKey: "another-kite-key", apiSecret: "new-secret" });
    expect(res.status).toBe(200);
    expect(storedAuth()).toEqual({ apiSecret: "new-secret" });
  });
});
