import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
// The compiler that already ships in node_modules — the readers-follow-writers pattern, no new dependency.
import ts from "typescript";
import { TENANT_STATE_REGISTRY, type StateKind, type TenantStateEntry } from "./helpers/tenant-state-registry";

/**
 * v5.0 W0 (lane A-SCAN) — NO NEW PROCESS-WIDE MUTABLE STATE IN SERVER CODE.
 *
 * On the web edition one Node process serves every user (one SQLite file each). Module-level
 * mutable state is shared by all of them, so it is where one user's data reaches another.
 * This test parses every SERVER module (lib/**, app/**, proxy.ts; a file whose first statement
 * is "use client" is browser code and is skipped, as are *.test.* files and tests/) and reports:
 *
 *   let        a module-scope `let` / `var`
 *   map / set / weakmap / weakset   a module-scope `new Map(` … `new WeakSet(`
 *   static     a class static property initialised with one of those
 *   globalThis a cast of or write to `globalThis` ANYWHERE in the file (a slot on globalThis is
 *              process state whichever function writes it)
 *   prepare    a `.prepare(` evaluated at module scope (a top-level initializer, statement or IIFE)
 *   connection `new Database(` evaluated at module scope
 *   tenant-memo a call of a lib/platform/storage/tenant-memo.ts constructor (tenantStore / tenantState /
 *              sharedState / tenantInflight / perConnection, or an import alias of one) evaluated at module
 *              scope; named `<constructor>:<declaration>`. The same call inside a function body is not
 *              module scope (the `.prepare(` rule) — `sharedState` there still holds process-wide state,
 *              so read each new caller; this kind sees only the module-scope holders (v5.0 W3a-0).
 *
 * "Module scope" = evaluated when the module loads: everything outside function and method
 * bodies, EXCEPT an immediately-invoked function, whose body runs at load.
 *
 * Every finding must be in tests/helpers/tenant-state-registry.ts as RECORDED-W2 (W2 removes it)
 * or BENIGN (with the reason). Unregistered and stale entries both fail. A green scan is not
 * evidence on its own, so the first describe proves the scanner SEES each kind.
 *
 * Not covered (said plainly): a module-scope `const x = {}` / `[]` that is later mutated, and a
 * mutable value imported from a package. Neither exists among the §2 breakers; extend `KINDS` if
 * one is ever found.
 */

export interface StateFinding {
  file: string;
  line: number;
  kind: StateKind;
  name: string;
}

const COLLECTIONS: Record<string, StateKind> = { Map: "map", Set: "set", WeakMap: "weakmap", WeakSet: "weakset" };

/** lib/platform/storage/tenant-memo.ts's state constructors (v5.0 W3a-0: W2 moved process state behind them). */
// + tenantTable (exported tenant-memo.ts:30; R2-REVIEW §7: it "joins the scanner five names" — no caller today).
const TENANT_MEMO_CTORS: readonly string[] = ["tenantStore", "tenantState", "sharedState", "tenantInflight", "perConnection", "tenantTable"];

const unparen = (n: ts.Node): ts.Node => {
  let p = n.parent;
  while (p && ts.isParenthesizedExpression(p)) p = p.parent;
  return p;
};

function isClientModule(sf: ts.SourceFile): boolean {
  const first = sf.statements[0];
  return !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use client";
}

const isFunctionLike = (n: ts.Node): n is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(n) ||
  ts.isFunctionExpression(n) ||
  ts.isArrowFunction(n) ||
  ts.isMethodDeclaration(n) ||
  ts.isConstructorDeclaration(n) ||
  ts.isGetAccessorDeclaration(n) ||
  ts.isSetAccessorDeclaration(n);

/** An immediately-invoked function: `(() => …)()` / `(function () {…})()` — its body runs at load. */
const isIife = (n: ts.Node): boolean => {
  if (!ts.isArrowFunction(n) && !ts.isFunctionExpression(n)) return false;
  let child: ts.Node = n;
  let p = n.parent;
  while (p && ts.isParenthesizedExpression(p)) {
    child = p;
    p = p.parent;
  }
  return !!p && ts.isCallExpression(p) && p.expression === child;
};

