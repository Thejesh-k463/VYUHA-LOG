import { describe, expect, it } from "vitest";
import { behaviourScopeLine, firstReadBehaviour, needsTradesLine, FIRST_READ_BEHAVIOUR_COPY } from "@/lib/domain/first-read";
import { CLINIC_CARD_MISSING, CLINIC_CARD_ENGINE_CHANGED, type ClinicCard } from "@/lib/analytics/edge-clinic-contract";

/** v4.9.0 W2 UX-02 remainder — the First read's ONE behaviour sentence is the Clinic's graded reading, never advice. */

const teaser = (tradesStillNeeded: number | null) => ({
  grade: "insufficient" as const, headline: "—", tradesStillNeeded, closedTrades: 14, provenanceLine: "R from plan on 14",
});
const finding = (over: Partial<NonNullable<ClinicCard["finding"]>> = {}) => ({
  label: "Later trades of the day", grade: "likely" as const, verb: "test" as const,
  headline: "Later trades of the day in equity: a likely gap of −₹420 per trade, not yet established",
  provenanceLine: "R from plan on 60", ...over,
});
const card = (over: Partial<ClinicCard>): ClinicCard => ({ hasReport: true, computedAt: "2026-12-09T10:00:00Z", finding: null, teaser: null, ...over });

describe("firstReadBehaviour", () => {
  it("a graded, non-imperative finding is the sentence, with its grade as the chip", () => {
    const b = firstReadBehaviour(card({ finding: finding(), teaser: teaser(null) }));
    expect(b).toEqual({
      kind: "finding", label: "Later trades of the day", grade: "likely",
      headline: "Later trades of the day in equity: a likely gap of −₹420 per trade, not yet established",
      provenanceLine: "R from plan on 60",
    });
  });

  it("NEVER ADVICE: an imperative finding is skipped for the teaser's trades-still-needed", () => {
    const b = firstReadBehaviour(card({ finding: finding({ verb: "imperative", grade: "established", headline: "Stop trading after 2 pm" }), teaser: teaser(16) }));
    expect(b).toEqual({ kind: "needs-trades", grade: "insufficient", tradesStillNeeded: 16, closedTrades: 14 });
    expect(JSON.stringify(b)).not.toContain("Stop");
  });

  it("an insufficient finding (headline —) is no sentence", () => {
    expect(firstReadBehaviour(card({ finding: finding({ grade: "insufficient", verb: "none", headline: "—" }), teaser: teaser(null) }))).toBeNull();
  });

  it("no cached report, or another engine's: says so, never a figure", () => {
    expect(firstReadBehaviour(CLINIC_CARD_MISSING)).toEqual({ kind: "not-computed" });
    expect(firstReadBehaviour(CLINIC_CARD_ENGINE_CHANGED)).toEqual({ kind: "not-computed" });
  });

  it("copy is descriptive (no imperative verb opens a sentence)", () => {
    expect(needsTradesLine(1)).toBe("The Edge Clinic needs 1 more trade before it can read a behaviour from this book.");
    expect(needsTradesLine(16)).toBe("The Edge Clinic needs 16 more trades before it can read a behaviour from this book.");
    expect(behaviourScopeLine("account")).toContain("this account's");
    // All accounts (one tax person): the VIEW, never "this account".
    expect(behaviourScopeLine("person-all-accounts")).not.toContain("this account");
    expect(behaviourScopeLine("person-all-accounts")).toContain("every account of this tax person");
    for (const s of [behaviourScopeLine("account"), FIRST_READ_BEHAVIOUR_COPY.notComputed]) {
      expect(s).not.toMatch(/^(Stop|Trade|Size|Cut|Avoid|Take|Do|Don't)\b/);
    }
  });
});
