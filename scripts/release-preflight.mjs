#!/usr/bin/env node
/**
 * ONE pre-tag command for a release (v4.9.0 IN-02): every check the release skill used to run by
 * hand, chained, each stage printing its exit code, stopping at the first failure.
 *
 *   1. the CI scan (retired runner labels, build-time network fetches) — seconds, so first
 *   2-5. the staged gate (scripts/verify-staged.mjs: typecheck, lint, vitest --maxWorkers=4, build)
 *   6. the hand-off drift check (drift:close-out)
 *   7. the help screenshots (help:shots)
 *   8. the desktop build (desktop:build — resolves the updater key and checks its id against
 *      tauri.conf.json before signing)
 *
 * NOT here, by design: `release:verify` reads the DRAFT release's .sig assets, which exist only
 * after the tag; `perf:sweep` needs a server the operator starts (it never starts one).
 *
 *   node scripts/release-preflight.mjs          run it
 *   node scripts/release-preflight.mjs --list   print the stages, run nothing
 */
import { pathToFileURL } from "node:url";
import { VERIFY_STAGES, listStages, runStages } from "./verify-staged.mjs";

export const PREFLIGHT_STAGES = [
  { name: "ci scan", cmd: "npx vitest run tests/ci-workflow-scan.test.ts", raw: /^\s*(Test Files|Tests)\s+\d/ },
  ...VERIFY_STAGES,
  { name: "drift", cmd: "npm run drift:close-out" },
  { name: "help shots", cmd: "npm run help:shots" },
  { name: "desktop build", cmd: "npm run desktop:build" },
];

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--list")) listStages("release-preflight", PREFLIGHT_STAGES);
  else process.exitCode = await runStages("release-preflight", PREFLIGHT_STAGES);
}
