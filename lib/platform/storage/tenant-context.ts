/**
 * v5.0 W1 (B-PORT) — how a request, an action, a job or a test learns its tenant (design R1 §2.3,
 * review R1 revisions 1, 6, 7).
 *
 * FINAL EXPORT LIST (B-LEAK / B-ENTRY align on these names):
 *   own:          runWithTenant, currentTenant, currentHandle, requestTenant, bindRequestTenant,
 *                 withRequestTenant, tenantRoute, tenantErrorResponse, resolverProxy,
 *                 signTenantHeader, verifyTenantHeader, TENANT_HEADER,
 *                 __setCellReaderForTests (test-only)
 *   from ./port:  DEFAULT_TENANT, asTenantId, isTenantId, TenantIdError, TenantMissingError,
 *                 TenantConflictError, TenantNotProvisionedError, TenantMigrationFailedError,
 *                 types TenantId, TenantHandle, BlobDirs, StoragePort, OpenHook, MachineFiles
 *   from ./file-sqlite: storagePort, FilePerTenantStorage, SingleFileStorage,
 *                 __resetStoragePortForTests (test-only: closes and forgets the process port)
 *   from ../edition: edition, isWebEdition, isDesktopEdition, __resetEditionForTests (test-only)
 *   `lib/db` adds: db, sqlite (real instances on desktop, resolver Proxies on web), tenantDirs(),
 *                 and the desktop-only consts attachmentsDir / trashDir / vaultKeyFile / revocationFile.
 *
 * Web provisioning: `storagePort().provision(id, { template })` — `template` defaults to
 * VYUHA_SEED_TEMPLATE. The web port is cached on globalThis; a test that switches env must call
 * `__resetStoragePortForTests()` and `__resetEditionForTests()` (or `vi.resetModules()`).
 *
 * Rules:
 * - Desktop: every helper is a no-op answering DEFAULT_TENANT; `tenantRoute(h) === h`; nothing reads
 *   request headers (so no route is pushed into dynamic rendering).
 * - Web: there is NO default tenant anywhere. `currentTenant()` throws TENANT_MISSING outside a scope.
 * - Scopes: our own AsyncLocalStorage (`runWithTenant`, used by `tenantRoute` / `withRequestTenant`),
 *   plus a React `cache()` cell for server components (`await bindRequestTenant()`). `cache()` is a
 *   pass-through outside a render, so the cell can never be shared outside one.
 * - Timers / promise reactions inherit the ALS context they were created in. A long-lived stream
 *   (app/api/live/stream) is safe only because its start() runs inside the scope and every DB access
 *   re-resolves: never capture `currentHandle()` in a stream. A provider / socket callback that touches
 *   the DB captures the tenant at subscribe time (`AsyncResource.bind`).
 * - A builder created in scope A and run after A ends still hits A (right tenant, outside any lease):
 *   risk P2/R4, accepted and documented.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cache } from "react";
import { edition } from "@/lib/platform/edition";
import { storagePort } from "./file-sqlite";
import { primeTenant } from "@/lib/platform/primers";
import {
  DEFAULT_TENANT,
  TenantConflictError,
  TenantMissingError,
  asTenantId,
  isTenantId,
  type TenantHandle,
  type TenantId,
} from "./port";

export {
  DEFAULT_TENANT,
  asTenantId,
  isTenantId,
  TenantIdError,
  TenantMissingError,
  TenantConflictError,
  TenantNotProvisionedError,
  TenantMigrationFailedError,
} from "./port";
export type { TenantId, TenantHandle, BlobDirs, StoragePort, OpenHook, MachineFiles } from "./port";
export { storagePort, FilePerTenantStorage, SingleFileStorage, __resetStoragePortForTests } from "./file-sqlite";
export { edition, isWebEdition, isDesktopEdition, __resetEditionForTests } from "@/lib/platform/edition";

/** The request header the proxy sets on web (D-AUTH, W3b): `<tenantId>.<base64url hmac>`. */
export const TENANT_HEADER = "x-vyuha-tenant";

type Store = { tenant: TenantId };

// ONE AsyncLocalStorage per process (dev HMR re-evaluates this module; the scope must survive it).
const g = globalThis as unknown as { __vyuhaTenantAls?: AsyncLocalStorage<Store> };
const als: AsyncLocalStorage<Store> = (g.__vyuhaTenantAls ??= new AsyncLocalStorage<Store>());

