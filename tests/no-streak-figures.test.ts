import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Owner ruling B9 (2026-12-09): "no streaks; a quarterly behaviour trend instead". Applied
 * 2026-12-10 (owner: "Remove all of them (Recommended)"): no streak or run counter is rendered on
 * the dashboard, its P&L calendar, the Lenses win-rate popup, Arjun's Eye, or the dashboard help.
 *
 * Only RENDERED copy is scanned — string literals and JSX text after comments are stripped — so the
 * analytics fields that stay in lib (maxWinStreak, streakReport, …) and the stored section id
 * `dash-streaks` (saved section orders hold it) do not trip it.
 *
 * Kept on purpose (not streak counters): the Edge Clinic's sizing sentence ("a run of N straight
 * losses in the next 200 trades is normal" — a statistical expectation) and the group insight
 * `streak-note` (a loss-run warning), both outside these files.
 */

const FILES = [
  "components/dashboard/dashboard-client.tsx",
  "components/dashboard/calendar-heatmap.tsx",
  "components/lenses/lenses-client.tsx",
  "app/(app)/arjuns-eye/page.tsx",
  "lib/domain/help-content.ts",
  "lib/domain/section-registry.ts",
];

function rendered(src: string): { phrases: string; strings: string[] } {
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1")
    .replace(/["'`]dash-streaks["'`]/g, '""');
  const strings: string[] = [];
  for (const m of code.matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g)) {
    if (/^["'](@\/|\.{1,2}\/)/.test(m[0])) continue; // a module path, not copy
    strings.push(m[0].replace(/\$\{[^}]*\}/g, " "));
  }
  // JSX text between tags; a segment with code punctuation is an arrow function or a comparison, not copy.
  for (const m of code.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)) if (!/[;=()]/.test(m[1])) strings.push(m[1]);
  return { phrases: code, strings };
}

describe("no streak figures are rendered (ruling B9)", () => {
  it.each(FILES)("%s", (rel) => {
    const { phrases, strings } = rendered(readFileSync(path.join(process.cwd(), rel), "utf8"));
    const streakCopy = strings.filter((s) => /\bstreaks?\b/i.test(s) || /\b(wins?|loss(es)?) in a row\b|\$?\s*in a row\b(?=["'`]?$)/i.test(s.trim()));
    expect(streakCopy, "a rendered string names a streak").toEqual([]);
    for (const phrase of [/green days? (running|in a row)/i, /\bgreen day\{/i, /\bred day\{/i, /\bbest run\b/i]) {
      expect(phrases, `rendered run counter ${phrase}`).not.toMatch(phrase);
    }
  });
});
