import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 fix wave FX-TAX D3 (audit MB-F2 + TB-S3, MB-F3).
 *
 * s.194's threshold counts the SHAREHOLDER's aggregate dividend from one company
 * in a financial year — the TAX PERSON (`taxPersonKey`), never one broking
 * account. The writer kept its running total per account, so two accounts of one
 * person × ₹6,000 posted no TDS while /reports/tax and the CA packet (person
 * scope) showed ₹600. Stored rows are never rewritten (ruling F1): a Data Quality
 * line lists a posted TDS that differs from the person-level recompute (a
 * `tax_identity` edited between postings). MB-F3: the dividend summaries bucket
 * by the April-March year, as the writer does, whatever the display FY start.
 *
 * One temp database per file; modules imported after openTempDb.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

let t: TempDb;
let ca: typeof import("@/lib/corporate-actions-apply");
let dq: typeof import("@/lib/queries/data-quality");
let taxItr: typeof import("@/lib/queries/tax-itr");

// migrate + seed + three module graphs: measured 2.8 s locally 2026-12-10 (vitest --reporter=verbose,
// tests 2.95 s less the seven its' 137 ms; other builders' runs on the machine); 30 s for the Windows CI runner.
beforeAll(async () => {
  t = await openTempDb("dividend-tds-person", { seed: true });
  ca = await import("@/lib/corporate-actions-apply");
  dq = await import("@/lib/queries/data-quality");
  taxItr = await import("@/lib/queries/tax-itr");
  t.db.insert(t.schema.accounts).values([
    // Person X: two accounts, one ARCHIVED — still the same shareholder.
    { id: 2, name: "X main", isDefault: false, taxIdentity: "person x" },
    { id: 3, name: "X old", isDefault: false, taxIdentity: "PERSON  X", archived: true },
    // Two BLANK identities: two persons (under-merge, never over-merge).
    { id: 4, name: "Blank A", isDefault: false },
    { id: 5, name: "Blank B", isDefault: false },
    // Two persons at posting time, joined later by an identity edit.
    { id: 6, name: "Y", isDefault: false, taxIdentity: "PERSON Y" },
    { id: 7, name: "Z", isDefault: false, taxIdentity: "PERSON Z" },
  ] as never).run();
}, 30_000);
afterAll(() => t?.cleanup());

const select = (id: number) => t.db.update(t.schema.settings).set({ selectedAccountId: id }).run();
const hold = (accountId: number, symbol: string) =>
  t.db.insert(t.schema.trades).values(tradeRow({ accountId, symbol, tradingsymbol: symbol, buyQty: 100, avgBuyPrice: 100, buyValue: 10000, buyDate: "2025-04-02", isOpen: true }) as never).run();
const dividend = (symbol: string, exDate: string, perShare: number) => {
  const id = (t.db.insert(t.schema.corporateActions).values({ symbol, type: "dividend", exDate, dividendPerShare: perShare } as never)
    .returning({ id: t.schema.corporateActions.id }).get() as { id: number }).id;
  const r = ca.applyCorporateAction(id);
  expect(r.ok, r.message).toBe(true);
};
const tdsOf = (symbol: string) =>
  t.sqlite.prepare("SELECT account_id AS accountId, amount_paise AS paise FROM ledger_entries WHERE type = 'dividend_tds' AND symbol = ? ORDER BY id").all(symbol) as { accountId: number; paise: number }[];
const personLine = () => dq.getDataQualityReport().issues.find((x) => x.code === "dividend_tds_person");

