import { describe, expect, it } from "vitest";
import { assessDataQuality, staleThresholdTdsRows, STALE_TDS_HREF, type QualityInputs, type StoredDividendTdsRow } from "@/lib/analytics/data-quality";
import { tdsThresholdFor } from "@/lib/analytics/dividend-tds";

/**
 * v4.9.0 W1 (routed from W0 B-TAX D4). Before D4 the corporate-action writer
 * posted dividend TDS at one flat threshold and stamped it into the note
 * ("… (FY 2025-26 aggregate crossed ₹5,000)"); D4 made the threshold FY-dependent
 * (`tdsThresholdFor`). Rows ALREADY STORED under the old figure in an FY whose
 * threshold differs are listed by Data Quality — never rewritten. The brief's
 * "undo + re-apply" remedy names an action the tree lacks (no undo of an applied
 * event; a re-apply matches TODAY's open positions), so the line says to correct
 * the entry in Cash against the TDS statement instead.
 */

const inr = (n: number) => n.toLocaleString("en-IN");
/** The writer's own note shape (lib/corporate-actions-apply.ts), with the threshold it stated. */
const note = (fy: string, stated: number) => `TCS TDS @10% on dividend (FY ${fy} aggregate crossed ₹${inr(stated)})`;
const OLD_FLAT = tdsThresholdFor("2024-25"); // the pre-D4 flat figure is the old regime's threshold

const base: QualityInputs = {
  trades: [],
  markedTradeIds: new Set(),
  knownSymbols: new Set(),
  ipoLinkedTradeIds: new Set(),
  staleMtmCount: 0,
  missingAttachmentFiles: 0,
};

describe("staleThresholdTdsRows", () => {
  const rows: StoredDividendTdsRow[] = [
    { id: 1, fy: "2025-26", symbol: "TCS", note: note("2025-26", OLD_FLAT) }, // old flat, new FY → stale
    { id: 2, fy: "2026-27", symbol: "INFY", note: note("2026-27", OLD_FLAT) }, // later FY, still stale
    { id: 3, fy: "2024-25", symbol: "ITC", note: note("2024-25", OLD_FLAT) }, // the old FY's own threshold → fine
    { id: 4, fy: "2025-26", symbol: "TCS", note: note("2025-26", tdsThresholdFor("2025-26")) }, // posted after D4 → fine
    { id: 5, fy: "2025-26", symbol: "SBIN", note: "TDS per broker statement" }, // states no threshold → never claimed
    { id: 6, fy: "2025-26", symbol: "SBIN", note: null },
  ];

  it("the old regime and the new one really differ (else this check is vacuous)", () => {
    expect(tdsThresholdFor("2025-26")).not.toBe(OLD_FLAT);
  });

  it("flags exactly the rows whose stated threshold is not their FY's", () => {
    expect(staleThresholdTdsRows(rows).map((r) => r.id)).toEqual([1, 2]);
  });
});

describe("assessDataQuality — the stored-TDS line", () => {
  it("is absent with no stored rows, and absent when every row states its FY's threshold", () => {
    const codes = (i: QualityInputs) => assessDataQuality(i).issues.map((x) => x.code);
    expect(codes(base)).not.toContain("dividend_tds_threshold");
    expect(codes({ ...base, storedDividendTds: [{ id: 9, fy: "2025-26", symbol: "TCS", note: note("2025-26", tdsThresholdFor("2025-26")) }] })).not.toContain(
      "dividend_tds_threshold",
    );
  });

  it("lists the stale rows as ONE warning with the undo + re-apply remedy, never a rewrite", () => {
    const report = assessDataQuality({
      ...base,
      storedDividendTds: [
        { id: 1, fy: "2025-26", symbol: "TCS", note: note("2025-26", OLD_FLAT) },
        { id: 2, fy: "2025-26", symbol: "INFY", note: note("2025-26", OLD_FLAT) },
      ],
    });
    const issue = report.issues.find((x) => x.code === "dividend_tds_threshold");
    expect(issue).toBeDefined();
    expect(issue!.severity).toBe("warning");
    expect(issue!.count).toBe(2);
    expect(issue!.href).toBe(STALE_TDS_HREF);
    expect(issue!.detail).toMatch(/correct or delete the entry in Cash/);
    expect(issue!.detail).toMatch(/Nothing is rewritten automatically/);
    // the tree has no undo of an applied event, and a re-apply reads TODAY's open positions
    expect(issue!.detail).toMatch(/re-applying the event is no remedy/);
    expect(issue!.detail).toContain("INFY, TCS");
    // ledger ids are not trade ids — they must not inflate the affected-trades count
    expect(issue!.ids).toEqual([]);
    expect(report.affected).toBe(0);
  });
});