// Request-scoped inside an RSC render; a fresh object per call everywhere else.
const rscCell = cache((): { tenant: TenantId | undefined } => ({ tenant: undefined }));
let cellReader: () => { tenant: TenantId | undefined } = rscCell;

/** Tests only: vitest has no React dispatcher, so the real cell can never be filled there. */
export function __setCellReaderForTests(reader: (() => { tenant: TenantId | undefined }) | null): void {
  cellReader = reader ?? rscCell;
}

/** SYNC — what the db/sqlite resolvers call on every property access. */
export function currentTenant(): TenantId {
  if (edition() === "desktop") return DEFAULT_TENANT;
  const fromAls = als.getStore()?.tenant;
  const fromCell = cellReader().tenant;
  if (fromAls && fromCell && fromAls !== fromCell) {
    throw new TenantConflictError("Two tenants in scope (request cell and runWithTenant disagree).");
  }
  const t = fromAls ?? fromCell;
  if (!t) throw new TenantMissingError("No tenant in scope — web never falls back to a default tenant.");
  return t;
}

/** The resolved handle of the tenant in scope. Never hold it across an await outside a lease. */
export function currentHandle(): TenantHandle {
  return storagePort().resolve(currentTenant());
}

function settle<T>(fn: () => T | Promise<T>): Promise<T> {
  return new Promise<T>((resolve) => resolve(fn()));
}

/** Jobs, the server tick, worker parents, tests. Web: holds a lease on the tenant's handle for fn's whole run. */
export function runWithTenant<T>(tenant: TenantId, fn: () => T | Promise<T>): Promise<T> {
  let t: TenantId;
  try {
    t = asTenantId(tenant);
  } catch (e) {
    return Promise.reject(e);
  }
  if (edition() === "desktop") {
    if (t !== DEFAULT_TENANT) return Promise.reject(new Error("The desktop edition has exactly one book (tenant \"default\")."));
    return settle(fn);
  }
  return primeTenant(t).then(() => als.run({ tenant: t }, () => storagePort().lease(t, () => settle(fn)))); // W3a D-KMS: prime, never throws
}

const MINUTE = 60_000;

function mac(tenant: string, bucket: number, key: string): Buffer {
  return createHmac("sha256", key).update(`${tenant}|${bucket}`).digest();
}

/** The value the proxy writes into TENANT_HEADER (minute bucket; D-AUTH may move to a request id). */
export function signTenantHeader(tenant: TenantId, key: string, now: number = Date.now()): string {
  return `${asTenantId(tenant)}.${mac(tenant, Math.floor(now / MINUTE), key).toString("base64url")}`;
}

/** Constant-time check of a header value, accepting the minute bucket ±1. Null on anything invalid. */
export function verifyTenantHeader(raw: string | null | undefined, key: string, now: number = Date.now()): TenantId | null {
  if (!raw || !key) return null;
  const dot = raw.indexOf(".");
  if (dot <= 0) return null;
  const id = raw.slice(0, dot);
  if (!isTenantId(id) || id === DEFAULT_TENANT) return null;
  let given: Buffer;
  try {
    given = Buffer.from(raw.slice(dot + 1), "base64url");
  } catch {
    return null;
  }
  const bucket = Math.floor(now / MINUTE);
  let ok = false;
  for (const b of [bucket, bucket - 1, bucket + 1]) {
    const want = mac(id, b, key);
    if (given.length === want.length && timingSafeEqual(given, want)) ok = true;
  }
  return ok ? id : null;
}