const nameText = (n: ts.Node | undefined, sf: ts.SourceFile): string => (n ? n.getText(sf) : "<expr>");

/**
 * v5.0 W3a (D-SCHED, W3a-0 skeptic finding F2) — the import resolution behind the tenant-memo kind, syntactic (no
 * ts.Program: a whole-tree checker would multiply the scan's cost). Four escapes are closed, each by its own rule:
 *   F2a a destructured alias of a namespace import   `const { tenantStore: mk } = m; mk(…)`
 *   F2b a re-export barrel (cross-file)               `export { tenantStore as mk } from "./tenant-memo"` → `import { mk }`
 *   F2c a `.js` (or .ts / /index) specifier           `from "../storage/tenant-memo.js"`
 *   F2d element access                                `m["tenantStore"](…)`
 * Not covered (said plainly): a computed key (`m[name]`), `export * as ns from` barrels, a re-export through
 * `export const x = tenantStore`, and a package outside lib/ app/ re-exporting the module.
 */
/** A module id: the repo-relative path without its extension or a trailing /index. Null for a bare package. */
export function moduleId(fromFile: string, spec: string): string | null {
  let p: string;
  if (spec.startsWith("@/")) p = spec.slice(2);
  else if (spec.startsWith("./") || spec.startsWith("../")) p = path.posix.join(path.posix.dirname(fromFile), spec);
  else return null;
  return p.replace(/\.(?:[cm]?js|jsx|tsx?)$/, "").replace(/\/index$/, ""); // F2c
}
const fileModuleId = (file: string) => file.replace(/\.tsx?$/, "").replace(/\/index$/, "");
const IDENTITY_EXPORTS = new Map<string, string>(TENANT_MEMO_CTORS.map((c) => [c, c]));
/** module id → (exported name → the tenant-memo constructor it is). Filled by collectMemoBarrels. */
export type MemoBarrels = ReadonlyMap<string, ReadonlyMap<string, string>>;
const NO_BARRELS: MemoBarrels = new Map();

function exportsOf(id: string | null, barrels: MemoBarrels): ReadonlyMap<string, string> | undefined {
  if (id === null) return undefined;
  if (/(?:^|\/)tenant-memo$/.test(id)) return IDENTITY_EXPORTS;
  return barrels.get(id);
}

/** The file's import bindings to a tenant-memo constructor: named (local → ctor) and namespace (local → exports). */
function memoImports(sf: ts.SourceFile, file: string, barrels: MemoBarrels) {
  const named = new Map<string, string>();
  const ns = new Map<string, ReadonlyMap<string, string>>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.importClause?.isTypeOnly) continue;
    const ex = exportsOf(moduleId(file, st.moduleSpecifier.text), barrels);
    const nb = st.importClause?.namedBindings;
    if (!ex || !nb) continue;
    if (ts.isNamespaceImport(nb)) ns.set(nb.name.text, ex);
    else
      for (const el of nb.elements) {
        const ctor = ex.get((el.propertyName ?? el.name).text);
        if (ctor && !el.isTypeOnly) named.set(el.name.text, ctor);
      }
  }
  return { named, ns };
}

