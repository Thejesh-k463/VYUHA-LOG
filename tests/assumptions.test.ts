import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, and } from "drizzle-orm";
import { openTempDb, type TempDb } from "./helpers/temp-db";
// Pure (no DB): safe as a static import.
import { listAssumptions, ASSUMPTIONS_COPY, type CurrentValues, type SeededValues } from "@/lib/domain/assumptions";
import { PRESCRIPTIVE_LANGUAGE } from "@/lib/intelligence/insight";

/**
 * v4.9.0 W1 B-FIRST (UX-05, owner ruling B5) — "What VYUHA assumed for you":
 * every SEEDED value the user has not changed, in rupees / units, with what it
 * changes and where; a changed value drops off; the card's seeded side is read
 * from the seed itself. ONE temp database for the file.
 */

const SEEDED: SeededValues = { perTradeMaxLoss: 9500, fyStartMonth: 4, mtfMarginPctByBroker: { dhan: 25, zerodha: 20 } };
const CURRENT: CurrentValues = {
  perTradeMaxLoss: 9500,
  fyStartMonth: 4,
  mtfMarginPctByBroker: { dhan: 25, zerodha: 20 },
  accounts: [{ name: "Primary", broker: "dhan", brokerPlan: null }],
  multiPlanBrokers: ["dhan"],
};

describe("listAssumptions (pure)", () => {
  it("lists every unchanged seeded value, in rupees / units", () => {
    const items = listAssumptions(SEEDED, CURRENT);
    expect(items.map((i) => [i.id, i.value])).toEqual([
      ["per-trade-cap", "₹9,500"],
      ["fy-start", "April"],
      ["mtf-margin:dhan", "25%"],
      ["plan:Primary", "dhan's default plan"],
    ]);
    for (const i of items) {
      expect(i.effect.match(/[.!?](\s|$)/g)?.length, i.effect).toBe(1);
      expect(i.href).toMatch(/^\/[a-z-]*$/);
    }
  });

  it.each([
    ["the cap", { perTradeMaxLoss: 12000 }, "per-trade-cap"],
    ["the FY start", { fyStartMonth: 1 }, "fy-start"],
    ["dhan's MTF margin", { mtfMarginPctByBroker: { dhan: 30, zerodha: 20 } }, "mtf-margin:dhan"],
    ["the plan", { accounts: [{ name: "Primary", broker: "dhan", brokerPlan: "plus" }] }, "plan:Primary"],
  ] as const)("a changed value drops off the list: %s", (_l, over, id) => {
    const items = listAssumptions(SEEDED, { ...CURRENT, ...over } as CurrentValues);
    expect(items.map((i) => i.id)).not.toContain(id);
  });

  it("a broker nobody uses, and a one-plan broker's default, are not assumptions", () => {
    const items = listAssumptions(SEEDED, { ...CURRENT, multiPlanBrokers: [] });
    expect(items.map((i) => i.id)).not.toContain("mtf-margin:zerodha");
    expect(items.map((i) => i.id)).not.toContain("plan:Primary");
  });

  it("everything changed: an empty list (the card hides)", () => {
    expect(
      listAssumptions(SEEDED, { ...CURRENT, perTradeMaxLoss: 1, fyStartMonth: 1, mtfMarginPctByBroker: {}, multiPlanBrokers: [] }),
    ).toEqual([]);
  });

  it("the copy is descriptive, never prescriptive", () => {
    const all = [ASSUMPTIONS_COPY.title, ASSUMPTIONS_COPY.lead, ...listAssumptions(SEEDED, CURRENT).map((i) => i.effect)];
    for (const s of all) expect(s, s).not.toMatch(PRESCRIPTIVE_LANGUAGE);
  });
});

describe("the card reads the SEED, not a restated number", () => {
  let t: TempDb;
  let card: typeof import("@/components/settings/assumptions-card");
  beforeAll(async () => {
    t = await openTempDb("assumptions", { seed: true });
    card = await import("@/components/settings/assumptions-card");
  }, 120_000); // measured 1.0 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
  afterAll(() => t?.cleanup());

  it("seeded: the ₹9,500 cap, April, each broker's seeded MTF %", () => {
    const s = card.readSeededValues();
    expect(s.perTradeMaxLoss).toBe(9500);
    expect(s.fyStartMonth).toBe(4);
    expect(s.mtfMarginPctByBroker.zerodha).toBe(20);
    expect(s.mtfMarginPctByBroker.dhan).toBe(25);
  });

  it("a fresh journal lists the cap and the FY start; editing the cap drops it", () => {
    const ids = () => listAssumptions(card.readSeededValues(), card.readCurrentValues()).map((i) => i.id);
    expect(ids()).toEqual(expect.arrayContaining(["per-trade-cap", "fy-start"]));
    t.db.update(t.schema.riskConfig).set({ perTradeMaxLoss: 15000 }).where(and(eq(t.schema.riskConfig.scope, "global"), eq(t.schema.riskConfig.key, ""))).run();
    expect(ids()).not.toContain("per-trade-cap");
    expect(ids()).toContain("fy-start");
  });
});
