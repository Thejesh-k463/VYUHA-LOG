/**
 * v4.9.0 WEB-02 (owner ruling E7) — a cookieless visit counter on the WEBSITE
 * only, stated in the website's privacy copy.
 *
 * The provider is the owner's pick (D4), so the counter ships as an INACTIVE,
 * commented slot at the end of docs/sales/landing-page.html with its privacy
 * paragraph drafted (also commented) in docs/privacy.html. The live privacy page
 * says "no analytics or tracking scripts"; this test keeps the two halves in step:
 * an external script live on a public page while the privacy page denies
 * analytics is a false privacy statement, and so is the reverse.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
const stripComments = (s: string) => s.replace(/<!--[\s\S]*?-->/g, "");
const PUBLIC_PAGES = ["docs/sales/landing-page.html", "docs/index.html", "docs/about.html", "docs/contact.html", "docs/terms.html", "docs/privacy.html"];

const externalScripts = (rel: string) =>
  [...stripComments(read(rel)).matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);

describe("website visit counter (WEB-02)", () => {
  const live = PUBLIC_PAGES.flatMap((p) => externalScripts(p).map((src) => `${p}: ${src}`));
  const privacy = stripComments(read("docs/privacy.html")).replace(/\s+/g, " ");

  it("the slot and the drafted privacy paragraph exist (inactive, in comments)", () => {
    expect(read("docs/sales/landing-page.html")).toMatch(/<!--[\s\S]*VISIT-COUNTER SLOT[\s\S]*<script[\s\S]*-->/);
    expect(read("docs/privacy.html")).toMatch(/<!--[\s\S]*cookieless visit counter[\s\S]*-->/);
  });

  it("the privacy page states a counter exactly when one is live", () => {
    if (live.length) {
      expect(privacy, `live: ${live.join(", ")}`).toMatch(/cookieless visit counter/);
      expect(privacy).not.toMatch(/no analytics or tracking scripts/);
      expect(privacy).not.toMatch(/PROVIDER/);
    } else {
      expect(privacy).toMatch(/no analytics or tracking scripts/);
      expect(privacy).not.toMatch(/visit counter/);
    }
  });

  it("the app never carries the counter", () => {
    const appFiles = ["app/layout.tsx"].filter((f) => fs.existsSync(path.join(process.cwd(), f)));
    for (const f of appFiles) expect(read(f)).not.toMatch(/goatcounter|plausible\.io|gc\.zgo\.at/);
  });
});