/** F2b: every lib/ app/ module that re-exports a constructor (directly or through another barrel), to a fixpoint. */
export function collectMemoBarrels(files: ReadonlyArray<{ file: string; text: string }>): MemoBarrels {
  const barrels = new Map<string, Map<string, string>>();
  const candidates = files
    .filter((f) => /\bexport\s*(?:\*|\{)/.test(f.text))
    .map((f) => ({ file: f.file, sf: ts.createSourceFile(f.file, f.text, ts.ScriptTarget.Latest, false, f.file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) }));
  for (let round = 0, changed = true; changed && round < 8; round++) {
    changed = false;
    for (const { file, sf } of candidates) {
      const out = new Map<string, string>();
      const { named } = memoImports(sf, file, barrels);
      for (const st of sf.statements) {
        if (!ts.isExportDeclaration(st) || st.isTypeOnly) continue;
        if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
          const src = exportsOf(moduleId(file, st.moduleSpecifier.text), barrels);
          if (!src) continue;
          if (!st.exportClause) for (const [k, v] of src) out.set(k, v); // export * from
          else if (ts.isNamedExports(st.exportClause))
            for (const el of st.exportClause.elements) {
              const ctor = src.get((el.propertyName ?? el.name).text);
              if (ctor) out.set(el.name.text, ctor);
            }
        } else if (st.exportClause && ts.isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) {
            const ctor = named.get((el.propertyName ?? el.name).text); // import { tenantStore }; export { tenantStore as x }
            if (ctor) out.set(el.name.text, ctor);
          }
        }
      }
      const id = fileModuleId(file);
      if (out.size > 0 && JSON.stringify([...out]) !== JSON.stringify([...(barrels.get(id) ?? [])])) {
        barrels.set(id, out);
        changed = true;
      }
    }
  }
  return barrels;
}

const prefilterCache = new WeakMap<MemoBarrels, RegExp>();
function prefilter(barrels: MemoBarrels): RegExp {
  let re = prefilterCache.get(barrels);
  if (!re) {
    // A barrel that RENAMES on re-export leaves no constructor token in its consumer: its export names join the filter.
    const names = new Set<string>(TENANT_MEMO_CTORS);
    for (const ex of barrels.values()) for (const k of ex.keys()) names.add(k);
    re = new RegExp(`\\b(?:let|var)\\b|globalThis|\\.prepare\\b|new\\s+Database\\b|new\\s+(?:Weak)?(?:Map|Set)\\b|\\b(?:${[...names].join("|")})\\b`);
    prefilterCache.set(barrels, re);
  }
  return re;
}

const keyText = (n: ts.Node | undefined): string | undefined =>
  n && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;

