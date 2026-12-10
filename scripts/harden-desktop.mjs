/**
 * Harden the licence-bearing server chunks of desktop-dist (v4.9.0, owner
 * ruling 2026-12-10 — docs/DECISIONS.md "licence-chunk hardening").
 *
 * WHAT: the few built chunks that carry lib/license.ts (the public key and the
 * entitlement check) are rewritten by a pinned build-time tool (tools/harden)
 * so the key text and the check are no longer readable or patchable by a text
 * search. Nothing else in the bundle is touched: hardening every first-party
 * file was measured at about +950 MB and 15–20 s of start-up.
 *
 * WHAT IT IS NOT: protection against a determined analyst. The tool's own
 * documentation says it raises the cost of reading and patching; it does not
 * make either impossible. No secret lives in the app (the vendor signing key
 * never ships), and that stays the real protection.
 *
 * WHERE: the last step of scripts/build-desktop.mjs, so every path that
 * assembles desktop-dist gets it — `tauri build` locally and in release.yml
 * (through beforeBuildCommand), and ci.yml's bundle job — BEFORE Tauri bundles
 * and signs. There is no opt-out: any failure throws, and an unhardened or
 * half-hardened bundle cannot reach an installer.
 *
 * HOW IT IS PROVEN, ON EVERY BUILD: each build is a fresh transform with a
 * fresh random seed, so a proof from an earlier build says nothing about this
 * one. For each chunk, scripts/harden-selftest.cjs CALLS the licence functions
 * through the bundle's own runtime under the Node binary that ships, before
 * and after; the verdicts must be identical, and the original bytes are put
 * back if they are not.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { ensureHardenNode } from "./fetch-harden-node.mjs";
import {
  baselineProblems,
  findMarkerFiles,
  findStrays,
  growthProblem,
  hardenedTextProblems,
  licenceKeyMarker,
  licenceKeyPem,
  listBundleFiles,
  sha256,
  targetProblems,
  STRAY_NAMES,
} from "./harden-lib.mjs";

export const HARDEN_PROFILE = "bankrupt";
/**
 * Ceiling on the per-call cost of the entitlement check after hardening, as a
 * multiple of the same build's unhardened figure. Measured 2026-12-10 on the
 * dev machine: about 1.1–1.4× across runs (218–247 µs before, 298–322 µs after
 * on the recorded proof run; the signature check dominates). The check runs on every page render (the v4.9.0 load-suite
 * red, 6cb9d99, was this path), so a transform that made it several times
 * slower must not ship. 5× leaves room for a noisy CI runner.
 */
export const MAX_SLOWDOWN = 5;

function fail(message) {
  throw new Error(`harden: ${message}`);
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.error) fail(`${path.basename(cmd)} could not start: ${r.error.message}`);
  return r;
}

/** Install tools/harden from its own lock with the second Node's npm, scripts ignored. */
function ensureTool(root, hardenNode) {
  const toolDir = path.join(root, "tools", "harden");
  const want = JSON.parse(fs.readFileSync(path.join(toolDir, "package.json"), "utf8")).dependencies["bla-agents"];
  const lock = path.join(toolDir, "package-lock.json");
  if (!fs.existsSync(lock)) fail("tools/harden/package-lock.json is missing — the tool must be installed from a pinned lock");
  const cli = path.join(toolDir, "node_modules", "bla-agents", "dist", "cli.js");
  const installedPkg = path.join(toolDir, "node_modules", "bla-agents", "package.json");
  const installedLock = path.join(toolDir, "node_modules", ".package-lock.json");
  const fresh =
    fs.existsSync(cli) &&
    fs.existsSync(installedPkg) &&
    JSON.parse(fs.readFileSync(installedPkg, "utf8")).version === want &&
    fs.existsSync(installedLock) &&
    fs.statSync(installedLock).mtimeMs >= fs.statSync(lock).mtimeMs;
  if (!fresh) {
    console.log(`• installing the hardening tool (bla-agents ${want}) from tools/harden/package-lock.json …`);
    // Three attempts: this runs on every release runner with no opt-out, and one
    // transient download once cost a Windows installer (release.yml, npm ci).
    let r;
    for (let attempt = 1; attempt <= 3; attempt++) {
      r = run(hardenNode.node, [hardenNode.npmCli, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: toolDir });
      if (r.status === 0) break;
      console.warn(`! npm ci in tools/harden failed (attempt ${attempt} of 3)`);
    }
    if (r.status !== 0) fail(`npm ci in tools/harden failed three times (exit ${r.status}):\n${(r.stderr || r.stdout || "").slice(-1500)}`);
  }
  const got = JSON.parse(fs.readFileSync(installedPkg, "utf8")).version;
  if (got !== want) fail(`tools/harden has bla-agents ${got}, pinned ${want}`);
  return { cli, version: got };
}

