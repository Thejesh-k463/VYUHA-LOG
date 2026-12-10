// v4.9.0 W3 FE-11 — today's rulebook strip: the pure maths, the account-scoped
// query (temp DB) and the no-streak rule (B9).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { rulebookToday, type RulebookInput } from "@/lib/analytics/rulebook-today";
import { reviewSession } from "@/lib/analytics/session-review";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

const TODAY = "2026-12-10";
const noRules = { dailyLossStop: null, maxTradesDay: null, maxOpen: null };
const zero = { tradesToday: 0, realisedLossToday: 0, openCount: 0 };
const plan = (p: Partial<NonNullable<RulebookInput["plan"]>> = {}) => ({
  plannedSymbols: [], plannedPlaybookIds: [], maxTrades: null, maxLoss: null, cutoffTime: null, ...p,
});
const reviewOf = (pl: ReturnType<typeof plan>, n: number, pnl = 0) =>
  reviewSession({ sessionDate: TODAY, ...pl }, Array.from({ length: n }, (_, i) => ({ id: i + 1, symbol: "TCS", playbookId: null, entryDate: TODAY, entryTime: "10:00", netPnl: pnl / Math.max(1, n) })));

describe("rulebookToday (pure)", () => {
  it("an EMPTY plan has no adherence figure and no plan lines (U5: never a free 100 %)", () => {
    const pl = plan();
    const r = rulebookToday({ today: TODAY, plan: pl, review: reviewOf(pl, 2, -900), rules: noRules, state: zero });
    expect(r.hasPlan).toBe(true);
    expect(r.planMeasurable).toBe(false);
    expect(r.adherencePct).toBeNull();
    expect(r.lines).toEqual([]);
  });

  it("states each set rule with today's standing: within / near / reached", () => {
    const pl = plan({ maxTrades: 3, maxLoss: 5000 });
    const r = rulebookToday({
      today: TODAY, plan: pl, review: reviewOf(pl, 3, -4100),
      rules: { dailyLossStop: 10000, maxTradesDay: 10, maxOpen: 5 },
      state: { tradesToday: 3, realisedLossToday: 4100, openCount: 4 },
    });
    const by = Object.fromEntries(r.lines.map((l) => [l.key, l]));
    expect(by["plan-max-trades"]).toMatchObject({ status: "reached", limit: "3", now: "3 entered" });
    expect(by["plan-max-loss"]).toMatchObject({ status: "near", now: "₹4,100 down" });
    expect(by["risk-daily-loss"].status).toBe("within");
    expect(by["risk-max-trades"].status).toBe("within");
    expect(by["risk-max-open"]).toMatchObject({ status: "near", now: "4 open" });
    expect(r.lines.map((l) => l.source)).toEqual(["plan", "plan", "risk", "risk", "risk"]);
    expect(r.adherencePct).not.toBeNull();
  });

  it("an unset rule is no line — no invented limit; no plan is said, not scored", () => {
    const r = rulebookToday({ today: TODAY, plan: null, review: null, rules: noRules, state: zero });
    expect(r).toMatchObject({ hasPlan: false, planMeasurable: false, adherencePct: null, lines: [] });
  });
});

describe("B9: no streak mechanic in the strip", () => {
  it("the module and the strip name no streak, run or day count", () => {
    for (const f of ["lib/analytics/rulebook-today.ts", "app/sessions/_components/rulebook-strip.tsx", "lib/queries/rulebook.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(src, f).not.toMatch(/streak|in a row|days? kept|consecutive/i);
    }
  });
});

describe("getRulebookToday (temp DB): account-scoped, All view asks for an account", () => {
  let t: TempDb;
  let q: typeof import("@/lib/queries/rulebook");
  beforeAll(async () => {
    t = await openTempDb("rulebook", { seed: true });
    q = await import("@/lib/queries/rulebook");
    t.db.insert(t.schema.accounts).values({ id: 2, name: "Other", isDefault: false }).run();
    t.db.insert(t.schema.tradingSessions).values({ accountId: 1, sessionDate: TODAY, maxTrades: 2 }).run();
    const tr = (accountId: number) => tradeRow({ accountId, buyQty: 1, sellQty: 1, avgBuyPrice: 100, avgSellPrice: 99, side: "long", buyDate: TODAY, sellDate: TODAY, entryTime: "10:00", isOpen: false, netPnl: -1 });
    t.db.insert(t.schema.trades).values([tr(1), tr(2), tr(2), tr(2)]).run();
  }, 30_000); // measured 1.1 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
  afterAll(() => t?.cleanup());

  it("the All view (0) gets no figure", () => {
    t.db.update(t.schema.settings).set({ selectedAccountId: 0 }).run();
    expect(q.getRulebookToday(TODAY)).toEqual({ kind: "all-view" });
  });

  it("account 1 reads its own plan and its own trades only", () => {
    t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
    const r = q.getRulebookToday(TODAY);
    expect(r.kind).toBe("account");
    if (r.kind !== "account") return;
    const line = r.rulebook.lines.find((l) => l.key === "plan-max-trades")!;
    // Account 2's three trades today are not this account's.
    expect(line).toMatchObject({ now: "1 entered", status: "within" });
  });

  it("account 2 has no plan for today", () => {
    t.db.update(t.schema.settings).set({ selectedAccountId: 2 }).run();
    const r = q.getRulebookToday(TODAY);
    expect(r.kind === "account" && r.rulebook.hasPlan).toBe(false);
  });
});