export function scanModuleState(file: string, text: string, barrels: MemoBarrels = NO_BARRELS): StateFinding[] {
  // A file with none of the tokens every kind needs cannot produce a finding — skip its parse (~40% of files).
  if (!prefilter(barrels).test(text)) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  if (isClientModule(sf)) return [];
  // Local names bound to a tenant-memo constructor: the constructor's own name always, plus every import alias
  // resolved through the module id (F2b barrels, F2c `.js`), plus F2a destructured / assigned namespace members.
  const imports = memoImports(sf, file, barrels);
  const memoLocal = new Map<string, string>([...IDENTITY_EXPORTS, ...imports.named]);
  const nsLocal = imports.ns;
  const nsMember = (obj: ts.Expression, key: string | undefined): string | undefined =>
    key === undefined || !ts.isIdentifier(obj) ? undefined : nsLocal.get(obj.text)?.get(key);
  if (nsLocal.size > 0) {
    const visitAlias = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer) {
        let init: ts.Expression = n.initializer;
        while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isNonNullExpression(init)) init = init.expression;
        // F2a: `const { tenantStore: mk } = m`
        if (ts.isObjectBindingPattern(n.name) && ts.isIdentifier(init))
          for (const el of n.name.elements) {
            const ctor = nsMember(init, keyText(el.propertyName ?? el.name));
            if (ctor && ts.isIdentifier(el.name)) memoLocal.set(el.name.text, ctor);
          }
        // F2a: `const mk = m.tenantStore` / `m["tenantStore"]`
        if (ts.isIdentifier(n.name)) {
          const ctor = ts.isPropertyAccessExpression(init)
            ? nsMember(init.expression, init.name.text)
            : ts.isElementAccessExpression(init)
              ? nsMember(init.expression, keyText(init.argumentExpression))
              : undefined;
          if (ctor) memoLocal.set(n.name.text, ctor);
        }
      }
      ts.forEachChild(n, visitAlias);
    };
    visitAlias(sf);
  }
  const out: StateFinding[] = [];
  const add = (node: ts.Node, kind: StateKind, name: string) =>
    out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, kind, name });

  /** The name of the nearest top-level declaration the node sits in (for a prepare / connection finding). */
  const ownerName = (n: ts.Node): string => {
    let cur: ts.Node | undefined = n;
    let best = "<expr>";
    while (cur && !ts.isSourceFile(cur)) {
      if (ts.isVariableDeclaration(cur)) best = nameText(cur.name, sf);
      else if ((ts.isFunctionDeclaration(cur) || ts.isClassDeclaration(cur)) && cur.name) best = cur.name.text;
      cur = cur.parent;
    }
    return best;
  };

  const enclosingFn = (n: ts.Node): string => {
    let cur: ts.Node | undefined = n.parent;
    while (cur && !ts.isSourceFile(cur)) {
      if (isFunctionLike(cur)) {
        if (cur.name) return cur.name.getText(sf);
        const p = unparen(cur);
        if (p && ts.isVariableDeclaration(p)) return nameText(p.name, sf);
        if (p && ts.isPropertyAssignment(p)) return nameText(p.name, sf);
        return "<anonymous>";
      }
      cur = cur.parent;
    }
    return "<module>";
  };

  // 1. globalThis, anywhere in the file.
  const visitGlobal = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && n.text === "globalThis" && !ts.isTypeQueryNode(n.parent)) {
      const p = unparen(n);
      const cast = p && (ts.isAsExpression(p) || ts.isTypeAssertionExpression(p) || ts.isSatisfiesExpression(p));
      // `globalThis.x = …` / `globalThis["x"] ??= …`
      const access = p && (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n ? p : undefined;
      const written =
        access &&
        ts.isBinaryExpression(access.parent) &&
        access.parent.left === access &&
        access.parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        access.parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
      if (cast || written) {
        // climb `globalThis as unknown as T` / parens / `!` to the declaration that aliases the slot
        let decl: ts.Node | undefined = cast ? p : undefined;
        while (
          decl &&
          (ts.isAsExpression(decl) || ts.isTypeAssertionExpression(decl) || ts.isSatisfiesExpression(decl) || ts.isParenthesizedExpression(decl) || ts.isNonNullExpression(decl))
        )
          decl = decl.parent;
        const name =
          decl && ts.isVariableDeclaration(decl)
            ? enclosingFn(n) === "<module>"
              ? nameText(decl.name, sf)
              : `${nameText(decl.name, sf)}@${enclosingFn(n)}` // a function-local alias: name the function too, so keys stay unique
            : written
              ? `globalThis.${ts.isPropertyAccessExpression(access) ? access.name.text : "[…]"}@${enclosingFn(n)}`
              : `<expr>@${enclosingFn(n)}`;
        add(n, "globalThis", name);
      }
    }
    ts.forEachChild(n, visitGlobal);
  };
  visitGlobal(sf);

  // 2. Module-scope evaluation: prepare / connection, and top-level collections.
  const visitModuleScope = (n: ts.Node): void => {
    if (isFunctionLike(n) && !isIife(n)) return; // a body that runs later, per call
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      for (const m of n.members) {
        if (ts.isPropertyDeclaration(m) && m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword) && m.initializer) {
          const init = m.initializer;
          if (ts.isNewExpression(init) && ts.isIdentifier(init.expression) && COLLECTIONS[init.expression.text]) {
            add(m, "static", `${n.name?.text ?? "<class>"}.${nameText(m.name, sf)}`);
          }
          visitModuleScope(init);
        }
        if (ts.isClassStaticBlockDeclaration(m)) visitModuleScope(m.body);
      }
      return;
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "prepare") {
      add(n, "prepare", ownerName(n));
    }
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "Database") {
      add(n, "connection", ownerName(n));
    }
    // A tenant-memo constructor evaluated at load: `x(` for an imported name, or `ns.x(` through a namespace import.
    if (ts.isCallExpression(n)) {
      let callee: ts.Expression = n.expression;
      while (ts.isParenthesizedExpression(callee) || ts.isNonNullExpression(callee)) callee = callee.expression;
      const memberCtor = (obj: ts.Expression, key: string | undefined) =>
        key !== undefined && TENANT_MEMO_CTORS.includes(key) ? key : nsMember(obj, key);
      const ctor = ts.isIdentifier(callee)
        ? memoLocal.get(callee.text)
        : ts.isPropertyAccessExpression(callee)
          ? memberCtor(callee.expression, callee.name.text)
          : ts.isElementAccessExpression(callee)
            ? memberCtor(callee.expression, keyText(callee.argumentExpression)) // F2d: `m["tenantStore"](…)`
            : undefined;
      if (ctor) add(n, "tenant-memo", `${ctor}:${ownerName(n)}`);
    }
    ts.forEachChild(n, visitModuleScope);
  };

  /** Names on which the file calls a mutator (`X.add(` / `.set(` / `.delete(` / `.clear(`) anywhere. */
  const mutated = new Set<string>();
  const visitMut = (n: ts.Node): void => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ts.isIdentifier(n.expression.expression) &&
      ["add", "set", "delete", "clear"].includes(n.expression.name.text)
    )
      mutated.add(n.expression.expression.text);
    ts.forEachChild(n, visitMut);
  };
  visitMut(sf);

  /**
   * A CONSTANT TABLE is not state: a Map/Set seeded from constructor arguments, never mutated in
   * its own module and not exported (so no other module can reach it to mutate it). An EMPTY
   * collection, a mutated one, or an exported one is reported.
   */
  const isConstantTable = (st: ts.VariableStatement, d: ts.VariableDeclaration, init: ts.NewExpression): boolean => {
    if (!init.arguments || init.arguments.length === 0) return false;
    if (st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return false;
    return ts.isIdentifier(d.name) && !mutated.has(d.name.text);
  };

  // 3. Top-level declarations (including those nested in a top-level if / block / try, which also run at load).
  const visitStatement = (st: ts.Statement): void => {
    if (ts.isVariableStatement(st)) {
      const isLet = (st.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== ts.NodeFlags.Const;
      for (const d of st.declarationList.declarations) {
        if (isLet) add(d, "let", nameText(d.name, sf));
        const init = d.initializer;
        if (init && ts.isNewExpression(init) && ts.isIdentifier(init.expression) && COLLECTIONS[init.expression.text]) {
          if (!isConstantTable(st, d, init)) add(d, COLLECTIONS[init.expression.text], nameText(d.name, sf));
        }
      }
    } else if (ts.isBlock(st)) st.statements.forEach(visitStatement);
    else if (ts.isIfStatement(st)) {
      visitStatement(st.thenStatement);
      if (st.elseStatement) visitStatement(st.elseStatement);
    } else if (ts.isTryStatement(st)) {
      visitStatement(st.tryBlock);
      if (st.catchClause) visitStatement(st.catchClause.block);
      if (st.finallyBlock) visitStatement(st.finallyBlock);
    }
  };
  for (const st of sf.statements) {
    visitStatement(st);
    visitModuleScope(st);
  }
  return out.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind));
}

