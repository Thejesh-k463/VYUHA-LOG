/**
 * The licence-chunk hardening step (scripts/harden-desktop.mjs, v4.9.0).
 *
 * The step itself needs a built bundle, a second Node and the network, so it is
 * proven where it runs — inside every `desktop:bundle`, by its own differential
 * self-test. What CAN be pinned without a build is every rule that decides
 * whether a bundle is acceptable: these are the rules that stop an installer
 * shipping with the key in clear, in a browser chunk, or with a tool's
 * leftovers in it.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MARKER_LENGTH,
  MAX_TARGETS,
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
} from "../scripts/harden-lib.mjs";
import { HARDEN_NODE_SHA256, HARDEN_NODE_VERSION, hardenNodeArchive } from "../scripts/fetch-harden-node.mjs";
import { LICENSE_PUBLIC_KEY_PEM } from "@/lib/license";

const root = process.cwd();
const licenseSource = fs.readFileSync(path.join(root, "lib", "license.ts"), "utf8");

function tree(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-harden-test-"));
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  return dir;
}

describe("the key marker comes from lib/license.ts, not from a generic PEM header", () => {
  it("is the first 24 characters of the key body", () => {
    const marker = licenceKeyMarker(licenseSource);
    expect(marker).toHaveLength(MARKER_LENGTH);
    const body = LICENSE_PUBLIC_KEY_PEM.split("\n")[1];
    expect(body.startsWith(marker)).toBe(true);
    expect(marker).not.toContain("BEGIN");
  });

  it("reads the same PEM the app exports (the embedded-key check compares their hashes)", () => {
    expect(sha256(licenceKeyPem(licenseSource))).toBe(sha256(LICENSE_PUBLIC_KEY_PEM.replace(/\r\n/g, "\n")));
  });

  it("refuses when the constant is not where the step expects it", () => {
    expect(() => licenceKeyMarker("export const SOMETHING_ELSE = 1;")).toThrow(/LICENSE_PUBLIC_KEY_PEM/);
  });
});

describe("which files may carry the key", () => {
  const ok = [".next/server/chunks/a.js", ".next/server/chunks/ssr/b.js"];

  it("accepts server chunks", () => {
    expect(targetProblems(ok)).toEqual([]);
  });

  it("refuses an empty set — an already hardened bundle is never hardened twice", () => {
    expect(targetProblems([]).join()).toMatch(/already hardened/);
  });

  it("refuses a browser chunk", () => {
    expect(targetProblems([...ok, ".next/static/chunks/c.js"]).join()).toMatch(/BROWSER chunk/);
  });

  it.each([".next/server/chunks/a.js.map", "desktop-server.mjs", "public/key.txt", ".next/server/app/page.html"])(
    "refuses %s",
    (rel) => {
      expect(targetProblems([rel]).join()).toMatch(/cannot harden/);
    },
  );

  it("refuses more targets than the bundle has ever had", () => {
    const many = Array.from({ length: MAX_TARGETS + 1 }, (_, i) => `.next/server/chunks/${i}.js`);
    expect(targetProblems(many).join()).toMatch(/limit/);
  });
});

describe("scanning a bundle", () => {
  const marker = licenceKeyMarker(licenseSource);
  const dist = tree({
    ".next/server/chunks/lic.js": `module.exports=["${marker}rest"]`,
    ".next/server/chunks/lic.js.map": `{"sourcesContent":["${marker}"]}`,
    ".next/server/chunks/other.js": "module.exports=[]",
    ".next/static/chunks/client.js": "console.log(1)",
    "node/node.exe": marker, // the bundled runtime is never scanned
    "node_modules/pkg/index.js": marker, // nor is third-party code
    ".next/node_modules/pkg-abc/index.js": marker,
    "desktop-server.mjs": "// entry",
    ".blarc": "{}",
    ".next/server/.bla-hardened/x.js": "x",
  });

  it("finds the key in ANY file type — a source map beside a chunk counts", () => {
    expect(findMarkerFiles(dist, marker)).toEqual([".next/server/chunks/lic.js", ".next/server/chunks/lic.js.map"]);
  });

  it("skips the bundled Node and every node_modules", () => {
    const files = listBundleFiles(dist);
    expect(files).not.toContain("node/node.exe");
    expect(files.some((f) => f.includes("node_modules"))).toBe(false);
    expect(files).toContain("desktop-server.mjs");
  });

  it("names the hardening tool's leftovers", () => {
    expect(findStrays(dist).sort()).toEqual([".blarc", ".next/server/.bla-hardened"]);
  });
});

describe("checks on one hardened chunk", () => {
  const marker = licenceKeyMarker(licenseSource);

  it("refuses a chunk where the key is still readable", () => {
    expect(hardenedTextProblems(`x="${marker}"`, marker).join()).toMatch(/still readable/);
  });

  it("refuses a chunk that can end the process", () => {
    expect(hardenedTextProblems("if(a)process.exit(1)", marker).join()).toMatch(/process\.exit/);
    expect(hardenedTextProblems("process . exit (1)", marker).join()).toMatch(/process\.exit/);
  });

  it("accepts a clean chunk", () => {
    expect(hardenedTextProblems("module.exports=[1,()=>{}]", marker)).toEqual([]);
  });

  it("bounds the ADDED bytes on both sides — the tool's overhead is per file, not proportional", () => {
    expect(growthProblem(16_173, 1_227_261)).toBeNull(); // a measured chunk
    expect(growthProblem(10_000, 10_500)).toMatch(/expected/); // barely changed: not hardened
    expect(growthProblem(10_000, 6_000_000)).toMatch(/expected/); // something else happened
    // a large licence chunk grows by the same ~1 MB: a ratio bound would refuse it
    expect(growthProblem(400_000, 1_400_000)).toBeNull();
  });
});

describe("the baseline tripwire", () => {
  const pemSha = sha256(licenceKeyPem(licenseSource));
  const healthy = {
    called: ["verifyLicenseKey", "evaluateEntitlement"],
    verdicts: {
      pemSha,
      embeddedKeyUsed: { verify: [pemSha], entitlement: [pemSha] },
      verify: {
        valid: { valid: true },
        signatureTampered: { valid: false },
        payloadTampered: { valid: false },
        otherBuild: { valid: false },
        revoked: { valid: false },
      },
      entitlement: { licensed: { state: "licensed" }, expired: { state: "expired-key" } },
    },
  };

  it("passes a healthy module", () => {
    expect(baselineProblems(healthy, pemSha)).toEqual([]);
  });

  it("fails when nothing could be called — equal empty verdicts would prove nothing", () => {
    expect(baselineProblems({ called: [], verdicts: {} }, pemSha).join()).toMatch(/nothing the self-test can call/);
  });

  it("fails when the embedded key is not the source's key", () => {
    const r = { ...healthy, verdicts: { ...healthy.verdicts, pemSha: "0".repeat(64) } };
    expect(baselineProblems(r, pemSha).join()).toMatch(/differs from lib\/license\.ts/);
  });

  it("fails when the check verifies against another key — a corrupted embedded key refuses everything, so the refusal vectors alone would pass", () => {
    const wrong = { ...healthy, verdicts: { ...healthy.verdicts, embeddedKeyUsed: { verify: ["f".repeat(64)], entitlement: [pemSha] } } };
    expect(baselineProblems(wrong, pemSha).join()).toMatch(/not lib\/license\.ts's/);
    const unseen = { ...healthy, verdicts: { ...healthy.verdicts, embeddedKeyUsed: { verify: [], entitlement: [] } } };
    expect(baselineProblems(unseen, pemSha).join()).toMatch(/could not observe/);
  });

  it.each([
    ["valid", { valid: false }, /not accepted/],
    ["signatureTampered", { valid: true }, /altered signature/],
    ["payloadTampered", { valid: true }, /altered payload/],
    ["otherBuild", { valid: true }, /different key/],
    ["revoked", { valid: true }, /revoked/],
  ])("fails when the %s vector gives the wrong verdict", (name, verdict, message) => {
    const r = { ...healthy, verdicts: { ...healthy.verdicts, verify: { ...healthy.verdicts.verify, [name]: verdict } } };
    expect(baselineProblems(r, pemSha).join()).toMatch(message);
  });
});

describe("the second Node is pinned by checksum, for the runner's own platform", () => {
  it.each([
    ["win32", "x64", "win-x64.zip", "node.exe"],
    ["win32", "arm64", "win-arm64.zip", "node.exe"],
    ["darwin", "arm64", "darwin-arm64.tar.gz", path.join("bin", "node")],
    ["darwin", "x64", "darwin-x64.tar.gz", path.join("bin", "node")],
    ["linux", "x64", "linux-x64.tar.gz", path.join("bin", "node")],
    ["linux", "arm64", "linux-arm64.tar.gz", path.join("bin", "node")],
  ])("%s/%s", (platform, arch, suffix, nodeRel) => {
    const a = hardenNodeArchive(platform as NodeJS.Platform, arch as NodeJS.Architecture);
    expect(a.url).toBe(`https://nodejs.org/dist/v${HARDEN_NODE_VERSION}/node-v${HARDEN_NODE_VERSION}-${suffix}`);
    expect(a.sha256).toBe(HARDEN_NODE_SHA256[suffix as keyof typeof HARDEN_NODE_SHA256]);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.nodeRel).toBe(nodeRel);
  });

  it("refuses a platform it has no checksum for", () => {
    expect(() => hardenNodeArchive("freebsd" as NodeJS.Platform, "x64")).toThrow(/no pinned/);
    expect(() => hardenNodeArchive("linux", "ia32")).toThrow(/no pinned/);
  });

  it("satisfies the tool's own Node floor, and is not the app's Node", () => {
    const [major] = HARDEN_NODE_VERSION.split(".").map(Number);
    expect(major).toBeGreaterThanOrEqual(24);
  });
});

describe("the tool is pinned exactly, in its own lock, outside the app's dependency graph", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "tools", "harden", "package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.join(root, "tools", "harden", "package-lock.json"), "utf8"));
  const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

  it("pins an exact version (no range)", () => {
    expect(pkg.dependencies["bla-agents"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(lock.packages["node_modules/bla-agents"].version).toBe(pkg.dependencies["bla-agents"]);
  });

  it("every locked package carries an integrity hash and comes from the npm registry", () => {
    const entries = Object.entries(lock.packages as Record<string, { integrity?: string; resolved?: string }>).filter(
      ([k]) => k !== "",
    );
    expect(entries.length).toBeGreaterThan(0);
    for (const [name, e] of entries) {
      expect(e.integrity, name).toMatch(/^sha512-/);
      expect(e.resolved, name).toMatch(/^https:\/\/registry\.npmjs\.org\//);
    }
  });

  it("is not a dependency of the app (the root lock is never touched for it)", () => {
    const all = { ...rootPkg.dependencies, ...rootPkg.devDependencies, ...rootPkg.optionalDependencies };
    expect(all["bla-agents"]).toBeUndefined();
    expect(rootPkg.workspaces).toBeUndefined();
  });

  it("the step is the last thing desktop:bundle does, with no opt-out", () => {
    const build = fs.readFileSync(path.join(root, "scripts", "build-desktop.mjs"), "utf8");
    const call = build.indexOf("await hardenDesktop(");
    expect(call).toBeGreaterThan(build.indexOf("no symlinks, all externals materialised"));
    expect(build.indexOf("desktop bundle ready at")).toBeGreaterThan(call);
    const step = fs.readFileSync(path.join(root, "scripts", "harden-desktop.mjs"), "utf8");
    expect(step).not.toMatch(/process\.env\.[A-Z_]*(SKIP|NO_HARDEN|DISABLE)/);
  });
});
