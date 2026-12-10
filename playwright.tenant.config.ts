import path from "node:path";
import { defineConfig } from "@playwright/test";
import { DESKTOP_PORT, PROBE_HEADER_KEY, PROBE_ROOT, PROBE_SPEC_FLAG, WEB_PORT } from "./e2e/tenant-probe-env";

// v5.0 W1 (B-SPIKE) — the build-level tenancy spike (design R1 §3.4(c)). Runs ONLY
// e2e/z-tenant-context.spec.ts against the STANDALONE server (`.next/standalone/server.js`, the
// shape both editions ship), never `next dev`. Order:
//   npm run build
//   node scripts/tenant-probe-setup.mjs          (provisions tenants A and B under PROBE_ROOT)
//   npx playwright test --config playwright.tenant.config.ts
//
// Two servers: the web edition on 3011 and the desktop edition on 3012 (the "desktop → default" case).
// server.js chdirs to its own folder, so every path below is absolute.

process.env[PROBE_SPEC_FLAG] = "1"; // inherited by the workers; the default e2e config skips the spec

const repo = process.cwd();
const server = `node ${JSON.stringify(path.join(repo, ".next", "standalone", "server.js"))}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /z-tenant-context\.spec\.ts$/,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "line",
  use: { trace: "off" },
  projects: [
    { name: "web", use: { baseURL: `http://127.0.0.1:${WEB_PORT}` } },
    { name: "desktop", use: { baseURL: `http://127.0.0.1:${DESKTOP_PORT}` } },
  ],
  webServer: [
    {
      command: server,
      // readiness on a public static file: it touches no tenant (a probe URL would answer 500 without a header)
      url: `http://127.0.0.1:${WEB_PORT}/brand/vyuha-512.png`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VYUHA_EDITION: "web",
        VYUHA_TENANT_ROOT: PROBE_ROOT,
        VYUHA_TENANT_HEADER_KEY: PROBE_HEADER_KEY,
        VYUHA_SEED_TEMPLATE: path.join(PROBE_ROOT, "vyuha.seed.sqlite"),
        VYUHA_MIGRATIONS_DIR: path.join(repo, "drizzle"),
        VYUHA_TENANT_PROBE: "1",
        PORT: String(WEB_PORT),
        HOSTNAME: "127.0.0.1",
      },
    },
    {
      command: server,
      url: `http://127.0.0.1:${DESKTOP_PORT}/brand/vyuha-512.png`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VYUHA_EDITION: "desktop",
        // empty, not absent: Playwright merges process.env, and edition() refuses desktop + web config
        VYUHA_TENANT_ROOT: "",
        VYUHA_TENANT_HEADER_KEY: "",
        VYUHA_DB_PATH: path.join(PROBE_ROOT, "desktop", "vyuha.sqlite"),
        VYUHA_TENANT_PROBE: "1",
        PORT: String(DESKTOP_PORT),
        HOSTNAME: "127.0.0.1",
      },
    },
  ],
});
