/**
 * v5.0 W3a (D-CONTROL) — the web entitlement source (R2 §2.3, R2-REVIEW revisions 1 and 2).
 *
 * Sign-in ruling: "A store refund turns web Pro off." The store is asked server-to-server every 15 minutes
 * by the tick (`refreshDueEntitlements`), never per request; a read (`storeSource.current()`) is SYNC and
 * costs two control-plane reads at most (the inputs, and the trial stamp when it was NULL) plus, ONLY while
 * the stamp is NULL, ONE journal statement — revision 1's trial backstop: a populated book (a restore, a
 * Trash restore, a seed) is stamped once, so it can never sit on a pending trial forever. No `settings`
 * read, no clock mark, no machine id, no plaintext sweep (the sweep reads broker rows — W3a-0 skeptic F4).
 *
 * Egress: ONE host, STORE_ORIGIN below (tests/egress-guard.test.ts lists this file as a dynamic site).
 */
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { LICENSE_ENFORCEMENT } from "@/lib/license";
import { edition } from "@/lib/platform/edition";
import { asTenantId, type TenantId } from "@/lib/platform/storage/port";
import { currentTenant } from "@/lib/platform/storage/tenant-context";
import { controlDb, iso } from "@/lib/platform/control/db";
import { readEntitlementInputs, startWebTrialIfUnset } from "@/lib/platform/control/tenants";
import { evaluateWebEntitlement, parseStoreDoc } from "./evaluate";
import type { EntitlementAnswer, EntitlementSource, StoreEntitlementDoc } from "./port";

export const STORE_ORIGIN = "https://vyuhalens.com";
/** Owner-ruled session decision (DECISIONS :11113): 15-minute refresh. */
export const REFRESH_EVERY_MS = 15 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;

/** Revision 1's backstop question — existence only, no row, no figure, and NOT the settings table. */
const BOOK_HAS_ROWS = sql`select (exists(select 1 from trades) or exists(select 1 from ipos)) as hasBook`;

export const storeSource: EntitlementSource = {
  kind: "store",
  current(): EntitlementAnswer {
    const t = currentTenant();
    const now = new Date();
    const inputs = readEntitlementInputs(t);
    if (!inputs) {
      // Not in the directory (W3b's callback creates the row before any page renders): no Pro, journal open.
      return { state: "unlicensed", pro: false, payload: null, trialDaysLeft: 0, enforcement: LICENSE_ENFORCEMENT };
    }
    let stamp = inputs.proTrialStartedAt;
    if (stamp == null) {
      const r = db.get<{ hasBook: number }>(BOOK_HAS_ROWS);
      if (Number(r?.hasBook) === 1) stamp = startWebTrialIfUnset(t, now);
    }
    const ent = evaluateWebEntitlement({
      doc: parseStoreDoc(inputs.docJson),
      fetchedAt: inputs.fetchedAt,
      betaProUntil: inputs.betaProUntil,
      proTrialStartedAt: stamp,
      now,
    });
    return { ...ent, enforcement: LICENSE_ENFORCEMENT };
  },
};

function validDoc(body: unknown, sub: string): StoreEntitlementDoc | string {
  const d = body as Partial<StoreEntitlementDoc> | null;
  if (!d || typeof d !== "object" || d.v !== 1) return "not a v1 document";
  if (d.sub !== sub) return "the document names another account";
  if (!Array.isArray(d.products)) return "no products array";
  for (const p of d.products) {
    if (!p || typeof p.product !== "string" || !["active", "revoked", "expired"].includes(p.state as string)) return "a product is malformed";
    if (p.expiresAt != null && typeof p.expiresAt !== "string") return "a product expiry is malformed";
  }
  return d as StoreEntitlementDoc;
}

/**
 * Server-to-server refresh of ONE tenant. Success → the document verbatim + fetched_at; failure → only
 * attempted_at / last_error (the last good document and its grace clock are kept). Never throws for a
 * store failure; never stores the token or a response body in last_error. Purged tenants are not asked.
 */
export async function refreshEntitlement(tenant: TenantId, deps: { fetch?: typeof fetch; now?: Date } = {}): Promise<"ok" | "error"> {
  if (edition() !== "web") throw Object.assign(new Error("Entitlement refresh is web only."), { code: "CONTROL_WEB_ONLY" });
  const now = deps.now ?? new Date();
  const conn = controlDb();
  const who = conn.prepare("SELECT sub, status FROM tenants WHERE tenant_id = ?").get(tenant) as { sub: string; status: string } | undefined;
  if (!who || who.status === "purged") return "error";
  const due = iso(new Date(now.getTime() + REFRESH_EVERY_MS));
  const fail = (why: string): "error" => {
    conn
      .prepare(
        `INSERT INTO entitlements (tenant_id, attempted_at, last_error, next_due_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(tenant_id) DO UPDATE SET attempted_at = excluded.attempted_at, last_error = excluded.last_error,
             next_due_at = excluded.next_due_at`,
      )
      .run(tenant, iso(now), why.slice(0, 200), due);
    return "error";
  };
  const token = process.env.VYUHA_STORE_SERVICE_TOKEN;
  if (!token) return fail("VYUHA_STORE_SERVICE_TOKEN is not set");
  const url = `${STORE_ORIGIN}/api/entitlements/${encodeURIComponent(who.sub)}`;
  let body: unknown;
  try {
    const res = await (deps.fetch ?? fetch)(url, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status !== 200) return fail(`store answered HTTP ${res.status}`);
    body = await res.json();
  } catch (e) {
    return fail(`store unreachable (${(e as Error | null)?.name ?? "error"})`);
  }
  const doc = validDoc(body, who.sub);
  if (typeof doc === "string") return fail(`store document refused: ${doc}`);
  conn
    .prepare(
      `INSERT INTO entitlements (tenant_id, doc_json, fetched_at, attempted_at, last_error, next_due_at) VALUES (?, ?, ?, ?, NULL, ?)
         ON CONFLICT(tenant_id) DO UPDATE SET doc_json = excluded.doc_json, fetched_at = excluded.fetched_at,
           attempted_at = excluded.attempted_at, last_error = NULL, next_due_at = excluded.next_due_at`,
    )
    .run(tenant, JSON.stringify(doc), iso(now), iso(now), due);
  return "ok";
}

/**
 * Every NON-purged tenant whose next_due_at ≤ now (or that has no row yet), one at a time. Returns how many were
 * attempted. `shouldStop` (the tick's stop() or its step deadline) is checked before EACH tenant: the rest stay
 * due and are taken by the next tick (an attempt — ok or failed — moves next_due_at, so the order rotates).
 */
export async function refreshDueEntitlements(now: Date, deps: { fetch?: typeof fetch; shouldStop?: () => boolean } = {}): Promise<number> {
  const rows = controlDb()
    .prepare(
      `SELECT t.tenant_id AS id FROM tenants t LEFT JOIN entitlements e ON e.tenant_id = t.tenant_id
        WHERE t.status <> 'purged' AND (e.next_due_at IS NULL OR e.next_due_at <= ?) ORDER BY t.tenant_id`,
    )
    .all(iso(now)) as { id: string }[];
  let attempted = 0;
  for (const r of rows) {
    if (deps.shouldStop?.()) break;
    await refreshEntitlement(asTenantId(r.id), { fetch: deps.fetch, now });
    attempted++;
  }
  return attempted;
}
