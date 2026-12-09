import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SebiRealityCard } from "@/components/reports/sebi-reality-card";
import { cohortMirror, computeFnoReality, type CohortMirror } from "@/lib/analytics/sebi-reality";

/** v4.9.0 W2 FE-06 render — the mirror on the SEBI card names the VIEW; two persons get the picker, no figure. */

const reality = computeFnoReality([]);
const html = (cohort?: CohortMirror) => renderToStaticMarkup(React.createElement(SebiRealityCard, { reality, cohort }));

describe("SebiRealityCard cohort mirror", () => {
  it("one account: the line and 'This account only'", () => {
    const out = html(cohortMirror({ fy: "2025-26", fnoNet: -10, closedFno: 1 }, { kind: "account" }));
    expect(out).toContain('data-cohort="loss-making"');
    expect(out).toContain("This account only");
  });

  it("All accounts over one tax person: the view, never 'this account'", () => {
    const out = html(cohortMirror({ fy: "2025-26", fnoNet: 5, closedFno: 1 }, { kind: "person-all-accounts" }));
    expect(out).toContain('data-cohort="not-loss-making"');
    expect(out).toContain("Every account of this tax person");
    expect(out.toLowerCase()).not.toContain("this account only");
  });

  it("All accounts over two persons: the picker line, no FY figure", () => {
    const out = html(cohortMirror({ fy: "2025-26", fnoNet: -10, closedFno: 1 }, { kind: "many-persons" }));
    expect(out).toContain("pick an account");
    expect(out).not.toContain("FY 2025-26");
  });

  it("no cohort prop: the card is unchanged (no mirror block)", () => {
    expect(html()).not.toContain("data-cohort");
  });
});
