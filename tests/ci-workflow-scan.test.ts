import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4.9.0 IN-03. Two release reruns had causes no unit test could see:
//  - a RETIRED runner label — GitHub retired the macOS runner the e2e matrix named and both jobs were
//    cancelled 07–19 Nov with nobody noticing;
//  - a BUILD-TIME network fetch — `next/font/google` downloads from Google during `next build` and
//    failed CI and the Windows release leg (STATE row 27, FAIL-AJ; fixed by IN-01).
// ci.yml runs this file as its own step right after `npm ci`, before anything slow.

const ROOT = process.cwd();

/** GitHub-hosted runner labels that are retired (or retiring) — a job naming one never starts. */
const RETIRED_RUNNERS = ["macos-13", "macos-14", "windows-2019", "ubuntu-20.04"];

/** Module specifiers that fetch from the network while `next build` runs. */
const BUILD_TIME_FETCHES = ["next/font/google"];

const SOURCE_DIRS = ["app", "components", "lib"];
const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Lines (1-based) of a workflow that USE `label` as a whole token. YAML comments are dropped
 * first: the workflows explain each retirement in a comment, and the note is not a use.
 */
function findRunnerLabel(yaml: string, label: string): number[] {
  const re = new RegExp(`(^|[^A-Za-z0-9._/-])${escape(label)}(?![A-Za-z0-9._-])`);
  return yaml
    .split(/\r?\n/)
    .flatMap((line, i) => (re.test(line.replace(/(^|\s)#.*$/, "")) ? [i + 1] : []));
}

/** Lines (1-based) of a source file that name `mod` as a quoted module specifier (import, require, mock). */
function findModuleSpecifier(source: string, mod: string): number[] {
  const re = new RegExp(`["']${escape(mod)}["']`);
  return source.split(/\r?\n/).flatMap((line, i) => (re.test(line) ? [i + 1] : []));
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p);
    return [p];
  });
}

describe("the scanners", () => {
  it("find a runner label in use, not in a comment or inside a longer label", () => {
    expect(findRunnerLabel("runs-on: macos-14", "macos-14")).toEqual([1]);
    expect(findRunnerLabel("x\n        os: [ubuntu-latest, macos-14]", "macos-14")).toEqual([2]);
    expect(findRunnerLabel("runs-on: macos-14 # old", "macos-14")).toEqual([1]);
    expect(findRunnerLabel("os: [ubuntu-latest, macos-15]", "macos-14")).toEqual([]);
    expect(findRunnerLabel("runs-on: macos-14-large", "macos-14")).toEqual([]);
    expect(findRunnerLabel("    # NOT macos-14: retired", "macos-14")).toEqual([]);
    expect(findRunnerLabel("runs-on: macos-15   # macos-14 is retired", "macos-14")).toEqual([]);
  });

  it("find a quoted module specifier, not prose naming it", () => {
    expect(findModuleSpecifier('a\nimport { Inter } from "next/font/google";', "next/font/google")).toEqual([2]);
    expect(findModuleSpecifier("vi.mock('next/font/google', f)", "next/font/google")).toEqual([1]);
    expect(findModuleSpecifier('import localFont from "next/font/local";', "next/font/google")).toEqual([]);
    expect(findModuleSpecifier("// `next/font/google` fetched these", "next/font/google")).toEqual([]);
  });
});

describe("CI workflow scan (IN-03)", () => {
  const workflowDir = path.join(ROOT, ".github", "workflows");
  const workflows = readdirSync(workflowDir).filter((f) => /\.ya?ml$/.test(f));

  it("finds the workflows", () => {
    expect(workflows).toContain("ci.yml");
  });

  it.each(workflows)("%s names no retired runner label", (file) => {
    const text = readFileSync(path.join(workflowDir, file), "utf8");
    const hits = RETIRED_RUNNERS.flatMap((label) => findRunnerLabel(text, label).map((line) => `${file}:${line} ${label}`));
    expect(hits).toEqual([]);
  });

  it("no source under app/ components/ lib/ imports a build-time network fetch", () => {
    const hits = SOURCE_DIRS.flatMap((d) => walk(path.join(ROOT, d)))
      .filter((f) => SOURCE_EXT.test(f))
      .flatMap((f) => {
        const text = readFileSync(f, "utf8");
        return BUILD_TIME_FETCHES.flatMap((mod) =>
          findModuleSpecifier(text, mod).map((line) => `${path.relative(ROOT, f)}:${line} ${mod}`),
        );
      });
    expect(hits).toEqual([]);
  });
});
