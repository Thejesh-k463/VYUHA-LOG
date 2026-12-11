import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ROUTE_CLASS_LISTS } from "./helpers/tenant-route-registry";
import { BOOK, openTwoTenants, seedDistinctBooks, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W1 (B-ENTRY-R, review R1 revisions 6, 7, 10) — every tenant-class ROUTE HANDLER resolves its tenant.
 *
 * Half 1 (static, an AST read with the TypeScript compiler API, the pattern of
 * tests/readers-follow-writers.test.ts): every HTTP-method export of every `app/api/**\/route.ts` the registry
 * (tests/helpers/tenant-route-registry.ts) classes `tenant` is `export const M = tenantRoute(…)`, with
 * `tenantRoute` imported from `@/lib/platform/storage/tenant-context`; `public` / `desktop-only` routes never
 * name `tenantRoute`. A plain `export async function GET` in a tenant route is a request that runs with no tenant
 * on the web edition — it throws TENANT_MISSING at its first DB read at best.
 *
 * Half 2 (behaviour, web edition, two books both with account id 1 — tests/helpers/two-tenants.ts): real
 * wrapped handlers answer 500 `{ error: "TENANT_MISSING" }` with no (or a forged) tenant header and the header's
 * tenant's book with a signed one. `requestTenant()` reads `next/headers`, not `req.headers`, and vitest has no
 * request store, so `next/headers` is mocked to serve `hdr.value` — the one stand-in in this file.
 */

const ROOT = path.resolve(".");
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const CTX_MODULE = "@/lib/platform/storage/tenant-context";
/**
 * The one tenant route NOT wrapped at its export, by design: the W1 spike probe 404s unless VYUHA_TENANT_PROBE=1
 * and keeps that gate OUTSIDE tenantRoute( so a disabled probe never reads a header (its own header comment). Its
 * GET must still delegate to a module-level `tenantRoute(` const — asserted below, not skipped.
 */
const DELEGATING_EXCEPTIONS: Record<string, string> = {
  "app/api/tenant-probe/route.ts": "probe gate sits outside tenantRoute( (R1 §3.4c); GET delegates to a tenantRoute const",
};

const apiRoutes = (cls: "tenant" | "public" | "desktop-only") =>
  ROUTE_CLASS_LISTS[cls].filter((f) => f.startsWith("app/api/") && f.endsWith("/route.ts"));

const parsed = new Map<string, ts.SourceFile>();
const parse = (rel: string, src?: string): ts.SourceFile => {
  if (src !== undefined) return ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let sf = parsed.get(rel);
  if (!sf) parsed.set(rel, (sf = ts.createSourceFile(rel, fs.readFileSync(path.join(ROOT, rel), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)));
  return sf;
};

const hasExport = (n: ts.Node) =>
  ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

const isTenantRouteCall = (e: ts.Expression | undefined): e is ts.CallExpression =>
  !!e && ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "tenantRoute";

/** Every violation of "each HTTP export is a tenantRoute( call" in one source file; [] = bound. */
function bindingViolations(rel: string, src?: string): string[] {
  const sf = parse(rel, src);
  const out: string[] = [];
  let methods = 0;
  let imported = false;
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text === CTX_MODULE) {
      const named = st.importClause?.namedBindings;
      if (named && ts.isNamedImports(named) && named.elements.some((el) => el.name.text === "tenantRoute" && !el.propertyName)) imported = true;
    }
    if (ts.isFunctionDeclaration(st) && st.name && METHODS.has(st.name.text) && hasExport(st)) {
      methods++;
      out.push(`${st.name.text}: an exported function declaration, not tenantRoute(`);
    }
    if (ts.isVariableStatement(st) && hasExport(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !METHODS.has(d.name.text)) continue;
        methods++;
        if (!isTenantRouteCall(d.initializer)) out.push(`${d.name.text}: initializer is not a tenantRoute( call`);
      }
    }
    if (ts.isExportDeclaration(st)) {
      if (!st.exportClause) out.push("export * — HTTP exports cannot be checked");
      else if (ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) {
          if (!METHODS.has(el.name.text)) continue;
          methods++;
          out.push(`${el.name.text}: exported by name (export { … }), not as a tenantRoute( const`);
        }
      }
    }
  }
  if (methods === 0) out.push("no HTTP-method export found");
  if (!imported) out.push(`tenantRoute is not imported from ${CTX_MODULE}`);
  return out;
}

/** Any identifier named `name` anywhere in the file (an import, a call, a property). */
function mentions(sf: ts.SourceFile, name: string): boolean {
  let hit = false;
  const visit = (n: ts.Node) => {
    if (hit) return;
    if (ts.isIdentifier(n) && n.text === name) hit = true;
    else ts.forEachChild(n, visit);
  };
  visit(sf);
  return hit;
}

