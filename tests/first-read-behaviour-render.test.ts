import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FirstReadBehaviourLine } from "@/components/dashboard/getting-started-strip";

/** v4.9.0 W2 UX-02 render — the behaviour sentence with its grade chip; the scope line names the VIEW. */

const render = (props: Parameters<typeof FirstReadBehaviourLine>[0]) =>
  renderToStaticMarkup(React.createElement(FirstReadBehaviourLine, props));

describe("FirstReadBehaviourLine", () => {
  it("a finding: headline, the Clinic's grade badge, provenance, the account scope and the link", () => {
    const out = render({
      behaviour: { kind: "finding", label: "x", grade: "likely", headline: "Later trades of the day: a likely gap", provenanceLine: "R from plan on 60" },
      scope: "account",
    });
    expect(out).toContain("Later trades of the day: a likely gap");
    expect(out).toContain('data-grade="likely"');
    expect(out).toContain("R from plan on 60");
    expect(out).toContain("this account&#x27;s whole book");
    expect(out).toContain('href="/reports/edge-clinic"');
  });

  // W2 gate (Playwright, 2026-12-10): GradeBadge renders a <div>; inside a <p> it is invalid nesting and a hydration error on /.
  it("never nests the grade badge (a div) inside a <p>", () => {
    for (const behaviour of [
      { kind: "finding", label: "x", grade: "likely", headline: "h", provenanceLine: "p" },
      { kind: "needs-trades", grade: "insufficient", tradesStillNeeded: 3, closedTrades: 1 },
    ] as const) {
      const out = render({ behaviour, scope: "account" } as Parameters<typeof FirstReadBehaviourLine>[0]);
      expect(out).not.toMatch(/<p[^>]*>(?:(?!<\/p>)[\s\S])*<div/);
    }
  });

  it("All accounts (one tax person): never 'this account'", () => {
    const out = render({ behaviour: { kind: "needs-trades", grade: "insufficient", tradesStillNeeded: 16, closedTrades: 14 }, scope: "person-all-accounts" });
    expect(out).toContain("The Edge Clinic needs 16 more trades");
    expect(out).toContain("every account of this tax person");
    expect(out).not.toContain("this account&#x27;s");
  });

  it("not computed: says so", () => {
    expect(render({ behaviour: { kind: "not-computed" }, scope: "account" })).toContain("No Edge Clinic reading yet");
  });
});
