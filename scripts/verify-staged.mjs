#!/usr/bin/env node
/**
 * The local gate, staged (v4.9.0 IN-02): typecheck → lint → vitest (--maxWorkers=4) → next build.
 *
 * WHY. `npm run verify` runs vitest at full parallelism; on a machine already busy with other
 * sessions that ran 264 s against ~140 s idle and timed DB-file tests out (FAIL-J). Capping the
 * workers trades idle speed for a gate that holds under load. CI stays the full-parallel judge.
 *
 * Each stage prints its exit code; the vitest stage also prints vitest's RAW "Test Files" and
 * "Tests" lines (never a paraphrase). The first failing stage stops the run with its exit code.
 *
 *   node scripts/verify-staged.mjs          run the gate
 *   node scripts/verify-staged.mjs --list   print the stages, run nothing
 *
 * `runStages` is shared with scripts/release-preflight.mjs.
 */
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

/** @typedef {{ name: string, cmd: string, raw?: RegExp }} Stage */

/** @type {Stage[]} */
export const VERIFY_STAGES = [
  { name: "typecheck", cmd: "npm run typecheck" },
  { name: "lint", cmd: "npm run lint" },
  { name: "unit tests", cmd: "npx vitest run --maxWorkers=4", raw: /^\s*(Test Files|Tests)\s+\d/ },
  { name: "next build", cmd: "npm run build" },
];

/** Prints the stages without running anything. */
export function listStages(title, stages) {
  console.log(`${title}: ${stages.length} stages (stops at the first failure)`);
  stages.forEach((s, i) => console.log(`  ${i + 1}. ${s.name.padEnd(14)} ${s.cmd}`));
}

/** Runs one stage, streaming its output; resolves to its exit code and any RAW summary lines. */
function runStage(stage) {
  return new Promise((resolve) => {
    const child = spawn(stage.cmd, { shell: true, stdio: ["inherit", "pipe", "pipe"] });
    const rawLines = [];
    let pending = "";
    const capture = (chunk) => {
      if (!stage.raw) return;
      pending += chunk.toString();
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      // ANSI colour codes are stripped before matching; the printed line keeps them.
      for (const l of lines) if (stage.raw.test(l.replace(/\x1b\[[0-9;]*m/g, ""))) rawLines.push(l.trim());
    };
    child.stdout.on("data", (c) => (process.stdout.write(c), capture(c)));
    child.stderr.on("data", (c) => (process.stderr.write(c), capture(c)));
    child.on("close", (code) => {
      capture("\n");
      resolve({ code: code ?? 1, rawLines });
    });
  });
}

/** Runs the stages in order, stopping at the first non-zero exit. Returns the exit code. */
export async function runStages(title, stages) {
  const started = Date.now();
  const summary = [];
  for (const [i, stage] of stages.entries()) {
    console.log(`\n=== [${i + 1}/${stages.length}] ${stage.name}: ${stage.cmd}`);
    const t0 = Date.now();
    const { code, rawLines } = await runStage(stage);
    const line = `${stage.name}: EXIT=${code} (${((Date.now() - t0) / 1000).toFixed(0)} s)`;
    summary.push(line, ...rawLines.map((l) => `    ${l}`));
    console.log(`=== ${line}`);
    for (const l of rawLines) console.log(`    ${l}`);
    if (code !== 0) {
      console.log(`\n${title}: STOPPED at ${stage.name}\n  ${summary.join("\n  ")}`);
      return code;
    }
  }
  const total = ((Date.now() - started) / 1000).toFixed(0);
  console.log(`\n${title}: ALL ${stages.length} STAGES EXIT=0 (${total} s)\n  ${summary.join("\n  ")}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--list")) listStages("verify-staged", VERIFY_STAGES);
  else process.exitCode = await runStages("verify-staged", VERIFY_STAGES);
}
