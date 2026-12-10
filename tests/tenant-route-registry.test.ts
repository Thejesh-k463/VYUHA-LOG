import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  BINDING_EXEMPT,
  EXPECTED_COUNTS,
  PUBLIC_IN_APP_GROUP,
  ROUTE_CLASS_LISTS,
  TENANT_ROUTE_REGISTRY,
} from "./helpers/tenant-route-registry";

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
  const layouts = app.filter((f) => /(^|\/)layout\.tsx$/.test(f)).sort();
  const loading = app.filter((f) => /(^|\/)loading\.tsx$/.test(f)).sort();
  const actions = [...app, ...lib]
    .filter((f) => /\.tsx?$/.test(f) && !/\.d\.ts$/.test(f) && !/\.test\./.test(f))
    .filter((f) => USE_SERVER.test(fs.readFileSync(path.join(ROOT, f), "utf8")))
    .sort();
  return { routes, pages, layouts, loading, actions };
}

describe("A-SCAN — tenant route registry", () => {
  const { routes, pages, layouts, loading, actions } = entryPoints();
  const all = [...routes, ...pages, ...layouts, ...actions];

  it("finds the expected number of each entry point", () => {
    expect({
      routes: routes.length,
      pages: pages.length,
      actions: actions.length,
      layouts: layouts.length,
      loading: loading.length,
    }).toEqual(EXPECTED_COUNTS);
    expect(layouts).toEqual(["app/(app)/layout.tsx", "app/(public)/layout.tsx"]);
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
    console.log(
      `[A-SCAN] routes ${routes.length} · pages ${pages.length} · layouts ${layouts.length} · loading ${loading.length} · actions ${actions.length} · ${JSON.stringify(by)}`,
    );
    expect(by.tenant).toBeGreaterThan(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════════
 * v5.0 W1 (B-ENTRY, R1-REVIEW revisions 5 and 10) — the binding shapes, read
 * from the AST (TypeScript compiler API, the pattern of
 * tests/readers-follow-writers.test.ts), so a comment, a string or a call
 * buried after another statement cannot pass for a binding. Route handlers
 * (`tenantRoute(`) are tests/tenant-route-binding.test.ts's.
 * ══════════════════════════════════════════════════════════════════════════ */

const TENANT_CONTEXT = "@/lib/platform/storage/tenant-context";

function parse(src: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

const has = (n: ts.Node, k: ts.SyntaxKind) => (ts.canHaveModifiers(n) ? ts.getModifiers(n) : undefined)?.some((m) => m.kind === k) ?? false;

/** `name` imported under its own name from `spec`. */
function importsName(sf: ts.SourceFile, name: string, spec: string): boolean {
  return sf.statements.some((st) => {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== spec) return false;
    const nb = st.importClause?.namedBindings;
    return !!nb && ts.isNamedImports(nb) && nb.elements.some((e) => e.name.text === name && !e.propertyName && !e.isTypeOnly);
  });
}

/** Every module specifier the file loads: import / export-from / dynamic import() / require(). */
function specifiers(sf: ts.SourceFile): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) out.push(n.moduleSpecifier.text);
    if (ts.isCallExpression(n) && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) {
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require")) out.push(n.arguments[0].text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const readsBook = (spec: string) => /^@\/lib\/(db|queries)(\/|$)/.test(spec);

/** Null when the default export is an async function declaration whose FIRST statement is `await bindRequestTenant()`. */
function pageBindingProblem(src: string, file: string): string | null {
  const sf = parse(src, file);
  for (const st of sf.statements) {
    if (ts.isExportAssignment(st)) return "`export default <expression>` — the binding cannot be checked; use `export default async function`";
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause) && st.exportClause.elements.some((e) => e.name.text === "default"))
      return "a re-exported default — the binding cannot be checked; use `export default async function`";
  }
  const fn = sf.statements.find(
    (st): st is ts.FunctionDeclaration => ts.isFunctionDeclaration(st) && has(st, ts.SyntaxKind.ExportKeyword) && has(st, ts.SyntaxKind.DefaultKeyword),
  );
  if (!fn?.body) return "no `export default function` with a body";
  if (!has(fn, ts.SyntaxKind.AsyncKeyword)) return "the default export is not async";
  const first = fn.body.statements[0];
  const call = first && ts.isExpressionStatement(first) && ts.isAwaitExpression(first.expression) ? first.expression.expression : undefined;
  if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== "bindRequestTenant" || call.arguments.length !== 0)
    return "the first statement is not `await bindRequestTenant()` (no arguments)";
  if (!importsName(sf, "bindRequestTenant", TENANT_CONTEXT)) return `bindRequestTenant is not imported from ${TENANT_CONTEXT}`;
  return null;
}

/** Every exported function of a "use server" file must be `async function f(…) { return withRequestTenant(…); … }`. */
function actionBindingProblems(src: string, file: string): string[] {
  const sf = parse(src, file);
  const out: string[] = [];
  let fns = 0;
  for (const st of sf.statements) {
    if (ts.isExportAssignment(st) || (ts.isExportDeclaration(st) && !st.isTypeOnly)) {
      out.push("a re-export or `export default <expression>` escapes the check");
      continue;
    }
    if (ts.isVariableStatement(st) && has(st, ts.SyntaxKind.ExportKeyword)) {
      for (const d of st.declarationList.declarations) out.push(`exported const ${d.name.getText(sf)} — a server action must be an exported async function declaration`);
      continue;
    }
    if (!ts.isFunctionDeclaration(st) || !has(st, ts.SyntaxKind.ExportKeyword)) continue;
    fns++;
    const name = st.name?.text ?? "default";
    if (!st.body) {
      out.push(`${name}: no body`);
      continue;
    }
    if (!has(st, ts.SyntaxKind.AsyncKeyword)) out.push(`${name}: not async`);
    const first = st.body.statements[0];
    const call = first && ts.isReturnStatement(first) ? first.expression : undefined;
    if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== "withRequestTenant")
      out.push(`${name}: the first statement is not \`return withRequestTenant(…)\``);
  }
  if (fns > 0 && !importsName(sf, "withRequestTenant", TENANT_CONTEXT)) out.push(`withRequestTenant is not imported from ${TENANT_CONTEXT}`);
  return out;
}

/** A (public)-group file — or a loading.tsx — must never bind a tenant nor load the book's modules. */
function bookAccessProblems(src: string, file: string, opts: { bind: boolean }): string[] {
  const sf = parse(src, file);
  const out = specifiers(sf).filter(readsBook).map((s) => `loads ${s}`);
  if (opts.bind) {
    const visit = (n: ts.Node) => {
      if (ts.isIdentifier(n) && n.text === "bindRequestTenant") out.push("names bindRequestTenant");
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  if (specifiers(sf).includes(TENANT_CONTEXT)) out.push(`imports ${TENANT_CONTEXT}`);
  return [...new Set(out)];
}

describe("B-ENTRY — the AST checks see the shape and only the shape", () => {
  const BIND = `import { bindRequestTenant } from "${TENANT_CONTEXT}";\n`;
  it("pages and layouts", () => {
    expect(pageBindingProblem(`${BIND}export default async function P() {\n  await bindRequestTenant();\n  return null;\n}`, "p.tsx")).toBeNull();
    // sync, second statement, an argument (the `{ optional: true }` escape hatch), a comment, no import, other forms
    expect(pageBindingProblem(`${BIND}export default function P() {\n  return null;\n}`, "p.tsx")).toMatch(/not async/);
    expect(pageBindingProblem(`${BIND}export default async function P() {\n  const x = 1;\n  await bindRequestTenant();\n}`, "p.tsx")).toMatch(/first statement/);
    expect(pageBindingProblem(`${BIND}export default async function P() {\n  await bindRequestTenant({ optional: true });\n}`, "p.tsx")).toMatch(/no arguments/);
    expect(pageBindingProblem(`${BIND}export default async function P() {\n  // await bindRequestTenant();\n  return 1;\n}`, "p.tsx")).toMatch(/first statement/);
    expect(pageBindingProblem(`export default async function P() {\n  await bindRequestTenant();\n}`, "p.tsx")).toMatch(/not imported/);
    expect(pageBindingProblem(`${BIND}const P = async () => { await bindRequestTenant(); };\nexport default P;`, "p.tsx")).toMatch(/export default <expression>/);
    expect(pageBindingProblem(`export { default } from "./other";`, "p.tsx")).toMatch(/re-exported default/);
  });
  it("server actions", () => {
    const W = `"use server";\nimport { withRequestTenant } from "${TENANT_CONTEXT}";\nexport type T = { a: 1 };\n`;
    expect(actionBindingProblems(`${W}export async function a(x: number) {\n  return withRequestTenant(async () => x);\n}`, "a.ts")).toEqual([]);
    expect(actionBindingProblems(`${W}export async function a() {\n  return 1;\n}`, "a.ts")).toEqual(["a: the first statement is not `return withRequestTenant(…)`"]);
    expect(actionBindingProblems(`${W}export async function a() {\n  const r = withRequestTenant(async () => 1);\n  return r;\n}`, "a.ts")).toHaveLength(1);
    expect(actionBindingProblems(`${W}export const a = async () => withRequestTenant(async () => 1);`, "a.ts")).toEqual([
      "exported const a — a server action must be an exported async function declaration",
    ]);
    expect(actionBindingProblems(`"use server";\nexport async function a() {\n  return withRequestTenant(async () => 1);\n}`, "a.ts")).toEqual([
      `withRequestTenant is not imported from ${TENANT_CONTEXT}`,
    ]);
    expect(actionBindingProblems(`${W}export { a } from "./b";`, "a.ts")).toHaveLength(1);
  });
  it("public files and loading files", () => {
    expect(bookAccessProblems(`import { cn } from "@/lib/utils";\nexport default function L() { return null; }`, "l.tsx", { bind: true })).toEqual([]);
    expect(bookAccessProblems(`import { getSettings } from "@/lib/queries/settings";`, "l.tsx", { bind: true })).toEqual(["loads @/lib/queries/settings"]);
    expect(bookAccessProblems(`import { db } from "@/lib/db";`, "l.tsx", { bind: false })).toEqual(["loads @/lib/db"]);
    expect(bookAccessProblems(`const m = await import("@/lib/db/schema");`, "l.tsx", { bind: false })).toEqual(["loads @/lib/db/schema"]);
    expect(bookAccessProblems(`import { bindRequestTenant as b } from "${TENANT_CONTEXT}";\nawait b();`, "l.tsx", { bind: true })).toEqual([
      "names bindRequestTenant",
      `imports ${TENANT_CONTEXT}`,
    ]);
    // a lib module whose name merely starts with "db" is not the book
    expect(bookAccessProblems(`import { x } from "@/lib/dbx";`, "l.tsx", { bind: true })).toEqual([]);
  });
});

describe("B-ENTRY — every entry point binds its tenant (R1-REVIEW revisions 5, 10)", () => {
  const { pages, layouts, loading, actions } = entryPoints();
  const src = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
  const inApp = (f: string) => f.startsWith("app/(app)/");
  const inPublic = (f: string) => f.startsWith("app/(public)/");

  it("every page and layout sits in a route group; no root app/layout.tsx remains", () => {
    expect([...pages, ...layouts].filter((f) => !inApp(f) && !inPublic(f))).toEqual([]);
    expect(fs.existsSync(path.join(ROOT, "app", "layout.tsx"))).toBe(false);
  });

  it("every tenant-class page and layout is in (app); every (public) file is public-class", () => {
    const tenantViews = [...pages, ...layouts].filter((f) => TENANT_ROUTE_REGISTRY[f] === "tenant");
    expect(tenantViews.filter((f) => !inApp(f))).toEqual([]);
    expect([...pages, ...layouts].filter(inPublic).filter((f) => TENANT_ROUTE_REGISTRY[f] !== "public")).toEqual([]);
  });

  it("a public-class page in (app) is a listed exception, and every listed exception is one", () => {
    const actual = pages.filter((f) => inApp(f) && TENANT_ROUTE_REGISTRY[f] === "public").sort();
    expect(actual).toEqual(Object.keys(PUBLIC_IN_APP_GROUP).sort());
  });

  it("the exemptions are real entry points (no stale exemption)", () => {
    const present = new Set([...pages, ...layouts, ...actions]);
    expect(Object.keys(BINDING_EXEMPT).filter((f) => !present.has(f))).toEqual([]);
  });

  it("every (app) page and layout's default export starts with `await bindRequestTenant()`", () => {
    const checked = [...pages, ...layouts].filter((f) => inApp(f) && !(f in BINDING_EXEMPT));
    const bad = checked.map((f) => [f, pageBindingProblem(src(f), f)]).filter(([, p]) => p !== null);
    expect(bad).toEqual([]);
    expect(checked.length).toBe(pages.filter(inApp).length + 1 - 2); // + the (app) layout, − the two probe pages
  });

  it("every exported function of a tenant 'use server' file returns withRequestTenant(…)", () => {
    const checked = actions.filter((f) => TENANT_ROUTE_REGISTRY[f] === "tenant" && !(f in BINDING_EXEMPT));
    expect(checked).toEqual(["app/data-quality/actions.ts", "app/equity/actions.ts", "app/trades/actions.ts"]);
    expect(checked.flatMap((f) => actionBindingProblems(src(f), f).map((p) => `${f}: ${p}`))).toEqual([]);
  });

  it("no file in the (public) group binds a tenant or loads @/lib/db / @/lib/queries (fails closed the other way)", () => {
    // + app/global-not-found.tsx: it renders for a URL that matches no route, so it must never need a tenant either.
    const files = [...walk(path.join(ROOT, "app", "(public)")).filter((f) => /\.tsx?$/.test(f)), "app/global-not-found.tsx"];
    expect(files.length).toBeGreaterThanOrEqual(9); // the layout + seven redirects + the global 404
    expect(files.flatMap((f) => bookAccessProblems(src(f), f, { bind: true }).map((p) => `${f}: ${p}`))).toEqual([]);
  });

  it("no loading.tsx loads the book (they render before any binding, so they bind nothing)", () => {
    expect(loading.flatMap((f) => bookAccessProblems(src(f), f, { bind: false }).map((p) => `${f}: ${p}`))).toEqual([]);
  });
});
