import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KpiCard } from "@/components/kpi-card";
import type { EvidenceResult } from "@/lib/analytics/evidence";

/** v4.9.0 W2 FE-07 — the chip slot on KpiCard: an interval, or the reason there is none. */

const html = (evidence?: EvidenceResult | null) =>
  renderToStaticMarkup(React.createElement(KpiCard, { label: "Win rate", value: "55%", evidence }));

describe("KpiCard evidence chip", () => {
  it("a rate renders its 95% bounds, trades and days, and no grade word", () => {
    const out = html({ lo: 0.42, hi: 0.61, grade: null, n: 60, clusters: 12, kind: "rate" });
    expect(out).toContain("95% 42% to 61%");
    expect(out).toContain("60 trades, 12 days");
    expect(out).not.toContain("zero");
  });

  it("a mean renders rupees and its grade against zero", () => {
    const out = html({ lo: -120, hi: 340, grade: "spans-zero", n: 60, clusters: 12, kind: "mean" });
    expect(out).toContain("spans zero");
    expect(out).toContain("₹");
  });

  it("too few days: the reason, never a number", () => {
    const out = html({ none: "too-few-days", n: 40, clusters: 3 });
    expect(out).toContain("too few days to read — 40 trades over 3 days; an interval needs 10");
    expect(out).not.toContain("95%");
  });

  it("evidenceLabel names the estimate (the expectancy chip under the profit-factor card)", () => {
    const out = renderToStaticMarkup(React.createElement(KpiCard, {
      label: "Profit factor", value: "1.4", evidenceLabel: "Expectancy",
      evidence: { lo: -120, hi: 340, grade: "spans-zero", n: 60, clusters: 12, kind: "mean" },
    }));
    expect(out).toContain("Expectancy 95% ");
  });

  it("no evidence prop (the free wire): no chip at all", () => {
    expect(html(null)).not.toContain("data-evidence");
    expect(html(undefined)).not.toContain("data-evidence");
  });
});
