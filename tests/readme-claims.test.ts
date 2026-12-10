import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { brokersWithNativeParser } from "@/lib/import/registry-meta";
import { BROKER_LABELS } from "@/lib/domain/constants";

/**
 * README.md is the GitHub landing page, and it has drifted from the product
 * more than once: it rendered a screenshot of a skin that had been retired
 * and deleted (skin-royal.png), advertised "PDF" beside the six real broker
 * importers when the PDF path reads text and imports nothing (see the header
 * of lib/import/registry-meta.ts), and carried three different test counts on
 * the same page. None of that is caught by typecheck, lint or the suite,
 * because none of it is code. These assertions are anchored to the exact
 * sentences the README now uses; if you rewrite one, move the anchor with it
 * rather than loosening the regex.
 */

const root = process.cwd();
const readme = readFileSync(path.join(root, "README.md"), "utf8");
const lines = readme.split(/\r?\n/);

describe("README screenshots exist on disk", () => {
  const refs = [...readme.matchAll(/docs\/screenshots\/([\w.-]+\.(?:png|jpg|jpeg|webp|gif))/g)].map(
    (m) => m[1],
  );

  it("references at least the hero and the retaken skin set", () => {
    expect(refs).toContain("dashboard.png");
    for (const skin of ["lime", "rose", "ember", "sapphire", "aurora"]) {
      expect(refs).toContain(`skin-${skin}.png`);
    }
  });

  it("every referenced file exists (a deleted screenshot renders as a broken image on GitHub)", () => {
    const missing = [...new Set(refs)].filter(
      (f) => !existsSync(path.join(root, "docs", "screenshots", f)),
    );
    expect(missing).toEqual([]);
  });
});

describe("README skin roster says nine", () => {
  // Historical changelog quotes ("v2.99.70 — seven skins", "v2.99.96 — eight
  // skins") are allowed ONLY on a blockquote line that names that release.
  it("no 'seven skins' / 'eight skins' outside a dated release-note quote", () => {
    const offenders = lines.filter(
      (l) => /\b(seven|eight)\s+skins\b/i.test(l) && !/^>\s*\*\*v2\.99\.(7\d|96)\b/.test(l),
    );
    expect(offenders).toEqual([]);
  });

  it("the current-roster statement says nine skins", () => {
    expect(readme).toMatch(/### 🎨 Appearance — nine skins, tint, panels, custom, wallpaper/);
    expect(readme).toMatch(/\*\*Nine skins\*\*: eight built-in — Luxe, Terminal, Tape, Sapphire, Aurora, Lime, Rose, Ember — plus \*\*Custom\*\*/);
  });
});

describe("README importers line", () => {
  const importLine = lines.find((l) => l.startsWith("- **Import from ANY broker.**"));

  it("exists", () => {
    expect(importLine).toBeDefined();
  });

  it("does not list PDF as an importer (the PDF path reads text and imports no trades)", () => {
    // The six parsers end the sentence at "charge breakdown)." — anything
    // like "— plus PDF" appended there is the drift this guards against.
    expect(importLine).not.toMatch(/charge breakdown\)\s*[—-]\s*plus\s+PDF/i);
    expect(importLine).not.toMatch(/\bplus PDF\b/i);
    expect(importLine).toMatch(/A broker PDF is read for its text only/);
  });

  // v4.9.0 W0 LB-15 (43-F3): the broker count and names DERIVE from the import
  // registry — the literal below alone agreed with itself, never with the code.
  it("the hero's auto-detected broker count and names come from the import registry", () => {
    const brokers = brokersWithNativeParser();
    const hero = readme.match(/\*(\d+) auto-detected brokers \(([^)]*)\)/);
    expect(hero, "the hero line's broker clause").not.toBeNull();
    expect(Number(hero![1]), "README's count vs brokersWithNativeParser()").toBe(brokers.length);
    expect(hero![2].split(", ").sort()).toEqual(brokers.map((b) => BROKER_LABELS[b]).sort());
  });

  it("the hero line separates auto-detected formats, the column mapper and API pulls", () => {
    expect(readme).toMatch(
      /\*8 auto-detected brokers \(Zerodha, Dhan, Groww, Angel One, Upstox, Paytm Money, Fyers, Nuvama\) \+ any CSV via the column mapper \+ 4 broker-API pulls \(Kite, Dhan, Angel One SmartAPI, Upstox Analytics token\)/,
    );
  });
});