/** Server modules: lib/**, app/**, proxy.ts — .ts/.tsx, no .d.ts, no *.test.*, nothing under a tests/ folder. */
export function listServerFiles(cwd = process.cwd()): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && e.name !== "tests" && e.name !== ".next") walk(p);
      } else if (/\.tsx?$/.test(e.name) && !/\.d\.ts$/.test(e.name) && !/\.test\./.test(e.name)) {
        out.push(path.relative(cwd, p).split(path.sep).join("/"));
      }
    }
  };
  walk(path.join(cwd, "lib"));
  walk(path.join(cwd, "app"));
  if (fs.existsSync(path.join(cwd, "proxy.ts"))) out.push("proxy.ts");
  return out.sort();
}

const keyOf = (x: { file: string; kind: string; name: string }) => `${x.file} ${x.kind} ${x.name}`;

describe("A-SCAN — the scanner sees every kind it guards (inline fixtures)", () => {
  const FIXTURE = [
    `import Database from "better-sqlite3";`,
    `let counter = 0;`,
    `export var legacy = 1;`,
    `const cache = new Map<string, number>();`,
    `const seen = new Set();`,
    `const byConn = new WeakMap();`,
    `const tags = new WeakSet();`,
    `const conn = new Database("x.sqlite");`,
    `const stmt = conn.prepare("select 1");`,
    `const g = globalThis as unknown as { __slot?: number };`,
    `if (process.env.X) { let nested = 2; }`,
    `const lazy = (() => conn.prepare("select 2"))();`,
    `class Pool { static all = new Map(); }`,
    `export function later() {`,
    `  let local = 0; const m = new Map(); conn.prepare("select 3");`,
    `  (globalThis as { flag?: boolean }).flag = true;`,
    `  globalThis.direct = 1;`,
    `  return local + m.size;`,
    `}`,
    `type T = typeof globalThis;`,
    `const okConst = 3; const fetcher = () => globalThis.fetch;`,
    `const TABLE = new Set(["a", "b"]);`,
    `const grown = new Set(["a"]); export function grow() { grown.add("b"); }`,
    `export const SHARED = new Map([["a", 1]]);`,
  ].join("\n");

  it("reports each kind at module scope, and nothing function-local or in a type position", () => {
    const got = scanModuleState("fixture.ts", FIXTURE).map((f) => `${f.line} ${f.kind} ${f.name}`);
    expect(got).toEqual([
      "2 let counter",
      "3 let legacy",
      "4 map cache",
      "5 set seen",
      "6 weakmap byConn",
      "7 weakset tags",
      "8 connection conn",
      "9 prepare stmt",
      "10 globalThis g",
      "11 let nested",
      "12 prepare lazy",
      "13 static Pool.all",
      "16 globalThis <expr>@later",
      "17 globalThis globalThis.direct@later",
      // 22 TABLE: a seeded, never-mutated, unexported table is a constant, not state
      "23 set grown",
      "24 map SHARED",
    ]);
  });

  it("reports each tenant-memo constructor called at module scope (alias and namespace too), and none function-local", () => {
    const MEMO = [
      `import { tenantStore, tenantState, sharedState, tenantInflight, perConnection as perConn } from "@/lib/platform/storage/tenant-memo";`,
      `import * as memo from "@/lib/platform/storage/tenant-memo";`,
      `const store = tenantStore(() => ({ n: 0 }));`,
      `const slot = tenantState("x.slot", () => ({ n: 0 }));`,
      `const files = sharedState("x.files", () => new Map());`,
      `const first = tenantInflight("x.run", "k", async () => 1);`,
      `const stmt = perConn((c: { prepare(s: string): unknown }) => c.prepare("select 1"));`,
      `const viaNs = memo.sharedState("x.ns", () => ({}));`,
      `export function later() {`,
      `  const a = tenantStore(() => 0); const b = tenantState("y", () => 0); const c = sharedState("y", () => 0);`,
      `  return [a, b, c, tenantInflight("y", "k", async () => 1), perConn(() => 0), memo.tenantState("z", () => 0)];`,
      `}`,
      `const lazySlot = () => tenantState("x.lazy", () => ({ held: false }));`,
      `const table = memo.tenantTable<number>("x.table");`,
    ].join("\n");
    const got = scanModuleState("memo-fixture.ts", MEMO).map((f) => `${f.line} ${f.kind} ${f.name}`);
    expect(got).toEqual([
      "3 tenant-memo tenantStore:store",
      "4 tenant-memo tenantState:slot",
      "5 tenant-memo sharedState:files",
      "6 tenant-memo tenantInflight:first",
      "7 tenant-memo perConnection:stmt",
      "8 tenant-memo sharedState:viaNs",
      "14 tenant-memo tenantTable:table",
    ]);
    // A file whose ONLY state is a tenantTable call must reach the AST pass (the token pre-filter once missed it).
    const ONLY_TABLE = [`import { tenantTable } from "@/lib/platform/storage/tenant-memo";`, `const t = tenantTable<number>("x.only");`].join("\n");
    expect(scanModuleState("table-only.ts", ONLY_TABLE).map((f) => `${f.kind} ${f.name}`)).toEqual(["tenant-memo tenantTable:t"]);
  });

  // v5.0 W3a (D-SCHED) — W3a-0 skeptic F2: one fixture per escape, each red when its own rule is reverted.
  const MEMO_PATH = "@/lib/platform/storage/tenant-memo";
  const memoOf = (file: string, src: string[], barrels?: MemoBarrels) =>
    scanModuleState(file, src.join("\n"), barrels).map((f) => `${f.line} ${f.kind} ${f.name}`);

  it("F2a: a destructured (or assigned) alias of a namespace import is the constructor", () => {
    expect(
      memoOf("lib/a/f2a.ts", [
        `import * as m from "${MEMO_PATH}";`,
        `const { tenantStore: mk, sharedState: sh } = m;`,
        `const s = mk(() => 0);`,
        `const t = sh("f2a.shared", () => 0);`,
        `const pick = m["tenantState"];`,
        `const u = pick("f2a.u", () => 0);`,
        `export function later() { const { tenantStore: inner } = m; return inner(() => 1); }`,
      ]),
    ).toEqual(["3 tenant-memo tenantStore:s", "4 tenant-memo sharedState:t", "6 tenant-memo tenantState:u"]);
  });

  it("F2b: a re-export barrel — renamed, `export *`, a local re-export, and a barrel of a barrel — is followed across files", () => {
    const barrels = collectMemoBarrels([
      { file: "lib/b/barrel.ts", text: `export { tenantStore as makeStore, sharedState } from "../platform/storage/tenant-memo";\nexport { other } from "./other";` },
      { file: "lib/b/star/index.ts", text: `export * from "@/lib/platform/storage/tenant-memo";` },
      { file: "lib/b/local.ts", text: `import { tenantInflight } from "${MEMO_PATH}";\nexport { tenantInflight as once };` },
      { file: "lib/b/outer.ts", text: `export { makeStore as deepStore } from "./barrel";` },
    ]);
    expect(
      memoOf(
        "lib/c/f2b.ts",
        [
          `import { makeStore } from "@/lib/b/barrel";`,
          `import * as star from "@/lib/b/star";`,
          `import { once as o } from "../b/local";`,
          `import { deepStore } from "@/lib/b/outer";`,
          `const a = makeStore(() => 0);`,
          `const b = star.tenantTable<number>("f2b.t");`,
          `const c = o("f2b.run", "k", async () => 1);`,
          `const d = deepStore(() => 0);`,
        ],
        barrels,
      ),
    ).toEqual(["5 tenant-memo tenantStore:a", "6 tenant-memo tenantTable:b", "7 tenant-memo tenantInflight:c", "8 tenant-memo tenantStore:d"]);
    // A consumer holding ONLY a renamed export carries no constructor token: the token prefilter must know the name.
    expect(memoOf("lib/c/only.ts", [`import { makeStore } from "@/lib/b/barrel";`, `const only = makeStore(() => 0);`], barrels)).toEqual([
      "2 tenant-memo tenantStore:only",
    ]);
  });

  it("F2c: a `.js` (or /index) specifier resolves to tenant-memo", () => {
    expect(
      memoOf("lib/platform/jobs/f2c.ts", [
        `import { tenantState as st } from "../storage/tenant-memo.js";`,
        `import { perConnection as pc } from "../storage/tenant-memo/index";`,
        `const s = st("f2c.s", () => 0);`,
        `const p = pc(() => 0);`,
      ]),
    ).toEqual(["3 tenant-memo tenantState:s", "4 tenant-memo perConnection:p"]);
  });

  it("F2d: element access on a namespace (or on any object, by the constructor's own name) is a call of it", () => {
    expect(
      memoOf("lib/a/f2d.ts", [
        `import * as m from "${MEMO_PATH}";`,
        `const s = m["tenantStore"](() => 0);`,
        "const t = m[`sharedState`](\"f2d.t\", () => 0);",
        `const key = "tenantStore"; const notStatic = m[key](() => 0);`,
      ]),
    ).toEqual(["2 tenant-memo tenantStore:s", "3 tenant-memo sharedState:t"]);
  });

  it('skips a "use client" module entirely', () => {
    expect(scanModuleState("c.tsx", `"use client";\nlet x = 0;\nconst m = new Map();`)).toEqual([]);
  });
});

