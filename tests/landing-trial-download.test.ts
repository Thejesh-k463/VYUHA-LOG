/**
 * v4.9.0 WEB-01 — the landing page offers a DIRECT trial download, and every
 * download link is an asset name Tauri actually produces.
 *
 * Before W1 every call to action was wa.me (PLAN WEB-01: landing :272,:286,:495,
 * :509,:525), so a visitor could not try the product without messaging a human.
 * The links go to GitHub release assets; tauri-action names them
 * `<productName>_<version>_<target>` (v4.8.0 release, `gh release view`:
 * Vyuha_4.8.0_x64-setup.exe, Vyuha_4.8.0_aarch64.dmg, Vyuha_4.8.0_x64.dmg), so
 * the names carry the version and each link is TAG-PINNED
 * (`releases/download/v<ver>/…`) — `releases/latest/download/<versioned name>`
 * would 404 on the next release. The deployed page is the SOURCE file
 * (.github/workflows/pages.yml), so the hrefs are literal; scripts/build-landing.mjs
 * derives the expected names from tauri.conf.json + package.json and refuses a
 * link that is not one of them.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { releaseFacts, checkDownloads, findDownloadLinks, syncDownloads, DOWNLOAD_KINDS } from "../scripts/build-landing.mjs";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const html = read("docs/sales/landing-page.html");
const facts = releaseFacts(ROOT) as { productName: string; version: string; repo: string };

describe("landing trial download (WEB-01)", () => {
  it("derives the release facts from the build config, not from the page", () => {
    const tauri = JSON.parse(read("src-tauri/tauri.conf.json"));
    const pkg = JSON.parse(read("package.json"));
    expect(facts.productName).toBe(tauri.productName);
    expect(facts.version).toBe(pkg.version);
    expect(tauri.plugins.updater.endpoints[0]).toContain(`github.com/${facts.repo}/releases/`);
  });

  it("the release workflow still builds the three installers the page links", () => {
    const yml = read(".github/workflows/release.yml");
    expect(yml).toMatch(/args:\s*--bundles nsis/);
    expect(yml).toMatch(/args:\s*--target aarch64-apple-darwin/);
    expect(yml).toMatch(/args:\s*--target x86_64-apple-darwin/);
    expect(DOWNLOAD_KINDS.map((k: { suffix: string }) => k.suffix)).toEqual(["x64-setup.exe", "aarch64.dmg", "x64.dmg"]);
  });

  it("links Windows, Apple-silicon and Intel installers by their exact tag-pinned asset names", () => {
    const { errors, linkVersion } = checkDownloads(html, facts);
    expect(errors).toEqual([]);
    const links = findDownloadLinks(html) as { tag: string; asset: string; latest: boolean }[];
    const assets = new Set(links.map((l) => l.asset));
    for (const suffix of ["x64-setup.exe", "aarch64.dmg", "x64.dmg"]) {
      expect(assets).toContain(`${facts.productName}_${linkVersion}_${suffix}`);
    }
    expect(links.every((l) => !l.latest && l.tag === linkVersion)).toBe(true);
  });

  it("the primary calls to action point at the download; WhatsApp stays as the secondary contact", () => {
    expect(html).toContain('<section id="download">');
    const primaries = [...html.matchAll(/class="btn btn-primary[^"]*" href="([^"]+)"/g)].map((m) => m[1]);
    expect(primaries.filter((h) => h === "#download").length).toBeGreaterThanOrEqual(3); // nav, hero, final
    expect(html).toContain("https://wa.me/917393673714");
  });

  it("refuses an invented asset name, a latest/download link and a mixed version", () => {
    const base = `https://github.com/${facts.repo}/releases`;
    expect(checkDownloads(`${base}/download/v4.8.0/Vyuha-setup.exe`, facts).errors.join("\n")).toMatch(/not an asset name/);
    expect(checkDownloads(`${base}/latest/download/Vyuha_4.8.0_x64.dmg`, facts).errors.join("\n")).toMatch(/latest\/download/);
    const mixed = `${base}/download/v4.7.0/Vyuha_4.7.0_x64.dmg ${base}/download/v4.8.0/Vyuha_4.8.0_aarch64.dmg`;
    expect(checkDownloads(mixed, facts).errors.join("\n")).toMatch(/more than one version/);
  });

  it("LB-09 landing half: the struck absolute is gone; LB-13: the OneTradeJournal row matches pricing-comparison.ts", async () => {
    expect(html).not.toMatch(/nothing you enter ever leaves/i);
    const { COMPETITORS } = await import("@/lib/domain/pricing-comparison");
    const otj = COMPETITORS.find((c) => c.name === "OneTradeJournal")!;
    expect(html).toContain(`<tr><td>OneTradeJournal</td><td>${otj.cheapestPaid}</td><td>${otj.dataLocation}</td><td>${otj.indianBrokers}</td><td>${otj.chargesEngine}</td></tr>`);
  });

  it("--sync-downloads moves every link to package.json's version and nothing else", () => {
    const old = html.replace(/v\d+\.\d+\.\d+\/Vyuha_\d+\.\d+\.\d+_/g, "v1.0.0/Vyuha_1.0.0_");
    expect(checkDownloads(old, facts).warnings.join("\n")).toMatch(/--sync-downloads/);
    const synced = syncDownloads(old, facts);
    const res = checkDownloads(synced, facts);
    expect(res.errors).toEqual([]);
    expect(res.linkVersion).toBe(facts.version);
  });
});
