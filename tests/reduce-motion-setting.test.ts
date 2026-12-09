/**
 * v4.9.0 C8 (owner, DECISIONS 2026-12-09): an in-app "Reduce motion" setting.
 * Per device, so localStorage through use-stored-value (AGENTS convention):
 * key `vyuha-reduce-motion`, a versioned envelope {v:1}, and a future shape is
 * discarded rather than mis-read. globals.css's `html.motion-reduce` catch-all
 * does the rest (tests/motion-rules.test.ts).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REDUCE_MOTION_KEY, parseReduceMotion, serializeReduceMotion } from "@/components/system/reduce-motion";
import { cleanAmount, groupIndian } from "@/components/settings/indian-digits";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("Reduce motion — stored envelope", () => {
  it("uses the vyuha- kebab key", () => {
    expect(REDUCE_MOTION_KEY).toBe("vyuha-reduce-motion");
  });

  it("round-trips through the {v:1} envelope", () => {
    expect(JSON.parse(serializeReduceMotion(true))).toEqual({ v: 1, on: true });
    expect(parseReduceMotion(serializeReduceMotion(true))).toBe(true);
    expect(parseReduceMotion(serializeReduceMotion(false))).toBe(false);
  });

  it("anything else — absent, garbage, a future version, a wrong type — is OFF", () => {
    expect(parseReduceMotion(null)).toBe(false);
    expect(parseReduceMotion("not json")).toBe(false);
    expect(parseReduceMotion(JSON.stringify({ v: 2, on: true }))).toBe(false);
    expect(parseReduceMotion(JSON.stringify({ v: 1, on: "yes" }))).toBe(false);
    expect(parseReduceMotion("true")).toBe(false);
  });
});

describe("UX-13 Settings capital inputs show Indian grouping", () => {
  it("groups lakh/crore style and round-trips to the exact amount (never scaled)", () => {
    expect(groupIndian("1300000")).toBe("13,00,000");
    expect(groupIndian("400000")).toBe("4,00,000");
    expect(groupIndian("999")).toBe("999");
    expect(groupIndian("123456789")).toBe("12,34,56,789");
    expect(groupIndian("1234567.5")).toBe("12,34,567.5");
    expect(groupIndian("")).toBe("");
    for (const v of ["0", "1300000", "1234567.25", "100000.", "5"]) {
      expect(cleanAmount(groupIndian(v))).toBe(v);
    }
    expect(cleanAmount("₹ 13,00,000.50.1")).toBe("1300000.501");
  });

  it("both capital inputs display grouped and store the cleaned amount", () => {
    const form = read("components/settings/settings-form.tsx");
    expect(form).toMatch(/value=\{groupIndian\(f\.equityCapital\)\} onChange=\{\(e\) => f\.setEquity\(cleanAmount\(e\.target\.value\)\)\}/);
    expect(form).toMatch(/value=\{groupIndian\(f\.activeCapital\)\} onChange=\{\(e\) => f\.setActive\(cleanAmount\(e\.target\.value\)\)\}/);
  });
});

describe("Reduce motion — wiring", () => {
  it("the class sync is mounted on every route (the sidebar) and only touches the DOM", () => {
    expect(read("components/layout/sidebar.tsx")).toMatch(/<ReduceMotionSync \/>/);
    const src = read("components/system/reduce-motion.tsx");
    expect(src).toMatch(/useStoredValue\(REDUCE_MOTION_KEY\)/);
    expect(src).toMatch(/classList\.toggle\("motion-reduce", on\)/);
    expect(src).not.toMatch(/useState/);
  });

  it("Settings → Appearance offers the switch and writes through writeStored", () => {
    const form = read("components/settings/settings-form.tsx");
    expect(form).toMatch(/<Field label="Motion">/);
    expect(form).toMatch(/writeStored\(REDUCE_MOTION_KEY, serializeReduceMotion\(/);
  });
});
