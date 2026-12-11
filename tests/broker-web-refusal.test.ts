import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BOOK, openTwoTenants, seedDistinctBooks, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W3a-0 — PLATFORM D48 "the web tier never holds broker credentials; broker pulls and live feeds are
 * desktop-only; web = file import + read + analytics" (+ Q61). The live-feed half is W2's LIVE_FEED_WEB_OFF;
 * this file pins the broker-PULL half (lib/platform/broker-web-gate.ts, code BROKER_API_WEB_OFF):
 *   - app/api/import/broker GET (lists + decrypts) and POST (save / pull / disconnect / clear-unfetched) → 403
 *     before any credential is read (the seeded plaintext apiKey is NOT swept into a vault envelope);
 *   - app/api/import/broker/auto-pull POST → 403 before runAutoPull;
 *   - runAutoPull → a no-op outcome with the reason, never a throw, before any db touch (no tenant scope needed);
 *   - restoreDatabase → every broker_connections row dropped (an UNREDACTED dump), the rest restored, the
 *     result says so; all inside the one transaction (invariant 10 untouched).
 * Desktop control: webBrokerApiRefusal(false) is null — the existing broker / auto-pull / backup suites,
 * unmodified, run the desktop paths (this file cannot flip the memoised edition back).
 *
 * One web process per file (openTwoTenants before any lib import); `fetch` is a rejecting spy for the whole
 * file so a reverted gate can never reach a real broker.
 */

const hdr = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(hdr.value === null ? {} : { "x-vyuha-tenant": hdr.value }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const fetchSpy = vi.fn(() => Promise.reject(new Error("network refused in broker-web-refusal.test.ts")));

let t: TwoTenants;
type Route = { GET?: (req?: Request) => Promise<Response>; POST: (req?: Request) => Promise<Response> };
let broker: Route;
let autoPull: Route;

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  t = await openTwoTenants("broker-web");
  await seedDistinctBooks(t);
  // AFTER openTwoTenants: tenantRoute reads the edition when the route module loads.
  broker = (await import("@/app/api/import/broker/route")) as unknown as Route;
  autoPull = (await import("@/app/api/import/broker/auto-pull/route")) as unknown as Route;
});

afterAll(() => {
  hdr.value = null;
  vi.unstubAllGlobals();
  t?.cleanup();
});

