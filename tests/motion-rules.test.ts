/**
 * v4.9.0 UX-12 (owner answer C8, DECISIONS 2026-12-09) and UX-07 (C3).
 *
 * Motion explains a change of state; it never comments on a result. These are
 * source scans, because the defects they guard against (an `infinite` pulse in a
 * TSX arbitrary class, a reduce block that forgot one animation) never throw —
 * they just keep moving.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(__dirname, "..");
const css = readFileSync(join(ROOT, "app/globals.css"), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(name)) out.push(p);
  }
  return out;
}
const SOURCES = ["app", "components", "lib"].flatMap((d) => walk(join(ROOT, d)));

/** Every looping animation allowed to run, with the reason. A spinner and a
 *  skeleton are waiting indicators — they stop when the wait does. */
const INFINITE_ALLOW: Record<string, string> = {
  "app/globals.css:skeleton": "route-level loading shimmer; stops when the route loads",
};
/** Tailwind built-ins that loop. `animate-spin` on a Loader is a spinner;
 *  `animate-pulse` on a dynamic-import placeholder is a skeleton. */
const LOOPING_UTILITY = /\banimate-(spin|pulse|ping|bounce)\b/g;
const LOOPING_ALLOW = new Set(["spin", "pulse"]);

describe("C8 motion tokens", () => {
  it("declares motion-1..4 at 120/180/240/320 ms and three eases inside @theme static", () => {
    const t0 = css.indexOf("@theme static {");
    const theme = css.slice(t0, css.indexOf("\n}", t0));
    expect(theme).toMatch(/--motion-1:\s*120ms/);
    expect(theme).toMatch(/--motion-2:\s*180ms/);
    expect(theme).toMatch(/--motion-3:\s*240ms/);
    expect(theme).toMatch(/--motion-4:\s*320ms/);
    // Named so they do NOT shadow Tailwind's own --ease-in / --ease-out, which
    // would silently re-curve every `ease-out` utility in the app.
    expect(theme).toMatch(/--ease-enter:\s*cubic-bezier/);
    expect(theme).toMatch(/--ease-standard:\s*cubic-bezier/);
    expect(theme).toMatch(/--ease-exit:\s*cubic-bezier/);
    expect(theme).not.toMatch(/--ease-(in|out):/);
  });
});

describe("C8 reduce-motion, print and focus", () => {
  it("has a reduce-motion catch-all for the OS query AND the in-app html.motion-reduce class", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*,\s*\*::before,\s*\*::after\s*\{[^}]*animation-duration:\s*0\.01ms !important/);
    expect(css).toMatch(/html\.motion-reduce \*,\s*html\.motion-reduce \*::before,\s*html\.motion-reduce \*::after\s*\{[^}]*transition-duration:\s*0\.01ms !important/);
  });

  it("kills every animation and transition on paper", () => {
    expect(css).toMatch(/@media print\s*\{\s*\*,\s*\*::before,\s*\*::after\s*\{\s*animation:\s*none !important;\s*transition:\s*none !important;/);
  });

  it("gives every focusable a :focus-visible ring in @layer base", () => {
    expect(css).toMatch(/:focus-visible\s*\{\s*outline:\s*2px solid var\(--color-ring\);\s*outline-offset:\s*2px;/);
  });

  it("row hover transitions the background only, on the motion token (the bar is instant)", () => {
    const row = css.slice(css.indexOf("@utility row-hover"), css.indexOf("@utility skeleton"));
    expect(row).toMatch(/transition: background-color var\(--motion-1\) var\(--ease-standard\);/);
    expect(row).not.toMatch(/transition:[^;]*box-shadow/);
  });
});

describe("C8 every `infinite` animation is allow-listed", () => {
  it("finds no unlisted infinite animation in CSS or a TSX arbitrary class", () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      const text = readFileSync(file, "utf8");
      const lines = text.split(/\r?\n/);
      lines.forEach((line, i) => {
        if (!/animation[^;]*\binfinite\b|\[animation:[^\]]*infinite/.test(line)) return;
        // Name the owning utility for CSS, so the allow-list is keyed on WHAT loops.
        let key = `${rel}:${i + 1}`;
        if (rel.endsWith(".css")) {
          const before = lines.slice(0, i + 1).reverse().find((l) => /^@utility /.test(l));
          if (before) key = `${rel}:${before.replace(/^@utility\s+(\S+).*/, "$1")}`;
        }
        if (!(key in INFINITE_ALLOW)) offenders.push(`${key}  ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("uses only the spinner/skeleton looping utilities (no ping, no bounce)", () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(LOOPING_UTILITY)) {
        if (!LOOPING_ALLOW.has(m[1])) offenders.push(`${relative(ROOT, file)}: animate-${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no hover LIFT anywhere — a pointer resting on a card is not a change of state (no allow-list)", () => {
    // B-DESIGN left three: the lens Net P&L tile, the risk-cockpit KPI tile and
    // the primary Button. The lens tile also wore focus-visible:outline-none,
    // which hid the global :focus-visible ring on a role="button" div.
    const offenders: string[] = [];
    for (const file of SOURCES) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (/hover:-translate-y-/.test(line)) offenders.push(`${rel}:${i + 1}`);
        });
    }
    expect(offenders).toEqual([]);
  });

  it("the lens Net P&L tile (a role=button div) keeps the global :focus-visible outline", () => {
    const lens = readFileSync(join(ROOT, "components/lenses/lenses-client.tsx"), "utf8");
    const title = 'title="Net P&L — click for the breakdown"';
    expect(lens.indexOf(title), "the tile moved — re-anchor this pin").toBeGreaterThan(-1);
    const tile = lens.slice(lens.indexOf(title), lens.indexOf(title) + 200);
    expect(tile).not.toMatch(/focus-visible:outline-none/);
  });

  it("the sidebar market dot is static and not painted in the profit hue (a market state is not P&L)", () => {
    const sidebar = readFileSync(join(ROOT, "components/layout/sidebar.tsx"), "utf8");
    expect(sidebar).not.toMatch(/pulse-dot/);
    expect(sidebar).not.toMatch(/open \? "bg-profit/);
  });
});

describe("C3 mono for numbers only", () => {
  it("no longer sets the mono face on every `table`; numeric cells keep it", () => {
    const base = css.slice(css.indexOf("@layer base {"), css.indexOf("::selection"));
    expect(base).not.toMatch(/^\s*table,\s*$/m);
    expect(base).toMatch(/table td:is\(\.text-right, \.num, \[data-num\]\)/);
    expect(base).toMatch(/\.tabular-nums\s*\{[^}]*font-family:\s*var\(--font-mono\)|\.tabular-nums,?[\s\S]{0,120}font-family:\s*var\(--font-mono\)/);
  });
});
