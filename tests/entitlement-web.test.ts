import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTwoTenants, seedDistinctBooks, type TwoTenants } from "./helpers/two-tenants";
// PURE (invariant 2) — safe to import statically beside the web helper.
import { evaluateWebEntitlement, ENTITLEMENT_GRACE_DAYS, REFUND_REASON, STALE_REASON } from "@/lib/platform/entitlement/evaluate";
import type { StoreEntitlementDoc } from "@/lib/platform/entitlement/port";
import { TRIAL_DAYS } from "@/lib/license";

/**
 * v5.0 W3a (lane D-CONTROL) — the WEB entitlement (R2 §2.3 as revised by R2-REVIEW revisions 1 and 2).
 *
 *   Pure: evaluateWebEntitlement rules 1-5, each a case; rule-5 precedence BOTH ways (a stale doc disbelieves
 *   the store products only — the app-held beta grant still applies; a revoked doc seen last keeps rule 2);
 *   the store document's `trial` field is IGNORED (owner E6: the trial starts at the first import, edition-neutral).
 *   Web (two tenant books + a control-plane file): revision 1's backstop — a populated book on a NULL stamp is
 *   stamped ONCE with ONE journal statement and NO settings read; a SET stamp costs no journal statement; a refund
 *   doc turns Pro off within one refresh; an 8-day-old fetch reads unlicensed; invariant 7 under revoked / stale /
 *   unlicensed (a closed manual trade saves, an open one is refused, trades and the export still read); a key paste
 *   is 404; getLicenseStatus never calls getMachineId; desktop refuses the refresh before any fetch.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
// The web branch must never ask for a machine id (R2 §2.3). Counted (and asserted 0) rather than thrown, so a
// reverted web branch fails on the journal / settings assertions themselves.
const machineIdCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/lib/machine-id.server", () => ({
  getMachineId: () => {
    machineIdCalls.n++;
    return "web-should-never-ask";
  },
}));

const DAY = 86_400_000;
const NOW = new Date("2027-01-15T06:00:00Z"); // 11:30 IST, 15 Jan 2027

function doc(products: StoreEntitlementDoc["products"], extra: Partial<StoreEntitlementDoc> = {}): StoreEntitlementDoc {
  return { v: 1, sub: "sub-a", asOf: NOW.toISOString(), products, ...extra };
}
const web = (state: "active" | "revoked" | "expired", expiresAt: string | null = null) => ({
  product: "vyuha-web" as const,
  tier: "pro",
  state,
  expiresAt,
  orderId: "o1",
});
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
/** The web section reads the REAL clock (storeSource.current uses new Date()): its stamps are real-clock relative. */
const rago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const base = { doc: null, fetchedAt: null, betaProUntil: null, proTrialStartedAt: ago(30), now: NOW };

