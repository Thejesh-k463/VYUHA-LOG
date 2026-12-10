/**
 * A second, pinned Node — used ONLY to run the licence-chunk hardening tool.
 *
 * The app builds and ships on the pinned Node 22.17.0 (see the note in
 * .github/workflows/release.yml: a newer Node broke better-sqlite3's prebuilt
 * binary on Windows). The hardening tool (tools/harden, bla-agents) needs
 * Node ^22.23.4 or >=24, and its Babel 8 dependencies need >=22.18. Moving the
 * project's Node for one build step would reopen the better-sqlite3 problem,
 * so this step gets its own Node instead (owner ruling 2026-12-10,
 * docs/DECISIONS.md "licence-chunk hardening").
 *
 * The archive comes from nodejs.org, keyed on the RUNNER's platform and
 * architecture (never the Tauri target — the tool runs here, on this machine),
 * and its SHA-256 must equal the value below, copied from
 * https://nodejs.org/dist/v24.22.3/SHASUMS256.txt on 2026-12-10. A mismatch
 * refuses; nothing unverified is ever extracted or run.
 *
 * Cached in /.tools/harden-node/ (gitignored). Re-used once verified.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const HARDEN_NODE_VERSION = "24.22.3";

/** archive name suffix → sha256 of the archive (nodejs.org SHASUMS256.txt). */
export const HARDEN_NODE_SHA256 = Object.freeze({
  "win-x64.zip": "e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f",
  "win-arm64.zip": "b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14",
  "darwin-arm64.tar.gz": "ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd",
  "darwin-x64.tar.gz": "977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7",
  "linux-x64.tar.gz": "061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2",
  "linux-arm64.tar.gz": "261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8",
});

/** Which archive this runner needs. Pure — unit-tested for every supported pair. */
export function hardenNodeArchive(platform = process.platform, arch = process.arch) {
  const os = { win32: "win", darwin: "darwin", linux: "linux" }[platform];
  if (!os || (arch !== "x64" && arch !== "arm64")) {
    throw new Error(`no pinned hardening Node for ${platform}/${arch}`);
  }
  const suffix = `${os}-${arch}.${os === "win" ? "zip" : "tar.gz"}`;
  const sha256 = HARDEN_NODE_SHA256[suffix];
  if (!sha256) throw new Error(`no pinned checksum for ${suffix}`);
  const folder = `node-v${HARDEN_NODE_VERSION}-${os}-${arch}`;
  return {
    folder,
    file: `node-v${HARDEN_NODE_VERSION}-${suffix}`,
    url: `https://nodejs.org/dist/v${HARDEN_NODE_VERSION}/node-v${HARDEN_NODE_VERSION}-${suffix}`,
    sha256,
    // Where the binary and npm's CLI sit inside the extracted folder.
    nodeRel: os === "win" ? "node.exe" : path.join("bin", "node"),
    npmCliRel:
      os === "win"
        ? path.join("node_modules", "npm", "bin", "npm-cli.js")
        : path.join("lib", "node_modules", "npm", "bin", "npm-cli.js"),
  };
}

function sha256File(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/**
 * Make sure the pinned Node is on disk and return `{ node, npmCli, version }`.
 * Throws on any failure — the caller's build must not continue without it.
 */
export async function ensureHardenNode(root = process.cwd()) {
  const a = hardenNodeArchive();
  const base = path.join(root, ".tools", "harden-node");
  const home = path.join(base, a.folder);
  const node = path.join(home, a.nodeRel);
  const npmCli = path.join(home, a.npmCliRel);
  const stamp = path.join(home, ".verified");

  const answers = () => {
    const v = execFileSync(node, ["--version"], { encoding: "utf8" }).trim();
    if (v !== `v${HARDEN_NODE_VERSION}`) throw new Error(`hardening Node reports ${v}, expected v${HARDEN_NODE_VERSION}`);
    if (!fs.existsSync(npmCli)) throw new Error(`hardening Node has no npm at ${npmCli}`);
  };

  if (fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8").trim() === a.sha256 && fs.existsSync(node)) {
    answers();
    return { node, npmCli, version: HARDEN_NODE_VERSION };
  }

  fs.mkdirSync(base, { recursive: true });
  fs.rmSync(home, { recursive: true, force: true });
  const archive = path.join(base, a.file);
  console.log(`• fetching Node ${HARDEN_NODE_VERSION} for the hardening step (${a.file}) …`);
  // Three attempts: every release runner downloads this, and there is no opt-out.
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(a.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
      lastError = null;
      break;
    } catch (e) {
      lastError = e;
      console.warn(`! download failed (attempt ${attempt} of 3): ${e.message}`);
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
  if (lastError) throw new Error(`download failed three times for ${a.url}: ${lastError.message}`);
  const got = sha256File(archive);
  if (got !== a.sha256) {
    fs.rmSync(archive, { force: true });
    throw new Error(`checksum mismatch for ${a.file}: got ${got}, pinned ${a.sha256} — refusing to extract`);
  }
  // Windows' own tar (bsdtar) reads a .zip; Git Bash's GNU tar on PATH does not.
  const tar =
    process.platform === "win32"
      ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
      : "tar";
  execFileSync(tar, ["-xf", archive, "-C", base], { stdio: "inherit" });
  fs.rmSync(archive, { force: true });
  answers();
  fs.writeFileSync(stamp, a.sha256 + "\n");
  return { node, npmCli, version: HARDEN_NODE_VERSION };
}

// `node scripts/fetch-harden-node.mjs` — fetch (or confirm) and print the path.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  ensureHardenNode()
    .then((r) => console.log(`• hardening Node v${r.version}: ${r.node}`))
    .catch((e) => {
      console.error(`✗ ${e.message}`);
      process.exit(1);
    });
}
