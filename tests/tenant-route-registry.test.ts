import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EXPECTED_COUNTS, ROUTE_CLASS_LISTS, TENANT_ROUTE_REGISTRY } from "./helpers/tenant-route-registry";

/**
 * v5.0 W0 (lane A-SCAN) — every server entry point is classed tenant / public / desktop-only.
 *
 * Globs app/**\/route.ts, app/**\/page.tsx and every "use server" file under app/ or lib/, and
 * fails on an entry point the registry does not class (a new route nobody decided about) and on
 * a registry entry whose file is gone (stale). The three counts are pinned so a glob that
 * silently stops matching cannot pass as "nothing unregistered". Source text only — no DB.
 */

const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules" && e.name !== ".next" && e.name !== "tests") walk(p, out);
    } else out.push(path.relative(ROOT, p).split(path.sep).join("/"));
  }
  return out;
}

/** First statement is the "use server" directive (leading comments and blank lines allowed). */
const USE_SERVER = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/;

function entryPoints() {
  const app = walk(path.join(ROOT, "app"));
  const lib = walk(path.join(ROOT, "lib"));
  const routes = app.filter((f) => /(^|\/)route\.ts$/.test(f)).sort();
  const pages = app.filter((f) => /(^|\/)page\.tsx$/.test(f)).sort();
  const actions = [...app, ...lib]
    .filter((f) => /\.tsx?$/.test(f) && !/\.d\.ts$/.test(f) && !/\.test\./.test(f))
    .filter((f) => USE_SERVER.test(fs.readFileSync(path.join(ROOT, f), "utf8")))
    .sort();
  return { routes, pages, actions };
}

describe("A-SCAN — tenant route registry", () => {
  const { routes, pages, actions } = entryPoints();
  const all = [...routes, ...pages, ...actions];

  it("finds the expected number of each entry point", () => {
    expect({ routes: routes.length, pages: pages.length, actions: actions.length }).toEqual(EXPECTED_COUNTS);
    expect(actions).toEqual(["app/data-quality/actions.ts", "app/equity/actions.ts", "app/tenant-probe/actions.ts", "app/trades/actions.ts"]);
  });

  it("the USE_SERVER directive check sees the directive and only the directive", () => {
    expect(USE_SERVER.test(`// header\n/* block */\n"use server";\nexport async function a() {}`)).toBe(true);
    expect(USE_SERVER.test(`import x from "y";\nasync function a() { "use server"; }`)).toBe(false);
    expect(USE_SERVER.test(`"use client";\n`)).toBe(false);
  });

  it("no entry point is unregistered", () => {
    expect(all.filter((f) => !(f in TENANT_ROUTE_REGISTRY))).toEqual([]);
  });

  it("no registry entry is stale", () => {
    const present = new Set(all);
    expect(Object.keys(TENANT_ROUTE_REGISTRY).filter((f) => !present.has(f))).toEqual([]);
  });

  it("no path sits in two classes or twice in one", () => {
    const listed = Object.values(ROUTE_CLASS_LISTS).flat();
    expect(listed.filter((f, i) => listed.indexOf(f) !== i)).toEqual([]);
    expect(listed.length).toBe(Object.keys(TENANT_ROUTE_REGISTRY).length);
  });

  it("reports the class counts", () => {
    const by: Record<string, number> = {};
    for (const c of Object.values(TENANT_ROUTE_REGISTRY)) by[c] = (by[c] ?? 0) + 1;
    console.log(`[A-SCAN] routes ${routes.length} · pages ${pages.length} · actions ${actions.length} · ${JSON.stringify(by)}`);
    expect(by.tenant).toBeGreaterThan(0);
  });
});