describe("README test counts agree with each other", () => {
  const badgeTests = Number(readme.match(/badge\/tests-(\d+)%20passing/)?.[1]);
  const badgeE2e = Number(readme.match(/badge\/e2e-(\d+)%20flows/)?.[1]);
  const glance = readme.match(/\| \*\*([\d,]+)\*\* \| \*\*\d+\*\* \| \*\*0\*\* \|\r?\n\| tests, (\d+) end-to-end flows/);
  const tree = readme.match(/tests\/\s+(\d+) unit \+ integration tests across (\d+) files/);
  const e2eTree = readme.match(/e2e\/\s+(\d+) Playwright flows through the real app, in (\d+) specs/);
  const engineering = readme.match(/- \*\*([\d,]+) tests\.\*\* Most run over pure/);
  const npmTest = readme.match(/Vitest unit \+ integration suite \(([\d,]+) tests\)/);
  const npmE2e = readme.match(/Playwright e2e — (\d+) flows incl\./);
  const layout = readme.match(/tests\/\s+# (\d+) Vitest unit \+ integration tests/);
  const num = (s: string | undefined) => Number((s ?? "").replace(/,/g, ""));

  it("all six unit-test figures equal the badge", () => {
    expect(badgeTests).toBeGreaterThan(0);
    expect(num(glance?.[1])).toBe(badgeTests);
    expect(num(tree?.[1])).toBe(badgeTests);
    expect(num(engineering?.[1])).toBe(badgeTests);
    expect(num(npmTest?.[1])).toBe(badgeTests);
    expect(num(layout?.[1])).toBe(badgeTests);
  });

  it("all four e2e figures equal the badge", () => {
    expect(badgeE2e).toBeGreaterThan(0);
    expect(num(glance?.[2])).toBe(badgeE2e);
    expect(num(e2eTree?.[1])).toBe(badgeE2e);
    expect(num(npmE2e?.[1])).toBe(badgeE2e);
  });

  it("the unit-test FILE count matches tests/**/*.test.ts on disk", () => {
    // The six figures above agree with each other and with nothing else, so
    // they stayed green at 1,858/128 while the suite had moved to 1,918/131
    // (found by an audit on 2026-08-20, not by this file). The TEST count
    // cannot be checked without running vitest, but the FILE count can be
    // read off disk — and in practice they move together, so this catches a
    // stale README the next time the suite grows. RECURSIVE, because vitest's
    // include is tests/**/*.test.ts — a non-recursive readdir pinned the
    // README to 133 while tests/sim/ made it 134 (audit, 2026-08-24).
    const files = readdirSync(path.join(root, "tests"), { recursive: true }).filter((f) => String(f).endsWith(".test.ts"));
    const stated = readme.match(/unit \+ integration tests across (\d+) files/);
    expect(num(stated?.[1]), "README states a tests/ file count that is not on disk").toBe(files.length);
  });

  it("the screenshot count matches docs/screenshots/*.png on disk", () => {
    const shots = readdirSync(path.join(root, "docs", "screenshots")).filter((f) => f.endsWith(".png"));
    const stated = readme.match(/screenshots\/\s+(\d+) shots retaken/);
    expect(num(stated?.[1])).toBe(shots.length);
  });

  it("the e2e spec count matches e2e/*.spec.ts on disk", () => {
    const specs = readdirSpecs();
    expect(num(e2eTree?.[2])).toBe(specs.length);
  });

  it("the load-case count matches tests/load/*.load.ts on disk", () => {
    // Added 2026-08-22 after an audit found "13 load cases" in THREE places in
    // this README, plus VYUHA-STATE, the Rainmatter application and the pitch
    // deck, while a fourteenth (C8) had been on disk since the day before. The
    // count is quoted often enough, and to outside parties, that it needs the
    // same disk-backed guard the tests/ and screenshots/ figures already have.
    const cases = readdirSync(path.join(root, "tests", "load")).filter((f) => f.endsWith(".load.ts"));
    const stated = [...readme.matchAll(/(\d+) load(?:\/stress)? cases/g)].map((m) => num(m[1]));
    expect(stated.length, "README no longer states a load-case count").toBeGreaterThan(0);
    for (const s of stated) expect(s, "README states a load-case count that is not on disk").toBe(cases.length);
  });

  it("the screen count matches app/**/page.tsx on disk", () => {
    // D-2 (owner ruling, 2026-09-08). The "At a glance" cell said 46 while
    // disk had 49 — and had had 49 at v4.0.0 and v4.1.0 too, so the number was
    // wrong on the day it was written (16b1ec1) and no counting rule anyone
    // could reconstruct produced 46. It is the only cell in that table with no
    // gate, which is exactly why it drifted.
    //
    // THE RULE, so the next reader does not have to guess it: a SCREEN is one
    // Next.js route segment that renders a page — i.e. one `app/**/page.tsx`,
    // counted recursively, route groups and dynamic segments included, and
    // layouts, route handlers and error/loading files excluded because none of
    // them is a screen a user can be on. v4.6.0 W3 added a second exclusion:
    // a page.tsx whose whole body is a `redirect(` (the seven old analytics
    // routes now forwarding to their hub tab) is a forwarding address, not a
    // screen a user can be on — counting it would have said 52 for 45 screens.
    // v5.0 W1 added a third: `app/(app)/tenant-probe/**` is the tenancy spike's probe (R1 §3.4c) — it answers 404
    // unless VYUHA_TENANT_PROBE=1 is set, so no user of either edition can be on it.
    const pages = readdirSync(path.join(root, "app"), { recursive: true })
      .filter((f) => path.basename(String(f)) === "page.tsx")
      .filter((f) => !String(f).replace(/\\/g, "/").startsWith("(app)/tenant-probe/"))
      .filter((f) => !/\bredirect\(/.test(readFileSync(path.join(root, "app", String(f)), "utf8")));
    expect(pages.length, "app/ has no page.tsx at all — the derivation is reading the wrong tree").toBeGreaterThan(0);
    const cell = readme.match(
      /\| \*\*[\d,]+\*\* \| \*\*(\d+)\*\* \| \*\*0\*\* \|\r?\n\| tests, \d+ end-to-end flows \| screens in the desktop app \|/,
    );
    expect(cell, "the 'screens in the desktop app' cell is gone from the At a glance table").not.toBeNull();
    expect(num(cell?.[1]), "README states a screen count that is not on disk").toBe(pages.length);
  });
});

describe("README release notes read newest first", () => {
  // The "Why Vyuha?" blockquote once ran v2.99.92 … v2.99.75, THEN v2.99.97,
  // v2.99.96, then v2.99.70 — so GitHub opened on a five-release-old note and
  // three releases had no note at all. Order is not something a reader
  // notices; only the assertion does.
  // Generalised from `2\.99\.\d+` at the v3.0.0 bump (2026-08-21): the pattern
  // was version-locked, so the first major bump made `versions` empty and the
  // "Now:" match undefined — the ordering guard silently stopped guarding
  // anything at exactly the release where ordering was most likely to break.
  const versions = [...readme.matchAll(/^> \*\*v(\d+\.\d+\.\d+)/gm)].map((m) => m[1]);
  const key = (v: string) => v.split(".").map(Number).reduce((a, n) => a * 1000 + n, 0);

  it("the first version quote is the highest version present", () => {
    expect(versions.length).toBeGreaterThan(3);
    const highest = versions.reduce((a, b) => (key(b) > key(a) ? b : a));
    expect(versions[0]).toBe(highest);
  });

  it("the 'Now:' line names the same version as the first quote", () => {
    const now = readme.match(/^> \*\*Now: v(\d+\.\d+\.\d+)\*\*/m)?.[1];
    expect(now).toBe(versions[0]);
  });

  it("every quote is in descending order", () => {
    for (let i = 1; i < versions.length; i++) {
      expect(key(versions[i]), `${versions[i]} after ${versions[i - 1]}`).toBeLessThan(key(versions[i - 1]));
    }
  });
});

function readdirSpecs(): string[] {
  return readdirSync(path.join(root, "e2e")).filter((f) => f.endsWith(".spec.ts"));
}
