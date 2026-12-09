/**
 * v4.9.0 UX-06 (owner answer C1, DECISIONS 2026-12-09): the count-up is
 * retired. A KPI paints its FINAL figure on the first frame — the 700 ms count
 * from 0 showed Net P&L passing through figures that never existed — and a
 * changed value gets only the neutral 180 ms settle (opacity, no colour).
 *
 * Server rendering cannot see an animation frame (HEAD also rendered `value`
 * on the server), so the guard is on the mechanism: no per-frame setState loop,
 * no effect, and the settle class only on a re-render with a NEW value.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CountUp } from "@/components/ui/count-up";

const src = readFileSync(join(__dirname, "../components/ui/count-up.tsx"), "utf8");
const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

describe("CountUp — static first paint, neutral settle", () => {
  it("runs no animation-frame loop and no effect", () => {
    expect(code).not.toMatch(/requestAnimationFrame/);
    expect(code).not.toMatch(/useEffect/);
  });

  it("settles on the motion token, opacity only", () => {
    expect(code).toMatch(/animate-settle/);
    const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
    expect(css).toMatch(/@utility animate-settle\s*\{\s*animation:\s*value-settle var\(--motion-2\)/);
    const kf = css.slice(css.indexOf("@keyframes value-settle"), css.indexOf("@utility animate-settle"));
    expect(kf).not.toMatch(/color|transform|translate|scale/);
  });

  it("first paint is the final figure, with no settle class", () => {
    const html = renderToStaticMarkup(React.createElement(CountUp, { value: -39701 }));
    expect(html).toContain("39,701");
    expect(html).not.toContain("animate-settle");
    const plain = renderToStaticMarkup(React.createElement(CountUp, { value: 1.234, decimals: 2, format: "plain", suffix: "R" }));
    expect(plain).toContain("1.23R");
  });
});
