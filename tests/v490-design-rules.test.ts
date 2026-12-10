/**
 * v4.9.0 W1 B-DESIGN — owner answers C4..C7 (DECISIONS 2026-12-09) and the
 * UX-13 defects (research 46). Source scans where the behaviour is a class or a
 * placement; a pure call where there is a function to call.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { drawdownBand } from "@/components/dashboard/charts";
import { moreLabel } from "@/components/layout/sidebar";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

describe("C7 drawdown = dashed running peak + shaded gap", () => {
  it("pairs each point's equity with its running peak; the gap closes at a new high", () => {
    const rows = drawdownBand([
      { date: "2026-01-01", net: 100, cum: 100, peak: 100, drawdown: 0 },
      { date: "2026-01-02", net: -40, cum: 60, peak: 100, drawdown: -40 },
      { date: "2026-01-03", net: 90, cum: 150, peak: 150, drawdown: 0 },
    ]);
    expect(rows.map((r) => r.gap)).toEqual([[100, 100], [60, 100], [150, 150]]);
    expect(rows[1]).toMatchObject({ cum: 60, peak: 100, drawdown: -40 });
  });

  it("the equity chart draws a dashed peak line and no drawdown series on the equity axis", () => {
    const src = strip(read("components/dashboard/charts.tsx"));
    const eq = src.slice(src.indexOf("export function EquityCurve"), src.indexOf("export interface UnderwaterPoint"));
    expect(eq).toMatch(/<Line[^>]*dataKey="peak"[^>]*strokeDasharray=/);
    expect(eq).toMatch(/<Area[^>]*dataKey="gap"/);
    expect(eq).not.toMatch(/dataKey="drawdown"/);
    expect(eq).not.toMatch(/type="monotone"/);
    expect(eq).toMatch(/content=\{<EquityTooltip/);
  });
});

describe("C4 charges are gold everywhere", () => {
  it("the calculator never paints a charge or the MTF interest in loss red", () => {
    const src = read("components/calculator/trade-calculator.tsx");
    const offenders = src
      .split(/\r?\n/)
      .filter((l) => /charges|Interest/.test(l) && /tone="text-loss"|tabular-nums text-loss/.test(l));
    expect(offenders).toEqual([]);
    // The MTF interest Kpi states its tone on its own line.
    expect(src).toMatch(/label="Interest"\s*value=\{formatPaise\(result\.mtfCost\.interestPaise, \{ decimals: 0 \}\)\}\s*tone="text-gold"/);
    expect(src).toMatch(/label="Round-trip charges"[^\n]*tone="text-gold"/);
    expect(src).toMatch(/label="Total charges"[^\n]*tone="text-gold"/);
  });
});

describe("C5 search = sidebar + Ctrl K only", () => {
  it("the page-header search button is gone (export deleted with its last caller) and the palette names the panel's chord", () => {
    const src = strip(read("components/system/command-palette.tsx"));
    expect(src).not.toMatch(/PaletteSearchButton/);
    expect(src).toMatch(/Open search assistant \(Ctrl\+Shift\+K\)[\s\S]{0,200}event: "vyuha:search-panel"/);
  });
});

describe("C6 one trial-banner slot", () => {
  it("ProGate's trial branch renders the shared 32 px TrialBanner", () => {
    const gate = read("components/system/pro-gate.tsx");
    expect(gate).toMatch(/<TrialBanner\b/);
    expect(gate).not.toMatch(/Pro trial — \{ent\.trialDaysLeft\}/);
    const banner = read("components/system/trial-banner.tsx");
    expect(banner).toMatch(/\bh-8\b/);
    expect(banner).toMatch(/Pro trial/);
  });
});

describe("UX-13 defects", () => {
  it("'N more…' names what it hides", () => {
    expect(moreLabel(["Lenses", "Session Plan"])).toBe("+ Lenses, Session Plan");
    expect(moreLabel(["Lenses", "Session Plan", "Atlas", "Edge"])).toBe("+ Lenses, Session Plan +2");
    expect(moreLabel([])).toBe("");
  });

  it("Sharpe is a ratio: never painted in the P&L hues", () => {
    const perf = read("app/(app)/reports/performance/page.tsx");
    const line = perf.split(/\r?\n/).find((l) => /label="Sharpe"/.test(l)) ?? "";
    expect(line).not.toMatch(/cls\(p\.sharpe\)/);
  });

  it("Sizing Lab uses the shared PageHeader inside padded chrome, and drops its bare <h1>", () => {
    const page = read("app/(app)/sizing-lab/page.tsx");
    expect(page).toMatch(/<ProGate\s+header=\{\{ title: "Sizing Lab"/);
    expect(page).toMatch(/bodyClassName="p-6"/);
    expect(read("components/sizing/lab-client.tsx")).not.toMatch(/<h1/);
  });

  it("Import's two tabs carry lucide icons, not emoji", () => {
    const src = read("components/import/import-client.tsx");
    expect(src).not.toMatch(/[\u{1F4D7}\u{1F4D8}]/u);
    expect(src).toMatch(/<ListOrdered [^>]*\/> Transactions \/ Tradebook/);
    expect(src).toMatch(/<FileText [^>]*\/> P&amp;L Statement/);
  });

  it("KPI cards no longer lift on hover", () => {
    expect(read("components/kpi-card.tsx")).not.toMatch(/hover:-translate-y/);
  });
});
