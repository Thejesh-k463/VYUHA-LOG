/**
 * Pure and file-walking helpers for scripts/harden-desktop.mjs — kept apart so
 * tests/harden-desktop.test.ts can exercise every rule without a build, a
 * second Node or the network.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

/** How much of the key body identifies it. 24 base64 characters = 144 bits. */
export const MARKER_LENGTH = 24;
/** More licence-bearing chunks than this means the bundle changed shape — stop and look. */
export const MAX_TARGETS = 12;
/**
 * What hardening ADDS to one chunk, in bytes. The tool's overhead is roughly
 * fixed per file, not proportional: measured 2026-12-10 at the `bankrupt`
 * profile, +0.85 to +1.22 MB on chunks of 12–16 KB. So the bound is on added
 * bytes — a ratio would wrongly refuse the day a licence chunk grows large.
 * Below the floor the file was not really transformed; above the ceiling
 * something else happened.
 */
export const MIN_ADDED_BYTES = 200_000;
export const MAX_ADDED_BYTES = 4_000_000;
/** Files the hardening tool may leave behind; none may reach the bundle or the repo. */
export const STRAY_NAMES = Object.freeze([".blarc", ".blarc.json", "bla.config.json", ".bla-hardened", ".bla-manifest.json"]);

/**
 * The first MARKER_LENGTH characters of the licence public key's BODY, read
 * from lib/license.ts. The generic PEM header is not used: any other key in the
 * bundle carries the same header.
 */
export function licenceKeyMarker(licenseSource) {
  const m = /LICENSE_PUBLIC_KEY_PEM\s*=\s*`-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=]+)\r?\n/.exec(licenseSource);
  if (!m) throw new Error("lib/license.ts: LICENSE_PUBLIC_KEY_PEM is not where the hardening step expects it");
  if (m[1].length < MARKER_LENGTH) throw new Error("lib/license.ts: the licence key body is shorter than the marker");
  return m[1].slice(0, MARKER_LENGTH);
}

/** The full PEM text of the key as the source states it (for the embedded-key check). */
export function licenceKeyPem(licenseSource) {
  const m = /LICENSE_PUBLIC_KEY_PEM\s*=\s*`(-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----\r?\n?)`/.exec(licenseSource);
  if (!m) throw new Error("lib/license.ts: cannot read LICENSE_PUBLIC_KEY_PEM");
  return m[1].replace(/\r\n/g, "\n");
}

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Every file under `dist`, as forward-slash paths relative to it. Skips the
 * bundled Node runtime (`node/` at the top) and every `node_modules` directory:
 * third-party code is never a target and never carries our key.
 */
export function listBundleFiles(dist) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules") continue;
      if (rel === "" && e.name === "node") continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), childRel);
      else if (e.isFile()) out.push(childRel);
    }
  };
  walk(dist, "");
  return out.sort();
}

/** Files (any type) whose bytes contain the marker. */
export function findMarkerFiles(dist, marker) {
  const needle = Buffer.from(marker, "utf8");
  return listBundleFiles(dist).filter((rel) => fs.readFileSync(path.join(dist, rel)).includes(needle));
}

/**
 * The targets must be exactly what the step knows how to prove: server-side
 * JavaScript chunks. Anything else carrying the key is a change in how the app
 * is bundled, and the build stops rather than ship it in clear or untested.
 * Returns a list of problems; empty means the set is acceptable.
 */
export function targetProblems(targets) {
  const problems = [];
  if (targets.length === 0) {
    problems.push("no file in the bundle carries the licence key — already hardened, or the licence module moved; rebuild from a clean desktop-dist");
  }
  if (targets.length > MAX_TARGETS) problems.push(`${targets.length} files carry the licence key (limit ${MAX_TARGETS})`);
  for (const rel of targets) {
    if (rel.startsWith(".next/static/")) {
      problems.push(`the licence key reached a BROWSER chunk: ${rel} (the load check cannot cover it)`);
    } else if (!rel.startsWith(".next/server/") || !rel.endsWith(".js")) {
      problems.push(`the licence key is in a file the step cannot harden: ${rel}`);
    }
  }
  return problems;
}

export function growthProblem(inBytes, outBytes) {
  const added = outBytes - inBytes;
  if (!(added >= MIN_ADDED_BYTES && added <= MAX_ADDED_BYTES)) {
    return `hardening added ${added} B to a ${inBytes} B chunk (expected ${MIN_ADDED_BYTES}–${MAX_ADDED_BYTES} B)`;
  }
  return null;
}

/** Text checks on one hardened chunk before it may replace the original. */
export function hardenedTextProblems(text, marker) {
  const problems = [];
  if (text.includes(marker)) problems.push("the licence key is still readable in the hardened chunk");
  // The tool's optional integrity mode ends the process when a debugger is
  // attached. It is OFF here (not ruled, untested with the desktop shell); if a
  // future tool version turns it on by default, this catches it.
  if (/process\s*\.\s*exit\s*\(/.test(text)) problems.push("the hardened chunk can end the process (process.exit)");
  return problems;
}

/** Tool leftovers anywhere under `dir` (same skips as listBundleFiles), plus report files. */
export function findStrays(dist) {
  const strays = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules") continue;
      if (rel === "" && e.name === "node") continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (STRAY_NAMES.includes(e.name) || e.name.endsWith(".bla-report.json")) strays.push(childRel);
      else if (e.isDirectory()) walk(path.join(dir, e.name), childRel);
    }
  };
  walk(dist, "");
  return strays;
}

/**
 * The verdicts a healthy UNHARDENED licence module must give. If the baseline
 * itself does not look like this, the self-test's vectors no longer match the
 * key format and the comparison would prove nothing.
 */
export function baselineProblems(result, expectedPemSha) {
  const problems = [];
  const v = result?.verdicts ?? {};
  if (!Array.isArray(result?.called) || result.called.length === 0) problems.push("the licence module exports nothing the self-test can call");
  if (v.pemSha !== undefined && v.pemSha !== expectedPemSha) problems.push("the embedded public key differs from lib/license.ts");
  // The key the default path REALLY hands to the signature check. Without this,
  // a transform that corrupted the embedded key would pass: every embedded-key
  // vector expects a refusal, and a wrong key refuses too.
  const used = [...(v.embeddedKeyUsed?.verify ?? []), ...(v.embeddedKeyUsed?.entitlement ?? [])];
  if (used.length === 0) problems.push("the self-test could not observe which key the embedded-key path verifies against");
  else if (used.some((h) => h !== expectedPemSha)) problems.push("the licence check verifies against a key that is not lib/license.ts's");
  if (v.verify) {
    if (v.verify.valid?.valid !== true) problems.push("a correctly signed key is not accepted (key format drifted from the self-test)");
    if (v.verify.signatureTampered?.valid !== false) problems.push("a key with an altered signature is accepted");
    if (v.verify.payloadTampered?.valid !== false) problems.push("a key with an altered payload is accepted");
    if (v.verify.otherBuild?.valid !== false) problems.push("a key signed by a different key is accepted by the embedded key");
    if (v.verify.revoked?.valid !== false) problems.push("a revoked key is accepted");
  }
  if (v.entitlement) {
    if (v.entitlement.licensed?.state !== "licensed") problems.push("a valid key does not give the licensed state");
    if (v.entitlement.expired?.state !== "expired-key") problems.push("an expired key does not give the expired-key state");
  }
  return problems;
}