/**
 * `scratch` is the process's cwd AND holds its database: the merged
 * server-render chunk loads lib/db, which creates `<cwd>/data/` and opens a
 * database on import. Neither may land in the bundle (the first trial run of
 * this step left `.next/data/vyuha.sqlite` in it).
 */
function selfTest(shippedNode, selftest, nextDir, chunkRel, marker, scratch, moduleIds) {
  const args = [selftest, nextDir, chunkRel, marker];
  if (moduleIds !== undefined) args.push(moduleIds.join(","));
  const r = run(shippedNode, args, {
    cwd: scratch,
    env: { ...process.env, VYUHA_DB_PATH: path.join(scratch, "selftest.sqlite"), NODE_OPTIONS: "" },
  });
  if (r.status !== 0) {
    return { ok: false, error: `exit ${r.status}: ${(r.stderr || "").trim().split(/\r?\n/).slice(0, 6).join(" | ").slice(0, 700)}` };
  }
  try {
    return { ok: true, result: JSON.parse(r.stdout) };
  } catch {
    return { ok: false, error: `unreadable output: ${r.stdout.slice(0, 200)}` };
  }
}

/**
 * @param {{ root?: string, dist?: string }} [opts]
 * @returns {Promise<object>} the report also written to /.harden-report.json
 */
