/**
 * What a desktop bundle may contain (scripts/bundle-allowlist.mjs, v4.9.0).
 *
 * On 2026-12-10 the assembled bundle was found carrying release-packages/, all
 * TypeScript source, the tests and the docs (656 MB instead of about 190),
 * because one route's `path.join(process.cwd(), …)` made Next's tracer include
 * the whole project. Every existing check passed. These cases are that bundle,
 * reduced: each must be refused.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ALLOWED_TOP_LEVEL, bundleContentProblems } from "../scripts/bundle-allowlist.mjs";

const clean = [
  ".next/BUILD_ID",
  ".next/server/chunks/a.js",
  ".next/static/chunks/b.js",
  ".next/node_modules/better-sqlite3-abc/build/Release/better_sqlite3.node",
  "node_modules/next/dist/server/next.js",
  "node_modules/some-pkg/src/index.ts", // third-party trees ship as published
  "node_modules/some-pkg/test.key",
  "node/node.exe",
  "public/logo.svg",
  "drizzle/0001_init.sql",
  "drizzle/meta/_journal.json",
  "server.js",
  "package.json",
  "desktop-server.mjs",
  "rate-card-refresh.mjs",
  "vyuha.seed.sqlite",
];

describe("a desktop bundle holds only what build-desktop.mjs puts there", () => {
  it("accepts the real shape", () => {
    expect(bundleContentProblems(clean)).toEqual([]);
  });

  it.each([
    ["release-packages/Vyuha_4.8.0_Windows-x64_Client_Package.zip", /release-packages/],
    ["data/backups/vyuha-premigrate.sqlite", /"data"/],
    ["data/attachments/01f6.png", /"data"/],
    ["lib/license.ts", /"lib"/],
    ["app/api/trash/route.ts", /"app"/],
    ["components/layout/sidebar.tsx", /"components"/],
    ["tests/money.test.ts", /"tests"/],
    ["docs/owner/CODE_SIGNING.md", /"docs"/],
    ["scripts/license-issue.mjs", /"scripts"/],
    ["src-tauri/tauri.conf.json", /"src-tauri"/],
    ["VYUHA-STATE.md", /VYUHA-STATE\.md/],
    ["package-lock.json", /package-lock\.json/],
    [".secrets/vyuha-updater.key", /\.secrets/],
    ["license-private.pem", /license-private\.pem/],
  ])("refuses %s", (rel, message) => {
    expect(bundleContentProblems([...clean, rel]).join("\n")).toMatch(message);
  });

  it("counts the files under a stray folder, so the size of the leak is in the message", () => {
    const leak = ["lib/a.ts", "lib/b.ts", "lib/data/c.json"];
    expect(bundleContentProblems([...clean, ...leak]).join("\n")).toMatch(/"lib" \(3 files\)/);
  });

  it.each([
    [".next/server/app/page.ts", /TypeScript source/],
    ["public/notes.tsx", /TypeScript source/],
    ["drizzle/signing.pem", /a key file/],
    [".next/server/vendor.key", /a key file/],
    ["public/license-ledger.jsonl", /ledger/],
    ["drizzle/dev.sqlite", /a database/],
    [".next/data/vyuha.sqlite", /a database/],
    ["public/x.sqlite-wal", /a database/],
    ["public/old.db", /a database/],
  ])("refuses %s even inside an allowed folder", (rel, message) => {
    expect(bundleContentProblems([...clean, rel]).join("\n")).toMatch(message);
  });

  it("lets declaration files and the seed template through", () => {
    expect(bundleContentProblems([...clean, ".next/types/routes.d.ts"])).toEqual([]);
    expect(bundleContentProblems(["vyuha.seed.sqlite"])).toEqual([]);
    expect(bundleContentProblems(["public/vyuha.seed.sqlite"]).join()).toMatch(/a database/);
  });
});

describe("the bundle script uses the list both to copy and to verify", () => {
  const build = fs.readFileSync(path.join(process.cwd(), "scripts", "build-desktop.mjs"), "utf8");

  it("copies only allowlisted entries out of .next/standalone", () => {
    expect(build).toMatch(/if \(!ALLOWED_TOP_LEVEL\.includes\(name\)\)/);
    // the old whole-folder copy must not come back
    expect(build).not.toMatch(/cpSync\(standalone, dist,/);
  });

  it("verifies the finished bundle before the hardening step and before 'ready'", () => {
    const guard = build.indexOf("bundleContentProblems(all)");
    expect(guard).toBeGreaterThan(0);
    expect(build.indexOf("await hardenDesktop(")).toBeGreaterThan(guard);
  });

  it("every entry the script adds itself is on the list", () => {
    for (const name of ["node", "public", "drizzle", "desktop-server.mjs", "rate-card-refresh.mjs", "vyuha.seed.sqlite"]) {
      expect(ALLOWED_TOP_LEVEL, name).toContain(name);
    }
  });
});