describe("evaluateWebEntitlement — pure rules (R2 §2.3, R2-REVIEW revision 2)", () => {
  it("rule 1: an active vyuha-web / complete product on a fresh doc → licensed; a renewal countdown inside 30 days", () => {
    expect(evaluateWebEntitlement({ ...base, doc: doc([web("active")]), fetchedAt: ago(1) })).toEqual({
      state: "licensed",
      pro: true,
      payload: null,
      trialDaysLeft: 0,
    });
    const soon = evaluateWebEntitlement({ ...base, doc: doc([web("active", "2027-01-24")]), fetchedAt: ago(0) });
    expect(soon.state).toBe("licensed");
    expect(soon.expiryWarning).toEqual({ daysLeft: 10, expires: "2027-01-24" });
    const complete = doc([{ ...web("active"), product: "complete" }]);
    expect(evaluateWebEntitlement({ ...base, doc: complete, fetchedAt: ago(0) }).state).toBe("licensed");
    // A desktop-only product is not a web licence.
    const desk = doc([{ ...web("active"), product: "vyuha-desktop" }]);
    expect(evaluateWebEntitlement({ ...base, doc: desk, fetchedAt: ago(0) }).pro).toBe(false);
    // An expired product (IST day before today) is not active.
    expect(evaluateWebEntitlement({ ...base, doc: doc([web("active", "2027-01-14")]), fetchedAt: ago(0) }).pro).toBe(false);
  });

  it("rule 2: a refund (revoked) → expired-key, pro false — never the beta grant, never the trial", () => {
    const r = evaluateWebEntitlement({
      doc: doc([web("revoked")]),
      fetchedAt: ago(0),
      betaProUntil: "2027-03-31",
      proTrialStartedAt: null,
      now: NOW,
    });
    expect(r).toEqual({ state: "expired-key", pro: false, payload: null, trialDaysLeft: 0, reason: REFUND_REASON });
  });

  it("rule 3: the invite's beta grant → trial-shaped Pro, days through the end date (final day counts)", () => {
    expect(evaluateWebEntitlement({ ...base, betaProUntil: "2027-01-15" })).toMatchObject({ state: "trial", pro: true, trialDaysLeft: 1 });
    expect(evaluateWebEntitlement({ ...base, betaProUntil: "2027-01-24" })).toMatchObject({ state: "trial", pro: true, trialDaysLeft: 10 });
    expect(evaluateWebEntitlement({ ...base, betaProUntil: "2027-01-14" }).pro).toBe(false);
  });

  it("rule 4: the CONTROL stamp only — NULL = pending (full Pro); in window = trial; over = unlicensed; doc.trial IGNORED", () => {
    expect(evaluateWebEntitlement({ ...base, proTrialStartedAt: null })).toEqual({
      state: "trial",
      pro: true,
      payload: null,
      trialDaysLeft: TRIAL_DAYS,
      trialPending: true,
    });
    expect(evaluateWebEntitlement({ ...base, proTrialStartedAt: ago(2) })).toMatchObject({ state: "trial", pro: true, trialDaysLeft: TRIAL_DAYS - 2 });
    expect(evaluateWebEntitlement({ ...base, proTrialStartedAt: ago(TRIAL_DAYS + 1) })).toMatchObject({ state: "unlicensed", pro: false });
    // A store document claiming a fresh trial does not reopen an expired one (revision 2)…
    const claimsTrial = doc([], { trial: { startedAt: ago(1), endsAt: new Date(NOW.getTime() + 6 * DAY).toISOString() } });
    expect(evaluateWebEntitlement({ ...base, doc: claimsTrial, fetchedAt: ago(0), proTrialStartedAt: ago(30) }).pro).toBe(false);
    // …nor ends a running one.
    const claimsOver = doc([], { trial: { startedAt: ago(30), endsAt: ago(23) } });
    expect(evaluateWebEntitlement({ ...base, doc: claimsOver, fetchedAt: ago(0), proTrialStartedAt: ago(1) })).toMatchObject({ state: "trial", pro: true });
  });

  it(`rule 5: no successful fetch for > ${ENTITLEMENT_GRACE_DAYS} days → the products are disbelieved (unlicensed + reason); 7 days still believed`, () => {
    const active = doc([web("active")]);
    expect(evaluateWebEntitlement({ ...base, doc: active, fetchedAt: ago(7) }).state).toBe("licensed");
    expect(evaluateWebEntitlement({ ...base, doc: active, fetchedAt: ago(8) })).toEqual({
      state: "unlicensed",
      pro: false,
      payload: null,
      trialDaysLeft: 0,
      reason: STALE_REASON,
    });
    // Never fetched, no beta, no trial → unlicensed, no stale reason.
    expect(evaluateWebEntitlement({ ...base })).toEqual({ state: "unlicensed", pro: false, payload: null, trialDaysLeft: 0 });
  });

  it("rule-5 precedence, one way: a STALE doc does not cancel the app-held beta grant", () => {
    const r = evaluateWebEntitlement({ ...base, doc: doc([web("active")]), fetchedAt: ago(20), betaProUntil: "2027-02-01" });
    expect(r).toMatchObject({ state: "trial", pro: true });
  });

  it("rule-5 precedence, the other way: a REVOKED doc seen last keeps rule 2 after 7 stale days (no beta back)", () => {
    const r = evaluateWebEntitlement({ ...base, doc: doc([web("revoked")]), fetchedAt: ago(20), betaProUntil: "2027-02-01", proTrialStartedAt: null });
    expect(r).toMatchObject({ state: "expired-key", pro: false, reason: REFUND_REASON });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The web edition, two books, one control-plane file.

let t: TwoTenants;
let controlFile: string;
let lic: typeof import("@/lib/queries/license");
let store: typeof import("@/lib/platform/entitlement/store");
let control: typeof import("@/lib/platform/control/db");
let actions: typeof import("@/app/trades/actions");
const savedControl = { db: process.env.VYUHA_CONTROL_DB, dir: process.env.VYUHA_CONTROL_MIGRATIONS_DIR, tok: process.env.VYUHA_STORE_SERVICE_TOKEN };

// Measured 2.9 s locally (2026-12-11; openTwoTenants alone 2.7 s — the shared two-book helper). The raised timeout
// is for the Windows CI runner (> 15× slower on SQLite-file work, AGENTS "Testing"). The trades-actions import
// (1.1 s) lives in its own describe's hook below.
beforeAll(async () => {
  t = await openTwoTenants("ent-web");
  controlFile = path.join(t.root, "control", "control.sqlite");
  fs.mkdirSync(path.dirname(controlFile), { recursive: true });
  process.env.VYUHA_CONTROL_DB = controlFile;
  process.env.VYUHA_CONTROL_MIGRATIONS_DIR = path.resolve("drizzle-control");
  process.env.VYUHA_STORE_SERVICE_TOKEN = "svc-token-test";
  await seedDistinctBooks(t);
  control = await import("@/lib/platform/control/db");
  lic = await import("@/lib/queries/license");
  store = await import("@/lib/platform/entitlement/store");
  const c = control.controlDb();
  const at = new Date().toISOString();
  for (const [id, sub] of [
    [t.a.id, "sub-a"],
    [t.b.id, "sub-b"],
  ] as const) {
    c.prepare("INSERT INTO tenants (tenant_id, iss, sub, status, created_at, last_seen_at) VALUES (?, 'https://vyuhalens.com', ?, 'active', ?, ?)").run(id, sub, at, at);
    c.prepare("INSERT INTO entitlements (tenant_id, next_due_at) VALUES (?, ?)").run(id, at);
  }
}, 60_000);

afterAll(() => {
  control?.closeControlDb();
  for (const [k, v] of [
    ["VYUHA_CONTROL_DB", savedControl.db],
    ["VYUHA_CONTROL_MIGRATIONS_DIR", savedControl.dir],
    ["VYUHA_STORE_SERVICE_TOKEN", savedControl.tok],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  t?.cleanup();
});

const stampOf = (id: string) =>
  (control.controlDb().prepare("SELECT pro_trial_started_at AS s FROM tenants WHERE tenant_id = ?").get(id) as { s: string | null }).s;
const setStamp = (id: string, v: string | null) =>
  control.controlDb().prepare("UPDATE tenants SET pro_trial_started_at = ? WHERE tenant_id = ?").run(v, id);

/** Every SQL text prepared on THIS tenant's journal connection while `fn` runs. */
async function journalStatements(book: TwoTenants["a"], fn: () => unknown): Promise<string[]> {
  const conn = t.port.resolve(book.id).sqlite;
  const proto = Object.getPrototypeOf(conn) as { prepare: (s: string, ...r: unknown[]) => unknown };
  const orig = proto.prepare;
  const seen: string[] = [];
  proto.prepare = function patched(this: unknown, s: string, ...r: unknown[]) {
    if (this === conn) seen.push(s);
    return orig.call(this, s, ...r);
  };
  try {
    await book.run(fn);
  } finally {
    proto.prepare = orig;
  }
  return seen;
}

const fakeStore = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("web getEntitlement — revision 1's trial backstop on the control stamp", () => {
  it("a populated book on a NULL stamp is stamped ONCE: one journal statement, no settings read; then zero journal statements", async () => {
    setStamp(t.a.id, null);
    const first = await journalStatements(t.a, () => lic.getEntitlement());
    expect(first.join("\n"), "the web read must not touch the journal's settings row").not.toMatch(/settings/);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatch(/exists\(select 1 from trades\)/);
    const stamped = stampOf(t.a.id);
    expect(stamped).not.toBeNull();
    const again = await journalStatements(t.a, () => lic.getEntitlement());
    expect(again).toEqual([]); // the stamp is SET: the backstop question is never asked again
    expect(stampOf(t.a.id)).toBe(stamped);
  });

  it("a SET stamp is unchanged by a restore of the journal (the stamp lives in the control plane)", async () => {
    const stamp3 = rago(3);
    setStamp(t.a.id, stamp3);
    // A "restore": the journal's own settings.trial_started_at is wiped and its rows rewritten.
    await t.a.run(async () => {
      const { db, schema } = await import("@/lib/db");
      db.update(schema.settings).set({ trialStartedAt: null }).run();
    });
    const ent = await t.a.run(() => lic.getEntitlement());
    expect(stampOf(t.a.id)).toBe(stamp3);
    expect(ent).toMatchObject({ state: "trial", pro: true });
  });

  it("an EMPTY book on a NULL stamp stays pending (not stamped by a read)", async () => {
    setStamp(t.b.id, null);
    await t.b.run(async () => {
      const { db, schema } = await import("@/lib/db");
      db.delete(schema.trades).run();
    });
    const ent = await t.b.run(() => lic.getEntitlement());
    expect(ent).toMatchObject({ state: "trial", pro: true, trialPending: true });
    expect(stampOf(t.b.id)).toBeNull();
  });

  it("startTrialIfUnset (the after-commit seam) writes the CONTROL stamp on web, never the journal's settings", async () => {
    setStamp(t.b.id, null);
    const s = await t.b.run(() => lic.startTrialIfUnset(new Date("2027-01-10T00:00:00Z")));
    expect(s).toBe("2027-01-10T00:00:00.000Z");
    expect(await t.b.run(() => lic.startTrialIfUnset(new Date("2027-01-12T00:00:00Z")))).toBe(s); // once, never twice
    const journal = await t.b.run(async () => {
      const { db, schema } = await import("@/lib/db");
      return db.select({ s: schema.settings.trialStartedAt }).from(schema.settings).get()?.s ?? null;
    });
    expect(journal).toBeNull();
  });

  it("the web answer has the desktop shape (the 36 readers compile and read unchanged); no machine id is ever asked", async () => {
    const ent = await t.a.run(() => lic.getEntitlement());
    for (const k of ["state", "pro", "payload", "trialDaysLeft", "enforcement"]) expect(ent).toHaveProperty(k);
    expect(ent.payload).toBeNull();
    const status = await t.a.run(() => lic.getLicenseStatus());
    expect(status).toMatchObject({ payload: null, keyId: null, machineId: "", boundTo: null, web: true });
    expect(machineIdCalls.n).toBe(0);
  });
});

describe("web refresh — the store's answer, server to server (sign-in ruling: a refund turns web Pro off)", () => {
  it("active doc → licensed; a refund doc → pro false within ONE refresh; the bearer token goes only in the header", async () => {
    setStamp(t.a.id, rago(30));
    const f1 = fakeStore(doc([web("active")]));
    expect(await store.refreshEntitlement(t.a.id, { fetch: f1 as unknown as typeof fetch, now: new Date() })).toBe("ok");
    const [url, init] = f1.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://vyuhalens.com/api/entitlements/sub-a");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer svc-token-test");
    expect(init.redirect).toBe("manual");
    expect(await t.a.run(() => lic.getEntitlement())).toMatchObject({ state: "licensed", pro: true });

    const f2 = fakeStore(doc([web("revoked")]));
    expect(await store.refreshEntitlement(t.a.id, { fetch: f2 as unknown as typeof fetch, now: new Date() })).toBe("ok");
    expect(await t.a.run(() => lic.getEntitlement())).toMatchObject({ state: "expired-key", pro: false, reason: REFUND_REASON });
  });

  it("a refused answer never replaces the last good doc: wrong sub / HTTP 500 / bad shape → error, last_error set, no token in it", async () => {
    const good = fakeStore(doc([web("active")]));
    await store.refreshEntitlement(t.a.id, { fetch: good as unknown as typeof fetch, now: new Date() });
    for (const f of [fakeStore({ ...doc([web("revoked")]), sub: "someone-else" }), fakeStore({ error: "x" }, 500), fakeStore({ v: 2 })]) {
      expect(await store.refreshEntitlement(t.a.id, { fetch: f as unknown as typeof fetch, now: new Date() })).toBe("error");
    }
    const row = control.controlDb().prepare("SELECT doc_json, last_error FROM entitlements WHERE tenant_id = ?").get(t.a.id) as {
      doc_json: string;
      last_error: string;
    };
    expect(JSON.parse(row.doc_json).products[0].state).toBe("active");
    expect(row.last_error).toMatch(/refused/);
    expect(row.last_error).not.toContain("svc-token-test");
  });

  it(`an ${ENTITLEMENT_GRACE_DAYS + 1}-day-old successful fetch → unlicensed with the stale reason (trial over)`, async () => {
    setStamp(t.a.id, rago(60));
    const f = fakeStore(doc([web("active")]));
    await store.refreshEntitlement(t.a.id, { fetch: f as unknown as typeof fetch, now: new Date(Date.now() - (ENTITLEMENT_GRACE_DAYS + 1) * DAY) });
    expect(await t.a.run(() => lic.getEntitlement())).toMatchObject({ state: "unlicensed", pro: false, reason: STALE_REASON });
  });

  it("refreshDueEntitlements asks only NON-purged tenants that are due", async () => {
    const c = control.controlDb();
    c.prepare("UPDATE entitlements SET next_due_at = ?").run(new Date(Date.now() - 1000).toISOString());
    c.prepare("UPDATE tenants SET status = 'purged' WHERE tenant_id = ?").run(t.b.id);
    try {
      const f = fakeStore(doc([web("active")]));
      expect(await store.refreshDueEntitlements(new Date(), { fetch: f as unknown as typeof fetch })).toBe(1);
      expect((f.mock.calls as unknown as [string][]).map(([u]) => u)).toEqual(["https://vyuhalens.com/api/entitlements/sub-a"]);
      // The next refresh is 15 minutes out: nothing is due now.
      expect(await store.refreshDueEntitlements(new Date(), { fetch: f as unknown as typeof fetch })).toBe(0);
    } finally {
      c.prepare("UPDATE tenants SET status = 'active' WHERE tenant_id = ?").run(t.b.id);
    }
  });
});

describe("invariant 7 under revoked / stale / unlicensed — the journal is never gated", () => {
  const PREV = { ok: false, message: "" };
  // Measured 1.1 s locally (the server-action module graph); raised for the Windows CI runner.
  beforeAll(async () => {
    actions = await import("@/app/trades/actions");
  }, 30_000);
  let price = 1600; // a fresh price per save: the dedupe refuses an identical manual trade
  function form(open: boolean): FormData {
    const fd = new FormData();
    const v: Record<string, string> = {
      broker: "zerodha",
      tradingsymbol: "HDFCBANK",
      direction: "buy",
      buyQty: "5",
      avgBuyPrice: String(++price),
      buyDate: "2026-12-01",
      ...(open ? {} : { sellQty: "5", avgSellPrice: "1650", sellDate: "2026-12-05" }),
    };
    for (const [k, x] of Object.entries(v)) fd.append(k, x);
    return fd;
  }
  const states: [string, () => void, Record<string, unknown>][] = [
    ["revoked", () => control.controlDb().prepare("UPDATE entitlements SET doc_json = ?, fetched_at = ? WHERE tenant_id = ?").run(JSON.stringify(doc([web("revoked")])), new Date().toISOString(), t.a.id), { state: "expired-key", reason: REFUND_REASON }],
    ["stale", () => control.controlDb().prepare("UPDATE entitlements SET doc_json = ?, fetched_at = ? WHERE tenant_id = ?").run(JSON.stringify(doc([web("active")])), new Date(Date.now() - 9 * DAY).toISOString(), t.a.id), { state: "unlicensed", reason: STALE_REASON }],
    ["unlicensed", () => control.controlDb().prepare("UPDATE entitlements SET doc_json = NULL, fetched_at = NULL WHERE tenant_id = ?").run(t.a.id), { state: "unlicensed" }],
  ];
  it.each(states)("%s: a closed manual trade saves, an open one is refused; trades and the export still read", async (_s, set, want) => {
    setStamp(t.a.id, rago(60));
    set();
    const ent = await t.a.run(() => lic.getEntitlement());
    expect(ent).toMatchObject({ pro: false, ...want });
    const closed = await t.a.run(() => actions.createManualTrade(PREV, form(false)));
    expect(closed.ok, closed.message).toBe(true);
    const open = await t.a.run(() => actions.createManualTrade(PREV, form(true)));
    expect(open.ok).toBe(false);
    expect(open.message).toMatch(/^Pro — tracking live positions/); // the SE-05 Pro lock, not some other refusal
    const rows = await t.a.run(async () => {
      const { db, schema } = await import("@/lib/db");
      return db.select({ s: schema.trades.tradingsymbol }).from(schema.trades).all().map((r) => r.s);
    });
    expect(rows).toContain("HDFCBANK");
    // D100 export, any tier: the journal's own backup dump reads under no entitlement.
    const dump = await t.a.run(async () => (await import("@/lib/backup")).dumpDatabase(false));
    expect(JSON.stringify(dump)).toContain("HDFCBANK");
  });
});

describe("the licence key surface on web", () => {
  it("POST /api/license (a key paste) → 404, nothing written", async () => {
    const route = await import("@/app/api/license/route");
    const res = await t.a.run(() =>
      route.POST(new Request("http://localhost/api/license", { method: "POST", body: JSON.stringify({ action: "activate", key: "VYUHA-x" }) })),
    );
    expect(res.status).toBe(404);
    const key = await t.a.run(async () => {
      const { db, schema } = await import("@/lib/db");
      return db.select({ k: schema.settings.licenseKey }).from(schema.settings).get()?.k ?? null;
    });
    expect(key).toBeNull();
  });
});

describe("desktop — the control plane and the store call refuse before anything happens (plan §7 C4)", () => {
  it("controlDb → CONTROL_WEB_ONLY; refreshEntitlement → CONTROL_WEB_ONLY and fetch is never called", async () => {
    const ed = await import("@/lib/platform/edition");
    const keep = { e: process.env.VYUHA_EDITION, r: process.env.VYUHA_TENANT_ROOT, k: process.env.VYUHA_TENANT_HEADER_KEY };
    process.env.VYUHA_EDITION = "desktop";
    delete process.env.VYUHA_TENANT_ROOT;
    delete process.env.VYUHA_TENANT_HEADER_KEY;
    ed.__resetEditionForTests();
    try {
      control.closeControlDb();
      expect(() => control.controlDb()).toThrow(expect.objectContaining({ code: "CONTROL_WEB_ONLY" }));
      const f = vi.fn();
      await expect(store.refreshEntitlement(t.a.id, { fetch: f as unknown as typeof fetch })).rejects.toMatchObject({ code: "CONTROL_WEB_ONLY" });
      expect(f).not.toHaveBeenCalled();
    } finally {
      process.env.VYUHA_EDITION = keep.e;
      process.env.VYUHA_TENANT_ROOT = keep.r;
      process.env.VYUHA_TENANT_HEADER_KEY = keep.k;
      ed.__resetEditionForTests();
    }
  });
});
