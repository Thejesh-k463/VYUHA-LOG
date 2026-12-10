import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W0 SE-05: `createManualTrade` refuses an OPEN manual entry for a free
 * user (the "Open trade" button was locked client-side only — a hand-built POST
 * walked past it). Keyed on the resolved exit quantity, so a "closed" form with
 * no exit leg is refused too. A closed create stays free (invariant 7), and a
 * Pro (or trial) user is unaffected. ONE temp database for the file.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let t: TempDb;
let actions: typeof import("@/app/trades/actions");
const PREV = { ok: false, message: "" };
const REFUSAL = "Pro — tracking live positions with SL/target and risk. Recording closed trades stays free.";

beforeAll(async () => {
  t = await openTempDb("manual-open-pro-gate", { seed: true });
  actions = await import("@/app/trades/actions");
  t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
}, 120_000); // measured 1.2 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

/** Free: no key, trial started years ago. Pro: a trial started now. */
const setFree = () => t.db.update(t.schema.settings).set({ licenseKey: null, trialStartedAt: "2020-01-01T00:00:00.000Z" }).run();
const setTrial = () => t.db.update(t.schema.settings).set({ licenseKey: null, trialStartedAt: new Date().toISOString() }).run();
const count = () => t.db.select().from(t.schema.trades).all().length;

function form(over: Record<string, string> = {}): FormData {
  const fd = new FormData();
  const base: Record<string, string> = {
    broker: "zerodha", tradingsymbol: "INFY", direction: "buy",
    buyQty: "10", avgBuyPrice: "1500", buyDate: "2026-11-02", sellQty: "10", avgSellPrice: "1550", sellDate: "2026-11-05",
    ...over,
  };
  for (const [k, v] of Object.entries(base)) fd.append(k, v);
  return fd;
}

describe("createManualTrade — the server-side Pro check on an OPEN entry", () => {
  it("a free user cannot create an open trade (the open flag) and nothing is written", async () => {
    setFree();
    const before = count();
    const res = await actions.createManualTrade(PREV, form({ open: "true", tradingsymbol: "TCS" }));
    expect(res).toEqual({ ok: false, message: REFUSAL });
    expect(count()).toBe(before);
  });

  it("nor by posting a 'closed' form with no exit leg (keyed on the resolved exit qty)", async () => {
    setFree();
    const before = count();
    const res = await actions.createManualTrade(PREV, form({ tradingsymbol: "WIPRO", sellQty: "0", avgSellPrice: "0", sellDate: "" }));
    expect(res).toEqual({ ok: false, message: REFUSAL });
    expect(count()).toBe(before);
  });

  it("a free user CAN record a closed trade (invariant 7)", async () => {
    setFree();
    const res = await actions.createManualTrade(PREV, form({ tradingsymbol: "HDFCBANK" }));
    expect(res.ok, res.message).toBe(true);
  });

  it("a trial (Pro) user can still create an open trade", async () => {
    setTrial();
    const res = await actions.createManualTrade(PREV, form({ open: "true", tradingsymbol: "ITC" }));
    expect(res.ok, res.message).toBe(true);
  });
});
