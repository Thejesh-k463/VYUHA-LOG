import { describe, it, expect } from "vitest";
import { ivRankReport } from "@/lib/analytics/options-seller-depth";
import { HELP_ENTRIES } from "@/lib/domain/help-content";

// v4.9.0 W0 LB-02 (owner A9): the figure is a min–max RANK
// ((iv − lo) / (hi − lo) × 100), not a percentile — the copy says so.
describe("IV rank is called a rank, not a percentile", () => {
  it("the report's note and the help entry never call it a percentile of the entries", () => {
    const note = ivRankReport([]).note;
    expect(note).toContain("between the lowest (0) and highest (100)");
    expect(note).not.toMatch(/is a percentile/);
    const help = HELP_ENTRIES.flatMap((e) => [...e.body, ...(e.refusals ?? [])]).join(" ");
    expect(help).not.toContain("IV rank is a percentile");
  });
});
