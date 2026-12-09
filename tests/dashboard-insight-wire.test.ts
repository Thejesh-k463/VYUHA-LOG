import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";
import { ORACLE_A1, loadOracleConsumers, seedOracleBook, selectOracleAccount } from "./helpers/oracle-book";
import type { DashboardFilters } from "@/lib/analytics/dashboard-aggregate";

/**
 * v4.9.0 W2 FE-07 + UX-02 — the WIRE, against a real database:
 *  * the dashboard's evidence chips exist only when entitled — a free payload
 *    carries no interval (no "clusters", no "lo"/"hi");
 *  * the First read's behaviour sentence is null on the free wire, and on Pro
 *    states the VIEW it read (one account vs every account of this tax person).
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

let t: TempDb;
let insight: typeof import("@/components/dashboard/dashboard-insight");
let fr: typeof import("@/lib/queries/first-read");
const NO_FILTER: DashboardFilters = { broker: "", bucket: "", segment: "", from: "", to: "" };

// Same shape as tests/dashboard-aggregate-db.test.ts's hook (~4 s locally: migrate +
// the oracle book); 120 s is for the Windows runner (AGENTS.md Testing).
beforeAll(async () => {
  t = await openTempDb("dashboard-insight-wire", { seed: true });
  await loadOracleConsumers();
  await seedOracleBook(t);
  insight = await import("@/components/dashboard/dashboard-insight");
  fr = await import("@/lib/queries/first-read");
  // 24 closed trades over 12 distinct entry days in account 1 — enough sessions for a chip.
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < 24; i++) {
    const day = `2026-02-${String(1 + (i % 12)).padStart(2, "0")}`;
    const net = i % 3 ? 300 + i : -250 - i;
    rows.push(tradeRow({
      accountId: ORACLE_A1, broker: "zerodha", bucket: "equity", segment: "eq_intraday",
      instrumentType: "equity", symbol: `EVD${i}`, tradingsymbol: `EVD${i}`,
      buyQty: 10, sellQty: 10, avgBuyPrice: 100, avgSellPrice: 110, buyValue: 1000, sellValue: 1100,
      isOpen: false, buyDate: day, sellDate: day, netPnl: net, grossPnl: net + 20, chargesTotal: 20,
    }));
  }
  t.db.insert(t.schema.trades).values(rows as never).run();
  selectOracleAccount(t, ORACLE_A1);
}, 120_000);
afterAll(() => t?.cleanup());

describe("dashboard evidence: Pro only, on the wire", () => {
  it("free: evidence null — the serialised props carry no interval", () => {
    const wire = JSON.stringify(insight.dashboardInsight(NO_FILTER, false));
    expect(wire).not.toContain("clusters");
    expect(wire).not.toContain("\"lo\"");
    expect(JSON.parse(wire).evidence).toBeNull();
  });

  it("pro: the chips are there, over the scoped rows", () => {
    const e = insight.dashboardInsight(NO_FILTER, true).evidence;
    expect(e).not.toBeNull();
    expect(JSON.stringify(e)).toContain("clusters");
  });

  it("no cached Clinic report: no 'trades still needed' line (never a number the Clinic did not state)", () => {
    expect(insight.dashboardInsight(NO_FILTER, true).clinicStillNeeded).toBeNull();
  });
});

describe("First read behaviour: Pro only; the scope names the view", () => {
  it("free: behaviour null", () => {
    const v = fr.getFirstRead(false);
    expect(v.kind).toBe("read");
    if (v.kind === "read") expect(v.behaviour).toBeNull();
  });

  it("pro, one account selected, no Clinic cache: not-computed, scope 'account'", () => {
    const v = fr.getFirstRead(true);
    expect(v.kind).toBe("read");
    if (v.kind !== "read") return;
    expect(v.behaviour).toEqual({ kind: "not-computed" });
    expect(v.behaviourScope).toBe("account");
  });
});
