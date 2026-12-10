import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W1 (routed from W0 B-TAX D4) — the FEED half of the stored-TDS Data
 * Quality line: `getDataQualityReport()` reads the corporate-action
 * `dividend_tds` rows of the SELECTED scope (invariant 8) and hands them to the
 * pure check. One temp database per file; modules imported after openTempDb.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let t: TempDb;
let dq: typeof import("@/lib/queries/data-quality");

// A migrate + seed hook; its measured local time sits on the closing line. 30 s is for the
// Windows CI runner (AGENTS.md Testing).
beforeAll(async () => {
  t = await openTempDb("dividend-tds-dq-feed", { seed: true });
  dq = await import("@/lib/queries/data-quality");
  t.db.insert(t.schema.accounts).values({ id: 2, name: "Second", isDefault: false }).run();
  const ins = t.sqlite.prepare(
    "INSERT INTO ledger_entries (account_id, date, bucket, type, amount_paise, symbol, note, source) VALUES (?, ?, 'equity', ?, ?, ?, ?, ?)",
  );
  const old = (fy: string) => `TCS TDS @10% on dividend (FY ${fy} aggregate crossed ₹5,000)`;
  ins.run(1, "2025-07-10", "dividend_tds", -60000, "TCS", old("2025-26"), "corporate_action"); // stale, account 1
  ins.run(2, "2025-08-10", "dividend_tds", -60000, "TCS", old("2025-26"), "corporate_action"); // stale, account 2
  ins.run(1, "2024-07-10", "dividend_tds", -60000, "TCS", old("2024-25"), "corporate_action"); // its FY's own threshold
  ins.run(1, "2025-07-11", "dividend_tds", -60000, "TCS", old("2025-26"), "manual"); // not the writer's row
  ins.run(1, "2025-07-10", "dividend", 600000, "TCS", "TCS dividend", "corporate_action"); // not TDS
}, 30_000); // measured 1.0 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

const select = (id: number) => t.db.update(t.schema.settings).set({ selectedAccountId: id }).run();
const line = () => dq.getDataQualityReport().issues.find((x) => x.code === "dividend_tds_threshold");

describe("getDataQualityReport — stored dividend TDS under an earlier threshold", () => {
  it("account 1 selected: only its own corporate-action TDS row in FY 2025-26", () => {
    select(1);
    expect(line()?.count).toBe(1);
  });

  it("account 2 selected: only its own row", () => {
    select(2);
    expect(line()?.count).toBe(1);
  });

  it("the All-accounts view (0) sees both", () => {
    select(0);
    expect(line()?.count).toBe(2);
  });
});