export async function hardenDesktop(opts = {}) {
  const root = opts.root ?? process.cwd();
  const dist = opts.dist ?? path.join(root, "desktop-dist");
  const nextDir = path.join(dist, ".next");
  const started = Date.now();
  console.log("• hardening the licence chunks …");

  const licenseSource = fs.readFileSync(path.join(root, "lib", "license.ts"), "utf8");
  const marker = licenceKeyMarker(licenseSource);
  const expectedPemSha = sha256(licenceKeyPem(licenseSource));

  const filesBefore = listBundleFiles(dist);
  const targets = findMarkerFiles(dist, marker);
  const tp = targetProblems(targets);
  if (tp.length) fail(tp.join("; "));

  // The Node that ships is the Node that must run the hardened code.
  const exe = process.platform === "win32" ? "node.exe" : "node";
  const bundled = path.join(dist, "node", exe);
  const shippedNode = fs.existsSync(bundled) ? bundled : process.execPath;
  const shippedVersion = run(shippedNode, ["--version"]).stdout.trim();

  const hardenNode = await ensureHardenNode(root);
  const tool = ensureTool(root, hardenNode);
  const selftest = path.join(root, "scripts", "harden-selftest.cjs");

  const work = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-harden-"));
  const chunks = [];
  try {
    for (const [i, rel] of targets.entries()) {
      const abs = path.join(dist, rel);
      const chunkRel = rel.slice(".next/".length);
      const original = fs.readFileSync(abs);
      const t0 = Date.now();

      // 1. Baseline, on the original bytes.
      const scratch = path.join(work, `selftest-${i}`);
      fs.mkdirSync(scratch);
      const before = selfTest(shippedNode, selftest, nextDir, chunkRel, marker, scratch);
      if (!before.ok) fail(`${rel}: the self-test cannot run on the ORIGINAL chunk (${before.error})`);
      const bp = baselineProblems(before.result, expectedPemSha);
      if (bp.length) fail(`${rel}: the unhardened licence module fails its own baseline — ${bp.join("; ")}`);

      // 2. Transform a copy in the OS temp folder. cwd is that folder too, so
      //    the tool's seed file and reports never land in the bundle or the repo.
      const jobDir = path.join(work, `job-${i}`);
      fs.mkdirSync(jobDir);
      const inFile = path.join(jobDir, "chunk.js");
      const outFile = path.join(jobDir, "chunk.hardened.js");
      fs.writeFileSync(inFile, original);
      const r = run(
        hardenNode.node,
        [tool.cli, "protect", inFile, "-o", outFile, "--intensity", HARDEN_PROFILE, "--seed", randomBytes(32).toString("hex"), "--json"],
        { cwd: jobDir },
      );
      if (r.status !== 0 || !fs.existsSync(outFile)) {
        fail(`${rel}: the hardening tool failed (exit ${r.status}): ${(r.stderr || r.stdout || "").trim().slice(-700)}`);
      }
      const hardened = fs.readFileSync(outFile);

      // 3. Checks before the hardened bytes may replace the original.
      const problems = [...hardenedTextProblems(hardened.toString("utf8"), marker)];
      const gp = growthProblem(original.length, hardened.length);
      if (gp) problems.push(gp);
      const syntax = run(shippedNode, ["--check", outFile]);
      if (syntax.status !== 0) problems.push(`does not parse under the shipped Node ${shippedVersion}`);
      if (problems.length) fail(`${rel}: ${problems.join("; ")}`);

      // 4. Put it in place and CALL it. Identical verdicts, or the original goes back.
      fs.writeFileSync(abs, hardened);
      const after = selfTest(shippedNode, selftest, nextDir, chunkRel, marker, scratch, before.result.moduleIds);
      const same =
        after.ok &&
        JSON.stringify(after.result.verdicts) === JSON.stringify(before.result.verdicts) &&
        JSON.stringify(after.result.called) === JSON.stringify(before.result.called);
      const slow =
        after.ok && before.result.perCallMicros && after.result.perCallMicros
          ? after.result.perCallMicros / before.result.perCallMicros
          : null;
      if (!same || (slow !== null && slow > MAX_SLOWDOWN)) {
        fs.writeFileSync(abs, original);
        if (!after.ok) fail(`${rel}: the hardened chunk does not run under the shipped Node (${after.error}) — original restored`);
        if (!same) fail(`${rel}: the hardened licence module gives DIFFERENT verdicts from the original — original restored`);
        fail(`${rel}: the entitlement check is ${slow.toFixed(1)}× slower after hardening (ceiling ${MAX_SLOWDOWN}×) — original restored`);
      }

      chunks.push({
        file: rel,
        bytesBefore: original.length,
        bytesAfter: hardened.length,
        sha256Before: sha256(original),
        sha256After: sha256(hardened),
        called: before.result.called,
        perCallMicrosBefore: before.result.perCallMicros,
        perCallMicrosAfter: after.result.perCallMicros,
        ms: Date.now() - t0,
      });
      console.log(
        `  ✓ ${rel}  ${original.length} → ${hardened.length} B, verdicts identical (${before.result.called.join(", ")})`,
      );
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }

  // Final sweep over the whole bundle, every file type.
  const left = findMarkerFiles(dist, marker);
  if (left.length) fail(`the licence key is still readable in: ${left.join(", ")}`);
  // The step replaces bytes; it never adds, removes or renames a file. Any
  // difference in the file list is something a tool or the self-test left behind.
  const filesAfter = listBundleFiles(dist);
  const added = filesAfter.filter((f) => !filesBefore.includes(f));
  const removed = filesBefore.filter((f) => !filesAfter.includes(f));
  if (added.length || removed.length) {
    fail(`the bundle's file list changed during hardening — added: ${added.join(", ") || "none"}; removed: ${removed.join(", ") || "none"}`);
  }
  const strays = findStrays(dist);
  if (strays.length) fail(`the hardening tool left files in the bundle: ${strays.join(", ")}`);
  for (const dir of [root, path.join(root, "tools", "harden")]) {
    const inRepo = STRAY_NAMES.filter((n) => fs.existsSync(path.join(dir, n)));
    if (inRepo.length) fail(`the hardening tool left files in ${path.relative(root, dir) || "the repo root"}: ${inRepo.join(", ")}`);
  }

  const report = {
    hardenedAt: new Date().toISOString(),
    tool: `bla-agents@${tool.version}`,
    profile: HARDEN_PROFILE,
    hardenNode: `v${hardenNode.version}`,
    shippedNode: shippedVersion,
    chunks,
    bytesAdded: chunks.reduce((s, c) => s + c.bytesAfter - c.bytesBefore, 0),
    ms: Date.now() - started,
  };
  fs.writeFileSync(path.join(root, ".harden-report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(
    `• hardened ${chunks.length} licence chunk(s), +${(report.bytesAdded / 1048576).toFixed(2)} MiB, in ${(report.ms / 1000).toFixed(1)} s (report: .harden-report.json)`,
  );
  return report;
}
