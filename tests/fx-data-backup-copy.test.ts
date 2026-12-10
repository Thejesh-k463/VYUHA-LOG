import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * v4.9.0 release-audit FX-DATA (DA-F14 / DB-F16): the Backup page said the
 * pre-migration copy goes to `data/backups/` — a dev-tree path no buyer has.
 * scripts/desktop-server.mjs writes `backups\pre-migrate-*.sqlite` inside the
 * app's data folder, and lib/jobs/snapshots.ts writes `snapshots\` beside it.
 * Source pin: the page names the app-data folder and both sub-folders.
 */
const page = readFileSync(path.join(process.cwd(), "app/(app)/backup/page.tsx"), "utf8");
const server = readFileSync(path.join(process.cwd(), "scripts/desktop-server.mjs"), "utf8");

describe("Backup page names the real backup folders", () => {
  it("names the app-data folder, backups and snapshots — never data/backups/", () => {
    expect(page).not.toContain("data/backups/");
    expect(page).toContain("%APPDATA%\\in.vyuha.tradejournal");
    expect(page).toMatch(/<code>backups<\/code>/);
    expect(page).toMatch(/<code>snapshots<\/code>/);
    // The folder the page names is the one the desktop sidecar writes.
    expect(server).toMatch(/pre-migrate-/);
  });
});