const sign = (book: TwoTenants["a"]) => t.ctx.signTenantHeader(book.id, process.env.VYUHA_TENANT_HEADER_KEY ?? "");
const post = (p: string, body: unknown) =>
  new Request(`http://localhost${p}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
    body: JSON.stringify(body),
  });

async function connectionsOf(book: TwoTenants["a"]) {
  return book.run(async () => {
    const { db, schema } = await import("@/lib/db");
    return db.select().from(schema.brokerConnections).all();
  });
}

describe("web edition — broker API refused (PLATFORM D48, BROKER_API_WEB_OFF)", () => {
  it("the gate: web refuses with 403 BROKER_API_WEB_OFF; desktop (false) never refuses", async () => {
    const g = await import("@/lib/platform/broker-web-gate");
    expect(g.webBrokerApiRefusal(false)).toBeNull();
    expect(g.webBrokerApiRefusal(true)).toMatchObject({ code: "BROKER_API_WEB_OFF", status: 403 });
    expect(g.webBrokerApiRefusal()).toMatchObject({ code: "BROKER_API_WEB_OFF", status: 403 }); // this process is web
  });

  it("GET /api/import/broker → 403 before the plaintext sweep / decrypt touches the stored credential", async () => {
    hdr.value = sign(t.a);
    try {
      const res = await broker.GET!(new Request("http://localhost/api/import/broker"));
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ ok: false, code: "BROKER_API_WEB_OFF" });
    } finally {
      hdr.value = null;
    }
    // sweepPlaintextSecrets() would have re-written the plaintext apiKey as a vault envelope.
    expect((await connectionsOf(t.a)).map((r) => ({ broker: r.broker, apiKey: r.apiKey }))).toEqual([{ broker: "openalgo", apiKey: BOOK.a.apiKey }]);
  });

  it.each([
    ["save", { action: "save", accountId: 1, broker: "zerodha", apiKey: "web-key-must-not-land", accessToken: "web-token" }],
    ["pull", { action: "pull", accountId: 1, broker: "openalgo" }],
    ["disconnect", { action: "disconnect", accountId: 1, broker: "openalgo" }],
    ["clear-unfetched", { action: "clear-unfetched", accountId: 1, from: "2026-01-01", to: "2026-01-02", reason: "range-cap" }],
  ])("POST /api/import/broker action=%s → 403, nothing stored, removed or fetched", async (_name, body) => {
    const before = await connectionsOf(t.a);
    hdr.value = sign(t.a);
    try {
      const res = await broker.POST(post("/api/import/broker", body));
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ ok: false, code: "BROKER_API_WEB_OFF" });
    } finally {
      hdr.value = null;
    }
    expect(await connectionsOf(t.a)).toEqual(before);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("POST /api/import/broker/auto-pull → 403 before runAutoPull (the sweep stamp is never written)", async () => {
    await t.a.run(async () => {
      const { db, schema } = await import("@/lib/db");
      db.update(schema.settings).set({ autoPullEnabled: true, lastAutoPullDate: null }).run();
    });
    hdr.value = sign(t.a);
    try {
      const res = await autoPull.POST(post("/api/import/broker/auto-pull", {}));
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ ok: false, code: "BROKER_API_WEB_OFF" });
    } finally {
      hdr.value = null;
    }
    const stamp = await t.a.run(async () => {
      const { db, schema } = await import("@/lib/db");
      return db.select({ d: schema.settings.lastAutoPullDate }).from(schema.settings).all()[0]?.d ?? null;
    });
    expect(stamp).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("runAutoPull: a no-op with the logged reason — outside any tenant scope (a scheduler tick) and inside one — never a throw", async () => {
    const { runAutoPull } = await import("@/lib/jobs/auto-pull");
    const pullOne = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const bare = await runAutoPull(new Date("2026-12-11T03:00:00Z"), pullOne);
      expect(bare).toMatchObject({ ran: false, date: null, line: null, summary: [] });
      expect(bare.reason).toContain("BROKER_API_WEB_OFF");
      const scoped = await t.a.run(() => runAutoPull(new Date("2026-12-11T03:00:00Z"), pullOne));
      expect(scoped).toMatchObject({ ran: false, date: null, summary: [] });
      expect(scoped.reason).toContain("BROKER_API_WEB_OFF");
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("BROKER_API_WEB_OFF"));
    } finally {
      warn.mockRestore();
    }
    expect(pullOne).not.toHaveBeenCalled();
    const stamp = await t.a.run(async () => {
      const { db, schema } = await import("@/lib/db");
      return db.select({ d: schema.settings.lastAutoPullDate }).from(schema.settings).all()[0]?.d ?? null;
    });
    expect(stamp).toBeNull();
  });

  it("restore on web: an UNREDACTED dump's broker_connections rows are dropped, everything else restored, and the result says so", async () => {
    const out = await t.b.run(async () => {
      const { db, sqlite, schema } = await import("@/lib/db");
      const backup = await import("@/lib/backup");
      // A local snapshot / an older unredacted file: the credential travels in the envelope.
      const dump = backup.dumpFrom(sqlite, { redactSecrets: false });
      const carried = (dump.tables.broker_connections as { apiKey: string }[]).map((r) => r.apiKey);
      const tradesBefore = db.select().from(schema.trades).all().length;
      const preview = backup.previewBackup(dump) as { ok: boolean; message: string; counts?: Record<string, number>; totalRows?: number; brokerConnectionsDropped?: number };
      const res = backup.restoreDatabase(dump);
      return {
        preview: {
          ok: preview.ok,
          dropped: preview.brokerConnectionsDropped,
          countedConns: preview.counts?.broker_connections,
          totalRowsExcludesThem: preview.totalRows === Object.entries(dump.counts).reduce((s, [k, n]) => s + (k === "broker_connections" ? 0 : n), 0),
          namesCode: preview.message.includes("BROKER_API_WEB_OFF"),
        },
        carried,
        res,
        tradesBefore,
        tradesAfter: db.select().from(schema.trades).all().length,
        conns: db.select().from(schema.brokerConnections).all().length,
      };
    });
    expect(out.carried).toEqual([BOOK.b.apiKey]);
    // The preview states the drop instead of counting the connection as restored.
    expect(out.preview).toEqual({ ok: true, dropped: 1, countedConns: 0, totalRowsExcludesThem: true, namesCode: true });
    expect(out.res.ok).toBe(true);
    expect(out.conns, "a broker credential landed in the web book").toBe(0);
    expect(out.res.brokerConnectionsDropped).toBe(1);
    expect(out.res.message).toContain("1 broker connection was not restored");
    expect(out.res.message).toContain("BROKER_API_WEB_OFF");
    expect(out.tradesAfter).toBe(out.tradesBefore);
    expect(out.tradesAfter).toBeGreaterThan(0);
  });

  it("preview = restore on a REDACTED dump (every exported file): neither claims a dropped credential", async () => {
    const out = await t.b.run(async () => {
      const backup = await import("@/lib/backup");
      const { sqlite } = await import("@/lib/db");
      const dump = backup.dumpFrom(sqlite, { redactSecrets: true });
      // The previous case's restore left this book with no connection, so plant ONE row in the exporter's redacted
      // shape (every secret column blanked to "", lib/backup.ts dumpFrom) — the row a real exported file carries.
      dump.tables.broker_connections = [{ id: 901, broker: "dhan", label: "redacted", apiKey: "", apiSecret: "", accessToken: "" }];
      dump.counts.broker_connections = 1;
      const preview = backup.previewBackup(dump) as { brokerConnectionsDropped?: number; message: string };
      const res = backup.restoreDatabase(dump) as { brokerConnectionsDropped?: number; message: string };
      return { preview: preview.brokerConnectionsDropped ?? 0, restore: res.brokerConnectionsDropped ?? 0, msg: preview.message.includes("BROKER_API_WEB_OFF") };
    });
    // The skeptic's F3: the preview counted redacted rows the restore skips before its web counter.
    expect(out).toEqual({ preview: 0, restore: 0, msg: false });
  });

  it("F4: a row carrying ONLY access_token or ONLY auth_json counts as a credential — preview = restore = 2, 0 land", async () => {
    const out = await t.b.run(async () => {
      const backup = await import("@/lib/backup");
      const { db, sqlite, schema } = await import("@/lib/db");
      const dump = backup.dumpFrom(sqlite, { redactSecrets: true });
      // Dhan keeps its client id in api_key and the token in access_token (dhan.ts:923 / :1071): an api_key-keyed
      // predicate missed both rows below and reported "0 dropped" for a file that carried two credentials.
      dump.tables.broker_connections = [
        { id: 902, accountId: 1, broker: "dhan", apiKey: "", accessToken: "token-only-f4", authJson: null },
        { id: 903, accountId: 1, broker: "angelone", apiKey: "", accessToken: "", authJson: '{"pin":"f4"}' },
        { id: 904, accountId: 1, broker: "zerodha", apiKey: "", accessToken: "", authJson: null },
      ];
      dump.counts.broker_connections = 3;
      const preview = backup.previewBackup(dump) as { brokerConnectionsDropped?: number };
      const res = backup.restoreDatabase(dump) as { ok: boolean; brokerConnectionsDropped?: number };
      return { ok: res.ok, preview: preview.brokerConnectionsDropped ?? 0, restore: res.brokerConnectionsDropped ?? 0, conns: db.select().from(schema.brokerConnections).all().length };
    });
    expect(out).toEqual({ ok: true, preview: 2, restore: 2, conns: 0 });
  });
});
