import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { openTempDb, type TempDb } from "./helpers/temp-db";
import { TRIAL_DAYS, TRIAL_PENDING_LINE, trialLine } from "@/lib/license";

/**
 * v4.9.0 W1 B-FIRST (UX-03, owner E6) — the Pro trial starts at the FIRST
 * IMPORT (a manual entry counts), never on a read, and never twice. A v4.8.0
 * journal with a running trial keeps its date; a populated journal restored
 * onto a fresh machine (NULL stamp, trades present) is stamped by the
 * getEntitlement backstop. ONE temp database for the file.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let t: TempDb;
let lic: typeof import("@/lib/queries/license");
let seam: typeof import("@/lib/import/after-commit");
let actions: typeof import("@/app/trades/actions");
const PREV = { ok: false, message: "" };

beforeAll(async () => {
  t = await openTempDb("trial-start", { seed: true });
  lic = await import("@/lib/queries/license");
  seam = await import("@/lib/import/after-commit");
  actions = await import("@/app/trades/actions");
  t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
}, 120_000); // measured 1.3 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

const stamp = () => t.db.select({ s: t.schema.settings.trialStartedAt }).from(t.schema.settings).get()?.s ?? null;
const setStamp = (s: string | null) => t.db.update(t.schema.settings).set({ trialStartedAt: s, licenseKey: null }).run();
const tradeCount = () => t.db.select().from(t.schema.trades).all().length;

function form(sym: string): FormData {
  const fd = new FormData();
  const base: Record<string, string> = {
    broker: "zerodha", tradingsymbol: sym, direction: "buy",
    buyQty: "10", avgBuyPrice: "1500", buyDate: "2026-11-02", sellQty: "10", avgSellPrice: "1550", sellDate: "2026-11-05",
  };
  for (const [k, v] of Object.entries(base)) fd.append(k, v);
  return fd;
}

describe("trial start — first import, never a read, never twice", () => {
  it("a fresh journal with no trades: a read does NOT start the trial; Pro is pending", () => {
    setStamp(null);
    expect(tradeCount()).toBe(0);
    const ent = lic.getEntitlement();
    expect(stamp(), "a read must never stamp the trial").toBeNull();
    expect(ent.state).toBe("trial");
    expect(ent.pro).toBe(true);
    expect(ent.trialPending).toBe(true);
    expect(ent.trialDaysLeft).toBe(TRIAL_DAYS);
    expect(trialLine(ent)).toBe(TRIAL_PENDING_LINE);
  });

  it("a commit that wrote nothing does not start it", () => {
    seam.afterCommit({ accountId: 1, source: "file-import", added: 0, closedWhole: 0 });
    expect(stamp()).toBeNull();
  });

  it("the first MANUAL entry starts it (E6) — the create path itself, no read in between", async () => {
    const before = Date.now();
    const res = await actions.createManualTrade(PREV, form("INFY"));
    expect(res.ok, res.message).toBe(true);
    const s = stamp();
    expect(s, "manual entry must stamp the trial").not.toBeNull();
    expect(new Date(s!).getTime()).toBeGreaterThanOrEqual(before - 1000);
    const ent = lic.getEntitlement();
    expect(ent.trialPending).toBeUndefined();
    expect(ent.trialDaysLeft).toBe(TRIAL_DAYS);
  });

  it("a second import keeps the FIRST stamp", async () => {
    const first = stamp();
    seam.afterCommit({ accountId: 1, source: "broker-pull", added: 3 }, new Date("2027-03-01T00:00:00.000Z"));
    const res = await actions.createManualTrade(PREV, form("TCS"));
    expect(res.ok, res.message).toBe(true);
    expect(stamp()).toBe(first);
  });

  it("a racing pair keeps whichever landed first", () => {
    setStamp(null);
    const a = lic.startTrialIfUnset(new Date("2026-12-01T10:00:00.000Z"));
    const b = lic.startTrialIfUnset(new Date("2026-12-01T10:00:01.000Z"));
    expect(a).toBe("2026-12-01T10:00:00.000Z");
    expect(b).toBe(a);
    expect(stamp()).toBe(a);
  });

  it("restore-to-fresh (NULL stamp, trades present): the getEntitlement backstop stamps it once", () => {
    setStamp(null);
    expect(tradeCount()).toBeGreaterThan(0);
    const ent = lic.getEntitlement();
    const s = stamp();
    expect(s, "backstop must stamp a populated journal").not.toBeNull();
    expect(ent.trialPending).toBeUndefined();
    lic.getEntitlement();
    expect(stamp()).toBe(s);
  });

  it("a v4.8.0 journal keeps its running (or expired) trial date — never twice", () => {
    setStamp("2026-06-01T00:00:00.000Z");
    seam.afterCommit({ accountId: 1, source: "auto-pull", added: 5 });
    const ent = lic.getEntitlement();
    expect(stamp()).toBe("2026-06-01T00:00:00.000Z");
    expect(ent.state).toBe("unlicensed");
    expect(trialLine(ent)).toBeNull();
  });
});

describe("backup restore: machine state (trial stamp, first_read_seen_at — migration 0083)", () => {
  it("first_read_seen_at never travels, and a forged envelope cannot set it", async () => {
    const backup = await import("@/lib/backup");
    t.db.update(t.schema.settings).set({ firstReadSeenAt: "2026-12-01T09:00:00Z" }).run();
    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    expect(dumped.firstReadSeenAt).toBeNull();
    dumped.firstReadSeenAt = "2020-01-01T00:00:00Z";
    expect(backup.restoreDatabase(dump).ok).toBe(true);
    expect(t.db.select().from(t.schema.settings).all()[0].firstReadSeenAt).toBe("2026-12-01T09:00:00Z");
  });

  it("restore onto a FRESH install (no settings row): the backstop stamps the trial exactly once", async () => {
    const backup = await import("@/lib/backup");
    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    dumped.trialStartedAt = "2020-01-01T00:00:00Z"; // a forged envelope cannot plant a stamp
    t.db.delete(t.schema.settings).run();
    expect(backup.restoreDatabase(dump).ok).toBe(true);
    expect(stamp(), "restore lands NULL — the stamp is machine state").toBeNull();
    expect(tradeCount()).toBeGreaterThan(0);
    lic.getEntitlement();
    const s = stamp();
    expect(s).not.toBeNull();
    expect(s).not.toBe("2020-01-01T00:00:00Z");
    lic.getEntitlement();
    seam.afterCommit({ accountId: 1, source: "file-import", added: 2 });
    expect(stamp()).toBe(s);
  });
});

describe("the seam is wired at every trade-creating path (W1-REVISE call-site table)", () => {
  it.each([
    ["app/api/import/route.ts", "file-import"],
    ["app/api/import/broker/route.ts", "broker-pull"],
    ["lib/jobs/auto-pull.ts", "auto-pull"],
    ["app/trades/actions.ts", "manual"],
  ])("%s calls afterCommit (%s)", (file, source) => {
    const src = readFileSync(file, "utf8");
    expect(src).toContain(`source: "${source}"`);
    expect(src).toMatch(/afterCommit\(\{/);
  });

  it("lib/import/commit.ts stays untouched by the seam", () => {
    expect(readFileSync("lib/import/commit.ts", "utf8")).not.toContain("after-commit");
  });
});