describe("static — every tenant route handler is bound (R1 revision 10)", () => {
  // Read + parse every API route once, in the hook (measured locally 2026-12-11: ≈ 300 ms, nearly all of it the
  // compiler's first-parse warm-up), so each `it` stays inside the 300 ms per-case budget.
  beforeAll(() => {
    for (const cls of ["tenant", "public", "desktop-only"] as const) for (const f of apiRoutes(cls)) parse(f);
  });

  it("every HTTP export of every tenant-class app/api route.ts is `export const M = tenantRoute(…)`", () => {
    const files = apiRoutes("tenant").filter((f) => !(f in DELEGATING_EXCEPTIONS));
    // Not vacuous: 76 tenant API routes at W1, one of them the delegating probe.
    expect(files.length).toBeGreaterThanOrEqual(75);
    const bad = files.flatMap((f) => bindingViolations(f).map((v) => `${f} — ${v}`));
    expect(bad, "a tenant route handler that runs with no tenant on the web edition").toEqual([]);
  });

  it("the probe exception still delegates: its GET calls a module-level const built by tenantRoute(", () => {
    for (const rel of Object.keys(DELEGATING_EXCEPTIONS)) {
      expect(apiRoutes("tenant"), rel).toContain(rel);
      const sf = parse(rel);
      const wrappedConsts = new Set<string>();
      for (const st of sf.statements) {
        if (!ts.isVariableStatement(st)) continue;
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && isTenantRouteCall(d.initializer)) wrappedConsts.add(d.name.text);
        }
      }
      expect(wrappedConsts.size, rel).toBeGreaterThan(0);
      const get = sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "GET" && hasExport(s));
      expect(get, `${rel} GET`).toBeDefined();
      let delegates = false;
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && wrappedConsts.has(n.expression.text)) delegates = true;
        ts.forEachChild(n, visit);
      };
      visit(get!);
      expect(delegates, `${rel}: GET never calls its tenantRoute const`).toBe(true);
    }
  });

  it("public and desktop-only API routes are NOT wrapped (no tenantRoute anywhere in the file)", () => {
    const files = [...apiRoutes("public"), ...apiRoutes("desktop-only")];
    expect(files).toContain("app/api/health/route.ts");
    const wrapped = files.filter((f) => mentions(parse(f), "tenantRoute"));
    expect(wrapped, "a public / desktop-only route would demand a tenant header it never gets").toEqual([]);
  });

  it("the checker is not vacuous: an unwrapped, a re-exported and an un-imported handler are each refused", () => {
    const rel = "app/api/trash/route.ts";
    const real = fs.readFileSync(path.join(ROOT, rel), "utf8");
    expect(bindingViolations(rel, real)).toEqual([]);
    const unwrapped = real.replace(/export const GET = tenantRoute\(async function GET\(/, "export async function GET(");
    expect(unwrapped).not.toBe(real);
    expect(bindingViolations(rel, unwrapped).join()).toMatch(/GET: an exported function declaration/);
    expect(bindingViolations(rel, `${real}\nconst h = async () => new Response();\nexport { h as PUT };`).join()).toMatch(/PUT: exported by name/);
    expect(bindingViolations(rel, real.replace(/import \{ tenantRoute \} from "@\/lib\/platform\/storage\/tenant-context";/, "")).join()).toMatch(/not imported/);
    expect(bindingViolations(rel, "export const GET = wrap(async () => new Response());").join()).toMatch(/not a tenantRoute\( call/);
  });

  it("SSE (revision 6): app/api/live/stream builds its ReadableStream INSIDE the tenantRoute( callback and never names currentHandle", () => {
    const rel = "app/api/live/stream/route.ts";
    const sf = parse(rel);
    expect(mentions(sf, "currentHandle"), "a stream must re-resolve on every DB access, never hold a handle").toBe(false);
    let inside = 0;
    let outside = 0;
    const visit = (n: ts.Node, inRoute: boolean) => {
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "ReadableStream") {
        if (inRoute) inside++;
        else outside++;
      }
      const nowIn = inRoute || (ts.isCallExpression(n) && isTenantRouteCall(n));
      ts.forEachChild(n, (c) => visit(c, nowIn));
    };
    visit(sf, false);
    expect({ inside, outside }).toEqual({ inside: 1, outside: 0 });
    // Revision 7: the teardown cancel() / abort run from OUTSIDE the scope is bound to the stream's tenant.
    expect(fs.readFileSync(path.join(ROOT, rel), "utf8")).toMatch(/shutdown = AsyncResource\.bind\(/);
  });
});

// ── behaviour: the web edition ─────────────────────────────────────────────────────────────────────────────

const hdr = vi.hoisted(() => ({ value: null as string | null, throwMsg: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => {
    if (hdr.throwMsg !== null) throw new Error(hdr.throwMsg);
    return new Headers(hdr.value === null ? {} : { "x-vyuha-tenant": hdr.value });
  },
}));

let t: TwoTenants;
type RouteMod = { GET: (req: Request) => Promise<Response> };
let tradesPage: RouteMod;
let dashExport: RouteMod;
let trash: { GET: () => Promise<Response> };

beforeAll(async () => {
  // Measured locally 2026-12-11: both hooks together 2.6–4.4 s (template migrate + two seeds + three route-module
  // loads + the static parse), the high figure under a parallel builder's load; the same setup as
  // tests/tenant-leak-port.test.ts, under the config's 30 s hookTimeout.
  t = await openTwoTenants("route-binding");
  await seedDistinctBooks(t);
  // AFTER openTwoTenants: tenantRoute reads the edition when the route module loads.
  tradesPage = (await import("@/app/api/trades/page/route")) as unknown as RouteMod;
  dashExport = (await import("@/app/api/dashboard/export/route")) as unknown as RouteMod;
  trash = (await import("@/app/api/trash/route")) as unknown as { GET: () => Promise<Response> };
});

afterAll(() => {
  hdr.value = null;
  t?.cleanup();
});

const sign = (book: TwoTenants["a"]) => t.ctx.signTenantHeader(book.id, process.env.VYUHA_TENANT_HEADER_KEY ?? "");
const req = (p: string) => new Request(`http://localhost${p}`);

describe("behaviour — web edition, real wrapped handlers (two books, both account id 1)", () => {
  it("no tenant header → 500 { error: TENANT_MISSING } from three real handlers, never a default book", async () => {
    hdr.value = null;
    for (const call of [() => tradesPage.GET(req("/api/trades/page")), () => dashExport.GET(req("/api/dashboard/export")), () => trash.GET()]) {
      const res = await call();
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "TENANT_MISSING" });
    }
  });

  it("a forged header (signed with another key) → 500 TENANT_MISSING", async () => {
    hdr.value = t.ctx.signTenantHeader(t.a.id, "not-the-key");
    const res = await tradesPage.GET(req("/api/trades/page"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "TENANT_MISSING" });
  });

  it("a signed header → that tenant's book only (A→A, B→B, never the other)", async () => {
    for (const [book, mine, theirs] of [
      [t.a, BOOK.a, BOOK.b],
      [t.b, BOOK.b, BOOK.a],
    ] as const) {
      hdr.value = sign(book);
      for (const res of [await tradesPage.GET(req("/api/trades/page")), await dashExport.GET(req("/api/dashboard/export"))]) {
        expect(res.status).toBe(200);
        const body = JSON.stringify(await res.json());
        expect(body).toContain(mine.symbol);
        expect(body).not.toContain(theirs.symbol);
      }
    }
    hdr.value = null;
  });

  // requestTenant's enclosing-scope rules (v5.0 W1, skeptic finding 3).
  it("a request whose header names A inside a scope of B → 500 TENANT_CONFLICT, never either book", async () => {
    hdr.value = sign(t.a);
    const res = await t.ctx.runWithTenant(t.b.id, () => tradesPage.GET(req("/api/trades/page")));
    hdr.value = null;
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "TENANT_CONFLICT" });
  });

  it("no request at all (Next's own 'outside a request scope' error) inside a scope of B → B's book", async () => {
    hdr.throwMsg = "`headers` was called outside a request scope. Read more: https://nextjs.org/docs/messages/next-dynamic-api-wrong-context";
    try {
      const res = await t.ctx.runWithTenant(t.b.id, () => tradesPage.GET(req("/api/trades/page")));
      expect(res.status).toBe(200);
      const body = JSON.stringify(await res.json());
      expect(body).toContain(BOOK.b.symbol);
      expect(body).not.toContain(BOOK.a.symbol);
      // …and with no scope it still fails closed.
      const bare = await tradesPage.GET(req("/api/trades/page"));
      expect(await bare.json()).toEqual({ error: "TENANT_MISSING" });
    } finally {
      hdr.throwMsg = null;
    }
  });

  it("web: saving a credentialed live feed answers 403 LIVE_FEED_WEB_OFF (PLATFORM D48, Q61) and stores nothing", async () => {
    const feed = (await import("@/app/api/live/feed/route")) as unknown as { POST: (req: Request) => Promise<Response> };
    hdr.value = sign(t.a);
    try {
      const res = await feed.POST(
        new Request("http://localhost/api/live/feed", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
          body: JSON.stringify({ action: "provider", provider: "openalgo" }),
        }),
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ ok: false, code: "LIVE_FEED_WEB_OFF" });
    } finally {
      hdr.value = null;
    }
  });

  it("any OTHER headers() throw is rethrown, even inside a scope — never turned into the scope's tenant", async () => {
    hdr.throwMsg = "Route /x with `dynamic = \"error\"` couldn't be rendered statically because it used `headers`.";
    try {
      await expect(t.ctx.runWithTenant(t.b.id, () => tradesPage.GET(req("/api/trades/page")))).rejects.toThrow(/dynamic = "error"/);
    } finally {
      hdr.throwMsg = null;
    }
  });
});
