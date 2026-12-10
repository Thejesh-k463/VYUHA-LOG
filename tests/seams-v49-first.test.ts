import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";
import {
  loadOracleConsumers, seedOracleBook, selectOracleAccount, ORACLE_A1, ORACLE_A2, ORACLE_A3, ORACLE_FY,
  ORACLE_HEADER_P1, ORACLE_HEADER_P2, type OracleBook,
} from "./helpers/oracle-book";
// Pure (no DB): safe as a static import.
import { buildFirstRead, FIRST_READ_HEADS } from "@/lib/domain/first-read";

/**
 * v4.9.0 W1 B-FIRST (UX-04) seam — the dashboard's First read EQUALS the
 * /reports/tax heads to the paisa on the oracle book (tests/helpers/
 * oracle-book.ts), in every view the switcher offers:
 *
 *   First read (lib/queries/first-read.ts getFirstRead)
 *     == getFySummaries (lib/queries/tax-itr.ts, which the page now calls)
 *     == the page's ORIGINAL composition, re-stated here from its parts:
 *        taxByFy([...taxRows, ...ipoTaxRows], fyStartMonth, currentFy)
 *     == the oracle's own expected person figure (fyRealised)
 *
 * Accounts 1 and 2 are ONE person; account 3 is another; All accounts over two
 * persons yields NO figure and a picker (invariant 6). ONE temp database.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

let t: TempDb;
let book: OracleBook;
let fr: typeof import("@/lib/queries/first-read");
let taxItr: typeof import("@/lib/queries/tax-itr");
let tax: typeof import("@/lib/analytics/tax");
let settingsQ: typeof import("@/lib/queries/settings");

beforeAll(async () => {
  t = await openTempDb("seams-v49-first", { seed: true });
  await loadOracleConsumers();
  fr = await import("@/lib/queries/first-read");
  taxItr = await import("@/lib/queries/tax-itr");
  tax = await import("@/lib/analytics/tax");
  settingsQ = await import("@/lib/queries/settings");
  book = await seedOracleBook(t);
}, 120_000); // measured 1.9 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

/** The page's composition BEFORE the extraction, from its own parts. */
function pageRowsAsBuilt() {
  const base = taxItr.getTaxBase(null);
  const fyStart = settingsQ.getSettings()?.fyStartMonth ?? 4;
  return tax.taxByFy([...base.taxRows, ...base.ipoTaxRows], fyStart, tax.currentFy(fyStart));
}

describe("First read == /reports/tax heads, to the paisa (oracle book)", () => {
  it.each([
    ["account 1 (person 1)", ORACLE_A1, ORACLE_HEADER_P1, "a1"],
    ["account 2 (person 1, same pack)", ORACLE_A2, ORACLE_HEADER_P1, "a2"],
    ["account 3 (person 2)", ORACLE_A3, ORACLE_HEADER_P2, "a3"],
  ] as const)("%s", (_label, acct, header, view) => {
    selectOracleAccount(t, acct);
    const v = fr.getFirstRead();
    expect(v.kind).toBe("read");
    if (v.kind !== "read") return;
    expect(v.scopeLine).toBe(header);

    const summaries = taxItr.getFySummaries(null);
    expect(summaries, "the extraction is the page's composition, row for row").toEqual(pageRowsAsBuilt());
    const fy = summaries.find((r) => r.fy === v.read.fy)!;
    expect(v.read.fy).toBe(ORACLE_FY);
    expect(v.read.net).toBe(fy.totalRealised);
    expect(v.read.charges).toBe(fy.charges);
    expect(v.read.trades).toBe(fy.trades);
    expect(v.read.gross).toBe(Math.round((fy.totalRealised + fy.charges) * 100) / 100);
    for (const h of FIRST_READ_HEADS) {
      const shown = v.read.heads.find((x) => x.key === h.key)?.amount ?? 0;
      expect(shown, `${h.label}`).toBe(fy[h.key]);
    }
    expect(v.read.addedBack).toBe(Math.round((fy.sttAddedBack + fy.notDeductedMtf) * 100) / 100);
    // …and the oracle's own statement of this person's FY net.
    expect(v.read.net).toBe(book.expected[view].person.fyRealised[ORACLE_FY]);
  });

  it("All accounts over two tax persons: NO figure, a picker (invariant 6)", () => {
    selectOracleAccount(t, 0);
    const v = fr.getFirstRead();
    expect(v.kind).toBe("choose-person");
    expect(JSON.stringify(v)).not.toMatch(/"net"|"gross"/);
  });

  it("an empty book reads no First read rather than a zero", () => {
    expect(buildFirstRead([])).toBeNull();
  });
});

describe("first_read_seen_at — 'Got it' stamps once", () => {
  it("unseen, then seen; a second mark keeps the first time", () => {
    expect(fr.firstReadSeen()).toBe(false);
    const a = fr.markFirstReadSeen(new Date("2026-12-10T01:00:00.000Z"));
    const b = fr.markFirstReadSeen(new Date("2026-12-11T01:00:00.000Z"));
    expect(a).toBe("2026-12-10T01:00:00.000Z");
    expect(b).toBe(a);
    expect(fr.firstReadSeen()).toBe(true);
  });
});
