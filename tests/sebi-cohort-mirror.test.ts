import { describe, expect, it } from "vitest";
import {
  cohortMirror,
  fnoNetByFy,
  fyOfIso,
  pickCohortYear,
  studyFyLabel,
  COHORT_COPY,
  SEBI_FNO_FACTS,
  type CohortTrade,
} from "@/lib/analytics/sebi-reality";

/** v4.9.0 W2 FE-06 — binary placement beside SEBI's FY26 loss-making share; never a percentile or rank. */

const t = (segment: string, netPnl: number, fyDate: string | null, isOpen = false): CohortTrade => ({
  segment, netPnl, grossPnl: netPnl, chargesTotal: 0, isOpen, fyDate,
});

describe("FY bucketing", () => {
  it("April starts the FY; SEBI's FY2026 is the tax pages' 2025-26", () => {
    expect(fyOfIso("2026-03-31")).toBe("2025-26");
    expect(fyOfIso("2026-04-01")).toBe("2026-27");
    expect(fyOfIso("31-03-2026")).toBe("2025-26"); // 4.2.x day-first, read as a day
    expect(fyOfIso("not a date")).toBeNull();
    expect(studyFyLabel(SEBI_FNO_FACTS)).toBe("2025-26");
  });

  it("closed F&O only, per FY, after charges; undated counted, never placed", () => {
    const r = fnoNetByFy([
      t("index_option", -500, "2025-06-10"),
      t("future", 200, "2025-11-03"),
      t("equity_delivery", 99999, "2025-07-01"),
      t("stock_option", 700, "2026-05-01"),
      t("index_option", -50, "2026-05-02", true),
      t("index_option", 10, null),
    ]);
    expect(r.years).toEqual([
      { fy: "2026-27", fnoNet: 700, closedFno: 1 },
      { fy: "2025-26", fnoNet: -300, closedFno: 2 },
    ]);
    expect(r.undated).toBe(1);
    expect(pickCohortYear(r.years)).toEqual({ fy: "2025-26", fnoNet: -300, closedFno: 2 });
    expect(pickCohortYear([{ fy: "2026-27", fnoNet: 5, closedFno: 1 }])?.fy).toBe("2026-27");
  });
});

describe("cohortMirror", () => {
  it("a net loss sits in the 87.7% group — binary, with the scope stated", () => {
    const m = cohortMirror({ fy: "2025-26", fnoNet: -300, closedFno: 2 }, { kind: "account" });
    expect(m).toMatchObject({ kind: "placed", side: "loss-making", groupPct: 87.7, scopeLine: COHORT_COPY.scopeAccount });
    if (m.kind !== "placed") return;
    expect(m.line).toBe("FY 2025-26: a net loss after charges on F&O — the group SEBI found 87.7% of individual F&O traders in, in FY2026.");
  });

  it("break-even is NOT loss-making (SEBI: net loss after costs) — the 12.3% group", () => {
    const m = cohortMirror({ fy: "2025-26", fnoNet: 0, closedFno: 3 }, { kind: "person-all-accounts" });
    expect(m).toMatchObject({ kind: "placed", side: "not-loss-making", groupPct: 12.3, scopeLine: COHORT_COPY.scopePerson });
  });

  it("All accounts over more than one tax person: no figure, pick an account (invariant 6)", () => {
    const m = cohortMirror({ fy: "2025-26", fnoNet: -300, closedFno: 2 }, { kind: "many-persons" });
    expect(m).toEqual({ kind: "pick-account", line: COHORT_COPY.pickAccount });
    expect(JSON.stringify(m)).not.toContain("-300");
  });

  it("never a percentile, a rank or a 'top/bottom x%' anywhere in the copy", () => {
    const lines = [
      cohortMirror({ fy: "2025-26", fnoNet: -1, closedFno: 1 }, { kind: "account" }),
      cohortMirror({ fy: "2025-26", fnoNet: 1, closedFno: 1 }, { kind: "account" }),
    ].map((m) => JSON.stringify(m));
    for (const s of [...lines, ...Object.values(COHORT_COPY)]) {
      expect(s).not.toMatch(/percentile|rank|top \d|bottom \d|better than|worse than/i);
    }
  });

  it("no closed F&O: says so", () => {
    expect(cohortMirror(null, { kind: "account" })).toEqual({ kind: "no-fno", line: COHORT_COPY.noFno });
  });
});