/** Async: the request's tenant from the proxy header. Desktop: DEFAULT_TENANT without calling headers(). */
export async function requestTenant(): Promise<TenantId> {
  if (edition() === "desktop") return DEFAULT_TENANT;
  // Loaded only on web, so scripts and vitest that import lib/db never load Next's request internals.
  const { headers } = await import("next/headers");
  const scoped = als.getStore()?.tenant;
  let h: Awaited<ReturnType<typeof headers>>;
  try {
    h = await headers();
  } catch (e) {
    // ONLY "no request at all" (a job, the snapshot worker, a test) — Next 16.2.9's message from
    // work-unit-async-storage.external.js:75. Every other headers() throw (after(), unstable_cache, dynamic="error",
    // the static-generation interrupt) is rethrown untouched. An enclosing runWithTenant scope then names the
    // tenant (v5.0 W1, found when B-ENTRY wrapped the server actions). Neither → fail closed, never a default tenant.
    if (!/was called outside a request scope/.test(String((e as Error | null)?.message ?? ""))) throw e;
    if (scoped) return scoped;
    throw new TenantMissingError("No request and no tenant scope — web never falls back to a default tenant.");
  }
  const t = verifyTenantHeader(h.get(TENANT_HEADER), process.env.VYUHA_TENANT_HEADER_KEY ?? "");
  // Never log the header value.
  if (!t) throw new TenantMissingError("No valid tenant header on this request.");
  if (scoped && scoped !== t) throw new TenantConflictError("The request header and the enclosing tenant scope disagree.");
  return t;
}

/** Server components: the FIRST statement of every tenant page / layout default export. */
export async function bindRequestTenant(): Promise<void> {
  if (edition() === "desktop") return;
  const t = await requestTenant();
  await primeTenant(t); // W3a D-KMS (R2 §3.2): the KEK primer; never throws
  const cell = rscCell();
  if (cell.tenant && cell.tenant !== t) throw new TenantConflictError("The request cell already holds another tenant.");
  cell.tenant = t;
}

/** Inside every exported "use server" function:  return withRequestTenant(async () => { … }). */
export function withRequestTenant<T>(fn: () => T | Promise<T>): Promise<T> {
  if (edition() === "desktop") return settle(fn);
  return requestTenant().then((t) => runWithTenant(t, fn));
}

/** Maps a tenancy error to its HTTP answer (503 for a failed migration, 500 otherwise); null for any other error. */
export function tenantErrorResponse(e: unknown): Response | null {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "TENANT_MIGRATION_FAILED") return Response.json({ error: code }, { status: 503 });
  if (code === "TENANT_MISSING" || code === "TENANT_CONFLICT" || code === "TENANT_NOT_PROVISIONED" || code === "TENANT_ID_INVALID") {
    return Response.json({ error: code }, { status: 500 });
  }
  return null;
}

/** Route handlers:  export const GET = tenantRoute(async (req) => { … }). Desktop: returns `h` itself. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a route handler's argument list is Next's to define
export function tenantRoute<H extends (...a: any[]) => Promise<Response>>(h: H): H {
  if (edition() === "desktop") return h;
  const wrapped = async (...a: Parameters<H>): Promise<Response> => {
    try {
      const t = await requestTenant();
      return await runWithTenant(t, () => h(...a));
    } catch (e) {
      const r = tenantErrorResponse(e);
      if (r) return r;
      throw e;
    }
  };
  return wrapped as unknown as H;
}

/**
 * The web edition's `db` / `sqlite`: a Proxy that re-resolves the instance on EVERY property access
 * (review revision 1). Target `{}`; NO ownKeys / getOwnPropertyDescriptor traps (a forwarded non-configurable
 * own property breaks the Proxy invariant, so Object.keys / util.inspect / spread would throw);
 * functions come back bound to the REAL instance, memoised by function value per instance.
 */
export function resolverProxy<T extends object>(get: () => T, opts: { refuse?: readonly string[] } = {}): T {
  const bound = new WeakMap<object, WeakMap<object, unknown>>();
  const refuse = new Set<PropertyKey>(opts.refuse ?? []);
  const deny = (what: string) => () => {
    throw new Error(`${what} on the tenant database proxy is refused — go through the storage port.`);
  };
  return new Proxy({} as T, {
    get(_t, prop) {
      const inst = get();
      if (refuse.has(prop)) return deny(`${String(prop)}()`);
      const v: unknown = Reflect.get(inst, prop, inst);
      if (typeof v !== "function") return v;
      let perInst = bound.get(inst);
      if (!perInst) bound.set(inst, (perInst = new WeakMap()));
      let b = perInst.get(v);
      if (!b) perInst.set(v, (b = (v as (...a: unknown[]) => unknown).bind(inst)));
      return b;
    },
    has(_t, prop) {
      return Reflect.has(get(), prop);
    },    getPrototypeOf() {
      return Object.getPrototypeOf(get());
    },
    set: deny("Assignment"),
    defineProperty: deny("defineProperty"),
    deleteProperty: deny("delete"),
  });
}
