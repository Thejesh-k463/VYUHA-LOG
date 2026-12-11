/**
 * v5.0 W2 (lane C-STATE) — process state that must be keyed by tenant (design R1 §4 rows 1, 2, 6, 7a-7d).
 *
 * Every in-flight map, job lock, "last run" record and cached session that used to be ONE slot per
 * process lives here instead, in a table per `name` keyed by `TenantId`. On desktop `currentTenant()`
 * is always DEFAULT_TENANT, so each table has exactly one row and behaviour is what it was.
 *
 * SCOPE IS KEPT AS IT WAS: a former `globalThis` slot becomes `tenantState(name, …)`, whose tables hang
 * off ONE `globalThis` slot (dev HMR re-evaluates modules; an in-flight map or a lock that a re-evaluated
 * module could not see would be no lock at all — the bhavcopy-backfill pattern); a former module `let`
 * becomes a module-scope `tenantStore(…)`, held in that module instance exactly as the `let` was.
 * `sharedState` is the deliberate exception: process-wide state with NO book data in it (public NSE
 * files), named so a reader sees the choice.
 *
 * Never capture `currentTenant()` lazily inside a callback that runs out of scope: take the tenant once
 * where the state is created (`tenantBinder()` for timers and socket listeners, review R1 revision 7).
 */
import { AsyncResource } from "node:async_hooks";
import { edition } from "@/lib/platform/edition";
import type { TenantId } from "./port";
import { currentTenant } from "./tenant-context";

/**
 * `stores` (v5.0 W3a, R2-REVIEW revision 3): every `tenantStore` table registers here, so the D101 purge
 * (`forgetTenantMemo`, called from lib/platform/forget.ts) can drop one tenant from the module-local tables
 * too. The table itself stays held by its module instance exactly as before; this is only a second reference.
 */
type Tables = { perTenant: Map<string, Map<TenantId, unknown>>; shared: Map<string, unknown>; stores?: Set<Map<TenantId, unknown>> };
const g = globalThis as unknown as { __vyuhaTenantMemo?: Tables };
function tables(): Tables {
  return (g.__vyuhaTenantMemo ??= { perTenant: new Map(), shared: new Map() });
}
function stores(): Set<Map<TenantId, unknown>> {
  return (tables().stores ??= new Set());
}

/**
 * v5.0 W3a (D101 purge): drop tenant `t` from every `tenantTable` / `tenantState` table and every registered
 * `tenantStore` table. Shared state holds no book data and is untouched. Returns how many entries went.
 */
export function forgetTenantMemo(t: TenantId): number {
  let n = 0;
  for (const m of tables().perTenant.values()) if (m.delete(t)) n++;
  for (const m of stores()) if (m.delete(t)) n++;
  return n;
}

/** The raw per-tenant table for `name` (for callers that must walk or bound it). */
export function tenantTable<V>(name: string): Map<TenantId, V> {
  const t = tables().perTenant;
  let m = t.get(name);
  if (!m) t.set(name, (m = new Map()));
  return m as Map<TenantId, V>;
}

/**
 * Replaces a module `let`: per-tenant values held in THIS module instance (not on `globalThis`), so a
 * second module instance (dev re-evaluation, another bundle layer) keeps its own — exactly as the `let`
 * it replaces did. Use `tenantState(name, …)` instead where the old slot was on `globalThis`.
 */
export interface TenantStore<V> {
  /** This tenant's value (the one in scope unless given), created on first use. */
  get(tenant?: TenantId): V;
  /** Every tenant's value (for a reset or a bound; needs no tenant in scope). */
  readonly table: Map<TenantId, V>;
}
export function tenantStore<V>(init: () => V): TenantStore<V> {
  const table = new Map<TenantId, V>();
  stores().add(table as Map<TenantId, unknown>);
  return {
    table,
    get(tenant: TenantId = currentTenant()) {
      if (table.has(tenant)) return table.get(tenant) as V;
      const v = init();
      table.set(tenant, v);
      return v;
    },
  };
}

/** This tenant's value for `name`, created by `init` on first use. `tenant` defaults to the one in scope. */
export function tenantState<V>(name: string, init: () => V, tenant: TenantId = currentTenant()): V {
  const m = tenantTable<V>(name);
  if (m.has(tenant)) return m.get(tenant) as V;
  const v = init();
  m.set(tenant, v);
  return v;
}

/** Process-wide state with NO book data in it (public market files). One value per process. */
export function sharedState<V>(name: string, init: () => V): V {
  const s = tables().shared;
  if (s.has(name)) return s.get(name) as V;
  const v = init();
  s.set(name, v);
  return v;
}

/** Tests only: forget one shared value (e.g. the kept NSE files) so a case can count a fresh download. */
export function __forgetSharedStateForTests(name: string): void {
  tables().shared.delete(name);
}

/**
 * Single-flight per (tenant, key): a concurrent caller IN THE SAME TENANT awaits the run in flight;
 * another tenant's caller starts its own. The entry is dropped when the run settles.
 */
export function tenantInflight<V>(
  where: string | TenantStore<Map<string, Promise<V>>>,
  key: string,
  run: () => Promise<V>,
): Promise<V> {
  const m = typeof where === "string" ? tenantState(where, () => new Map<string, Promise<V>>()) : where.get();
  const running = m.get(key);
  if (running) return running;
  const p: Promise<V> = run().finally(() => {
    if (m.get(key) === p) m.delete(key);
  });
  m.set(key, p);
  return p;
}

/**
 * Memo keyed by a connection object (row 1: a prepared statement belongs to ONE connection). A WeakMap,
 * so an evicted web handle takes its statements with it.
 */
export function perConnection<C extends object, V>(make: (conn: C) => V): (conn: C) => V {
  const memo = new WeakMap<C, V>();
  return (conn) => {
    if (memo.has(conn)) return memo.get(conn) as V;
    const v = make(conn);
    memo.set(conn, v);
    return v;
  };
}

/**
 * For a long-lived object (a quote provider, a stream manager) created inside a tenant scope: returns
 * `bind(fn)`, which runs `fn` in the async context the object was CREATED in — so a timer tick or a
 * socket event reads the creator's tenant, whatever context scheduled it. Desktop: identity (one book;
 * nothing to bind, and no timing change).
 */
export function tenantBinder(): <F extends (...a: never[]) => unknown>(fn: F) => F {
  if (edition() === "desktop") return (fn) => fn;
  currentTenant(); // fail closed now (TENANT_MISSING), never later inside a timer
  const scope = new AsyncResource("VyuhaTenantBound");
  return (fn) => scope.bind(fn) as typeof fn;
}