describe("s.194 running total per TAX PERSON (MB-F2, TB-S3)", () => {
  it("two accounts of one person (one archived) × ₹6,000 in FY 2025-26 → ₹600 TDS on the crossing payment", () => {
    hold(2, "PDIV");
    hold(3, "PDIV");
    dividend("PDIV", "2025-09-10", 60);
    // ₹6,000 + ₹6,000 = ₹12,000 > ₹10,000: the SECOND payment crosses, 10% of it.
    expect(tdsOf("PDIV")).toEqual([{ accountId: 3, paise: -60000 }]);
  });

  it("two BLANK-identity accounts are two persons: no TDS", () => {
    hold(4, "BDIV");
    hold(5, "BDIV");
    dividend("BDIV", "2025-09-10", 60);
    expect(tdsOf("BDIV")).toEqual([]);
  });

  it("a person's earlier dividend in ANOTHER account seeds the running total", () => {
    hold(2, "SDIV");
    dividend("SDIV", "2025-06-10", 60); // ₹6,000 to account 2 — under the line
    hold(3, "SDIV2");
    // A second event for the same company, held only in account 3 now.
    t.sqlite.prepare("UPDATE trades SET symbol = 'SDIV', tradingsymbol = 'SDIV' WHERE symbol = 'SDIV2'").run();
    t.sqlite.prepare("UPDATE trades SET is_open = 0 WHERE account_id = 2 AND symbol = 'SDIV'").run();
    dividend("SDIV", "2025-09-10", 60);
    expect(tdsOf("SDIV")).toEqual([{ accountId: 3, paise: -60000 }]);
  });
});

describe("Data Quality — posted TDS vs the person-level recompute (MB-F2, ruling F1)", () => {
  it("rows the writer posted under today's rule raise nothing", () => {
    select(0);
    expect(personLine()).toBeUndefined();
  });

  it("an identity edit joining two accounts AFTER posting lists the dividend that now crosses — never rewrites it", () => {
    hold(6, "JDIV");
    hold(7, "JDIV");
    dividend("JDIV", "2025-09-10", 60); // two persons then: no TDS for either
    expect(tdsOf("JDIV")).toEqual([]);
    t.sqlite.prepare("UPDATE accounts SET tax_identity = 'person y' WHERE id = 7").run();
    select(0);
    expect(personLine()?.count).toBe(1);
    expect(personLine()?.detail).toContain("JDIV");
    // Scoped (invariant 8): account 6's dividend came first and stays under the line;
    // account 7's crossed it once the two are one person.
    select(6);
    expect(personLine()).toBeUndefined();
    select(7);
    expect(personLine()?.count).toBe(1);
    // Nothing was rewritten.
    expect(tdsOf("JDIV")).toEqual([]);
    select(0);
  });
});

describe("tdsPersonMismatches — the pure check", () => {
  const row = (over: Partial<import("@/lib/analytics/data-quality").DividendLedgerRow>) => ({
    id: 1, accountId: 1, person: "P", date: "2025-09-10", fy: "2025-26", symbol: "S", type: "dividend" as const,
    source: "corporate_action", refTradeId: 1, amount: 6000, inScope: true, ...over,
  });
  it("posting order (ledger id) decides who crosses; a row the stale-threshold line lists is not listed twice", async () => {
    const pure = await import("@/lib/analytics/data-quality");
    const rows = [
      row({ id: 1, refTradeId: 1 }),
      row({ id: 2, refTradeId: 2, accountId: 2 }),
      row({ id: 3, refTradeId: 2, accountId: 2, type: "dividend_tds", amount: -500 }),
    ];
    // Expected 600 on the second; posted 500 → listed.
    expect(pure.tdsPersonMismatches(rows)).toEqual([{ dividendId: 2, fy: "2025-26", symbol: "S", posted: 500, expected: 600 }]);
    expect(pure.tdsPersonMismatches(rows, new Set([3]))).toEqual([]);
    // A manual dividend feeds the total but is never itself judged.
    expect(pure.tdsPersonMismatches([row({ id: 1, source: "manual", amount: 9000 }), row({ id: 2, amount: 2000 })]))
      .toEqual([{ dividendId: 2, fy: "2025-26", symbol: "S", posted: 0, expected: 200 }]);
  });
});

describe("getDividendSummaries buckets by the April-March year (MB-F3)", () => {
  it("a January FY start still files a February dividend in FY 2025-26 (s.194's year)", () => {
    t.db.update(t.schema.settings).set({ fyStartMonth: 1 }).run();
    select(2);
    hold(2, "FDIV");
    dividend("FDIV", "2026-02-10", 10);
    const rows = taxItr.getDividendSummaries().filter((d) => d.symbol === "FDIV");
    expect(rows.map((d) => d.fy)).toEqual(["2025-26"]);
    t.db.update(t.schema.settings).set({ fyStartMonth: 4 }).run();
    select(0);
  });
});