describe("A-SCAN — every module-level mutable state in server code is registered", () => {
  let findings: StateFinding[] = [];
  let fileCount = 0;

  // ONE walk of all ~570 server files, shared by the its below (each it < 5 ms). Measured locally 2026-12-10 by the
  // `[A-SCAN] scan N ms` line: 2,456 / 2,507 ms (two runs; 569 files, ~340 parsed). The timeout is raised because the Windows CI runner is > 15x
  // slower on file work (AGENTS.md "Testing"), which would put this hook past the 30 s config default there.
  beforeAll(() => {
    const t0 = performance.now();
    const files = listServerFiles().map((file) => ({ file, text: fs.readFileSync(path.join(process.cwd(), file), "utf8") }));
    fileCount = files.length;
    const barrels = collectMemoBarrels(files); // F2b: the tree's own re-export barrels (none on 2026-12-11)
    findings = files.flatMap((f) => scanModuleState(f.file, f.text, barrels));
    console.log(`[A-SCAN] scan ${Math.round(performance.now() - t0)} ms`);
  }, 90_000);

  it("scans a plausible number of server files (a broken walk would scan none)", () => {
    expect(fileCount).toBeGreaterThan(400);
    expect(findings.length).toBeGreaterThan(10);
  });

  it("the registry has no duplicate keys and every entry carries its reason or its W2 row", () => {
    const keys = TENANT_STATE_REGISTRY.map(keyOf);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    const bad = TENANT_STATE_REGISTRY.filter((e: TenantStateEntry) =>
      e.status === "BENIGN" ? e.reason.trim().length < 10 : !(e.breaker >= 1 && e.breaker <= 14),
    ).map(keyOf);
    expect(bad).toEqual([]);
  });

  it("every finding has a unique key (a second same-named finding cannot hide behind a registered one)", () => {
    const keys = findings.map(keyOf);
    expect(findings.filter((f, i) => keys.indexOf(keyOf(f)) !== i).map((f) => `${keyOf(f)}  (line ${f.line})`)).toEqual([]);
  });

  it("no finding is unregistered (new process-wide state needs a W2 row or a BENIGN reason)", () => {
    const known = new Set(TENANT_STATE_REGISTRY.map(keyOf));
    const unregistered = [...new Set(findings.filter((f) => !known.has(keyOf(f))).map((f) => `${keyOf(f)}  (line ${f.line})`))];
    expect(unregistered).toEqual([]);
  });

  it("no registry entry is stale (a fixed breaker leaves the registry in the same change)", () => {
    const found = new Set(findings.map(keyOf));
    expect(TENANT_STATE_REGISTRY.filter((e) => !found.has(keyOf(e))).map(keyOf)).toEqual([]);
  });

  it("reports the RECORDED-W2 count (W2's goal is 0)", () => {
    const recorded = TENANT_STATE_REGISTRY.filter((e) => e.status === "RECORDED-W2");
    const byLane: Record<string, number> = {};
    for (const e of recorded) if (e.status === "RECORDED-W2") byLane[e.lane] = (byLane[e.lane] ?? 0) + 1;
    const benign = TENANT_STATE_REGISTRY.length - recorded.length;
    console.log(`[A-SCAN] RECORDED-W2 ${recorded.length} ${JSON.stringify(byLane)} · BENIGN ${benign} · findings ${findings.length} in ${fileCount} files`);
    expect(recorded.length).toBeGreaterThanOrEqual(0);
  });
});
