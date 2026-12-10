import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  METRIC_HELP,
  METRIC_HELP_IDS,
  metricCaveatLine,
  metricDetail,
  metricGlossary,
  type MetricHelpId,
} from "@/lib/domain/metric-help";

/**
 * Drift test in the help-content.ts style: the registry describes the KPIs the
 * pages actually render, in both directions. The pages call the adapters with
 * LITERAL ids (`metricDetail("sharpe", …)`, `metricGlossary([…])`,
 * `metricCaveatLine("replayEod")`, `also: […]`), so parsing the two page
 * sources is the cheapest honest join — no extra export shape smuggled through
 * a Next page file.
 */

const PAGES = [
  join(process.cwd(), "app/(app)/reports/performance/page.tsx"),
  // v4.6.0 W3: the Scaling & Replay screen is the Edge Clinic's tab body now.
  join(process.cwd(), "app/reports/edge-clinic/_tabs/scaling.tsx"),
  // v3.7 — the Trade Review Desk: the Process Score card carries a
  // `metricDetail` drill-down and each of the five component rows a
  // `metricCaveatLine`, so all six ids are literal in this page.
  join(process.cwd(), "app/(app)/review/page.tsx"),
];

function usedIds(): Set<string> {
  const ids = new Set<string>();
  for (const p of PAGES) {
    const src = readFileSync(p, "utf8");
    for (const m of src.matchAll(/metric(?:Detail|CaveatLine)\(\s*"([a-zA-Z0-9]+)"/g)) ids.add(m[1]);
    for (const m of src.matchAll(/(?:metricGlossary\(\s*\[|also:\s*\[)([^\]]*)\]/g)) {
      for (const q of m[1].matchAll(/"([a-zA-Z0-9]+)"/g)) ids.add(q[1]);
    }
  }
  return ids;
}

describe("the registry and the pages agree, exactly", () => {
  const used = usedIds();

  it("every metric id the pages render has a registry entry", () => {
    const registry = new Set<string>(METRIC_HELP_IDS);
    const ghosts = [...used].filter((id) => !registry.has(id));
    expect(ghosts, `pages render ids the registry does not know: ${ghosts.join(", ")}`).toEqual([]);
  });

  it("every registry entry is rendered somewhere", () => {
    const orphans = METRIC_HELP_IDS.filter((id) => !used.has(id));
    expect(orphans, `registry entries no page renders: ${orphans.join(", ")}`).toEqual([]);
  });

  it("the pages actually render explainers (the parse found ids)", () => {
    // Guards the drift test itself: if a refactor changes the call shapes so
    // the regexes match nothing, both set-difference tests above would pass
    // vacuously on one side.
    expect(used.size).toBeGreaterThanOrEqual(20);
  });
});

describe("every entry keeps the house rules", () => {
  it("all five fields are substantial strings", () => {
    for (const id of METRIC_HELP_IDS) {
      const e = METRIC_HELP[id];
      for (const field of ["title", "meaning", "formula", "healthyRange", "caveat", "whatToDo"] as const) {
        expect(e[field].length, `${id}.${field}`).toBeGreaterThan(20);
      }
    }
  });

  it("healthyRange is always a hedged heuristic with its assumption stated", () => {
    for (const id of METRIC_HELP_IDS) {
      const h = METRIC_HELP[id].healthyRange;
      expect(h, `${id}.healthyRange must be phrased as a common reading`).toMatch(/commonly|typically/i);
      expect(h, `${id}.healthyRange must state what it depends on / assumes`).toMatch(/depend|assum/i);
    }
  });

  // The prescriptive net. Contractions used to slip through because the old
  // pattern required a literal space after "you" — "you'd need to", "you've
  // got to", "you'll want/need/have to" and "you're supposed to" all evaded
  // /\byou (should|must|need to|have to)\b/. The optional contraction group
  // plus the extra advice verbs close that hole.
  const PRESCRIPTIVE =
    /\byou(?:'d|'ll|'ve|'re)?\s+(?:should|must|(?:need|have|want|got|ought)\s+to|supposed\s+to)\b/i;

  it("whatToDo is descriptive, never prescriptive", () => {
    for (const id of METRIC_HELP_IDS) {
      const w = METRIC_HELP[id].whatToDo;
      expect(w, `${id}.whatToDo`).not.toMatch(PRESCRIPTIVE);
    }
  });

  it("the prescriptive net catches contraction phrasing (red-on-revert)", () => {
    // These are the exact shapes that evaded the old space-requiring regex.
    // If someone narrows PRESCRIPTIVE back, this test goes red first.
    const banned = [
      "You'd need to cut size here",
      "you've got to respect the stop",
      "You'll want to review these",
      "you'll need to add a stop",
      "you'll have to size down",
      "you're supposed to wait for confirmation",
      "you should stop trading after a loss",
      "you must add stops",
    ];
    for (const s of banned) expect(s, s).toMatch(PRESCRIPTIVE);
    // Descriptive uses of the same words stay legal.
    const legal = [
      "you have 12 losers with a stop recorded",
      "if you review the tape, the pattern is visible",
      "your record shows the gap narrowing",
      "traders who cut size here kept more of the edge",
    ];
    for (const s of legal) expect(s, s).not.toMatch(PRESCRIPTIVE);
  });

  // v4.4.0 wave A (owner ruling Q3, "your own arithmetic + cited facts"). A
  // healthyRange states something always true of the USER'S OWN figures, and
  // may carry a fact about other traders ONLY with its source and year. It may
  // never publish a band this codebase cannot derive — "viable above ~1.25",
  // "under ~20%", "~15–20% annualised" were all invented denominators
  // (AGENTS.md invariant 6), and one research doc's guess becomes a cited
  // "fact" within a year of shipping.
  //
  // "Cited" = a source NAME from the verified list plus a 4-digit year in the
  // same healthyRange. Two shapes are checked:
  //   1. a band shape — "~N", a numeric range, or a judgement word next to a
  //      number ("viable above 1.25", "healthy above ~1");
  //   2. a population claim — a number in a field that also speaks about
  //      traders/funds/studies, i.e. a fact about people other than the user.
  const BAND =
    /~\s*\d|\b\d+(?:\.\d+)?\s*%?\s*(?:–|—)\s*\d+(?:\.\d+)?\s*%|\b(?:viable|healthy|respectable|decent|strong|acceptable|optimal|ideal|good)\b[^.]{0,40}?\d|\d[^.]{0,40}?\b(?:viable|healthy|respectable|decent|strong|acceptable|optimal|ideal)\b/i;
  // "fund" alone is excluded deliberately — it is a verb here ("a p5 year you
  // could fund"); the claim this guard is after is one about OTHER people.
  const POPULATION = /\b(?:traders?|fund managers?|studies|study|industry|most people)\b/i;
  const SOURCE = /\b(?:SEBI|Zerodha Varsity|Varsity|Nithin Kamath|@yashstocks|@JayneshKasliwal|ICAI)\b/;
  const YEAR = /\b(?:19|20)\d{2}\b/;
  const cited = (h: string) => SOURCE.test(h) && YEAR.test(h);

  it("no healthyRange publishes an uncited numeric band", () => {
    for (const id of METRIC_HELP_IDS) {
      const h = METRIC_HELP[id].healthyRange;
      if (BAND.test(h)) {
        expect(cited(h), `${id}.healthyRange states a band with no source+year: ${h}`).toBe(true);
      }
      if (POPULATION.test(h) && /\d/.test(h)) {
        expect(
          cited(h),
          `${id}.healthyRange makes a numeric claim about other traders with no source+year: ${h}`,
        ).toBe(true);
      }
    }
  });

  it("the band net catches the bands this wave deleted (red-on-revert)", () => {
    const deleted = [
      "Commonly read as viable above ~1.25 and strong above ~2 — it depends on sample size.",
      "Risk-focused traders commonly try to keep it under ~20% of equity — it depends on leverage.",
      "Equity indices commonly run ~15–20% annualised; it depends on the capital base.",
      "Commonly read as good above 50% — but it depends on trading style.",
      "In fund literature above 1 is commonly called decent and above 2 strong; it assumes a daily series.",
      "Commonly read as healthy when comfortably above ~1 — it depends on style.",
    ];
    for (const s of deleted) expect(BAND.test(s) && !cited(s), s).toBe(true);
    // A cited fact about other traders, and the user's own arithmetic, stay legal.
    expect(
      cited("SEBI found 93% of individual F&O traders lost money over FY22–FY24 (SEBI, 2024)."),
    ).toBe(true);
    expect(BAND.test("Above 1.0 the book made money after charges — arithmetic, not a target.")).toBe(false);
  });

  it("keeps the house voice — no marketing superlatives", () => {
    for (const id of METRIC_HELP_IDS) {
      const e = METRIC_HELP[id];
      const text = [e.title, e.meaning, e.formula, e.healthyRange, e.caveat, e.whatToDo].join(" ").toLowerCase();
      expect(text, id).not.toMatch(/world[- ]class|revolutionary|best[- ]in[- ]class|amazing/);
    }
  });

  it("states the risk-free rate ONLY via the {riskFreePct} placeholder — never a hardcoded second copy", () => {
    const needRf: MetricHelpId[] = [];
    for (const id of METRIC_HELP_IDS) {
      const e = METRIC_HELP[id];
      const text = [e.title, e.meaning, e.formula, e.healthyRange, e.caveat, e.whatToDo].join(" ");
      expect(text, `${id} hardcodes a risk-free rate`).not.toMatch(/7\s*%/);
      if (text.includes("{riskFreePct}")) needRf.push(id);
    }
    // The entries that reference the rate — the page supplies it from RISK_FREE.
    expect(needRf.sort()).toEqual(["alpha", "sharpe", "sortino"]);
  });
});

describe("label honesty — the explainers state the verified conventions", () => {
  it("names BOTH max-drawdown conventions, each in its own entry", () => {
    // The performance card: %-of-equity daily walk, with the dashboard's
    // trade-by-trade convention named as the other one.
    expect(METRIC_HELP.maxDrawdown.formula).toMatch(/dashboard/i);
    expect(METRIC_HELP.maxDrawdown.formula).toMatch(/peak/i);
    // The share-card ₹ figure: same daily walk; the dashboard's differs.
    expect(METRIC_HELP.shareMaxDrawdown.formula).toMatch(/trade by trade from zero/i);
  });

  it("expectancy is ₹ per priced closed trade, NOT R-expectancy", () => {
    expect(METRIC_HELP.expectancy.meaning).toMatch(/NOT R-expectancy/);
    expect(METRIC_HELP.expectancy.meaning).toMatch(/Avg R/);
    expect(METRIC_HELP.avgR.meaning).toMatch(/THE R figure/);
  });

  // v4.4.0 D4 — A DELIBERATE EXCEPTION to "fix the prose, not the expectation"
  // (pack §8 R2). These pins used to demand a literal /252/; they were
  // REWRITTEN rather than the prose fitted to them, because the maths no longer
  // uses 252: annualisation takes the bundled NSE calendar's trading days for
  // the series' year (245 in 2026) and falls back to 252 only as a LABELLED
  // convention for an uncovered year. A literal 252 in the help would state a
  // basis the page does not compute on — so the basis arrives ONLY through the
  // `{tradingDays}` placeholder, from the same value the page passes the maths.
  it("Sharpe/Sortino/volatility admit the realised-only series and state the √{tradingDays} basis", () => {
    for (const id of ["sharpe", "sortino", "volatility"] as const) {
      const e = METRIC_HELP[id];
      expect(`${e.formula} ${e.caveat}`, id).toMatch(/realised|days with realised P&L/i);
      expect(`${e.formula} ${e.caveat}`, id).toMatch(/√\{tradingDays\}/);
    }
    expect(METRIC_HELP.sharpe.caveat).toMatch(/limited/i);
  });

  it("no entry hardcodes 252 — the annualisation basis arrives ONLY via {tradingDays}", () => {
    const needDays: MetricHelpId[] = [];
    for (const id of METRIC_HELP_IDS) {
      const e = METRIC_HELP[id];
      const text = [e.title, e.meaning, e.formula, e.healthyRange, e.caveat, e.whatToDo].join(" ");
      expect(text, `${id} hardcodes a trading-day count`).not.toMatch(/\b252\b/);
      if (text.includes("{tradingDays}")) needDays.push(id);
    }
    expect(needDays.sort()).toEqual(["alpha", "sharpe", "sortino", "volatility"]);
  });

  it("an annualised entry refuses to render without {tradingDays}", () => {
    expect(() => metricDetail("volatility")).toThrow(/tradingDays/);
    expect(() => metricDetail("sharpe", { vars: { riskFreePct: "7%" } })).toThrow(/tradingDays/);
    expect(() => metricDetail("alpha", { vars: { riskFreePct: "7%" } })).toThrow(/tradingDays/);
    const d = metricDetail("alpha", { vars: { riskFreePct: "7%", tradingDays: "245" } });
    expect(JSON.stringify(d)).toContain("daily α × 245");
    expect(JSON.stringify(d)).not.toContain("{tradingDays}");
  });

  it("alpha admits arithmetic annualisation, not geometric", () => {
    expect(METRIC_HELP.alpha.formula).toMatch(/arithmetic/i);
    expect(METRIC_HELP.alpha.formula).toMatch(/NOT geometrically/i);
  });

  it("profit factor documents the ∞-free-of-error handling", () => {
    expect(METRIC_HELP.profitFactor.formula).toMatch(/∞/);
    expect(METRIC_HELP.profitFactor.formula).toMatch(/no losing trades/i);
  });

  it("the replay entry states the EOD caveat", () => {
    expect(metricCaveatLine("replayEod")).toMatch(/end-of-day|EOD/i);
    expect(metricCaveatLine("replayEod")).toMatch(/intraday path/i);
  });
});

describe("the adapters", () => {
  it("metricDetail produces the KpiDetail row shape with all four sections", () => {
    const d = metricDetail("calmar");
    expect(d.title).toBe(METRIC_HELP.calmar.title);
    expect(d.summary).toBe(METRIC_HELP.calmar.meaning);
    expect(d.rows.map((r) => r.label)).toEqual([
      "How it's computed",
      "Commonly read as",
      "The caveat",
      "What traders change",
    ]);
    for (const r of d.rows) expect(typeof r.value).toBe("string");
  });

  it("interpolates vars and refuses to render an unresolved placeholder", () => {
    const d = metricDetail("sharpe", { vars: { riskFreePct: "7%", tradingDays: "245" }, also: ["sortino"] });
    expect(JSON.stringify(d)).toContain("7%");
    expect(JSON.stringify(d)).not.toContain("{riskFreePct}");
    // The also-block folded Sortino in as one extra row.
    expect(d.rows.some((r) => r.label === METRIC_HELP.sortino.title)).toBe(true);
    // Forgetting the rate fails loudly rather than shipping a literal "{riskFreePct}".
    expect(() => metricDetail("sharpe")).toThrow(/riskFreePct/);
  });

  it("carries the page-state note through — the '—' card explains itself", () => {
    const note = 'shows "—" because no starting capital is configured';
    expect(metricDetail("cagr", { note }).note).toBe(note);
  });

  it("metricGlossary derives short terms from titles", () => {
    const g = metricGlossary(["expectancy", "shareMaxDrawdown"]);
    expect(g[0].term).toBe("Expectancy");
    expect(g[1].term).toBe("Max drawdown (share card)");
    for (const row of g) {
      expect(row.meaning.length).toBeGreaterThan(20);
      expect(row.caveat.length).toBeGreaterThan(20);
    }
  });
});
