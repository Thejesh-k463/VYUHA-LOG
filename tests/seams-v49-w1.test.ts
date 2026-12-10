import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";
import { TRIAL_PENDING_LINE, trialLine } from "@/lib/license";
import { listAssumptions } from "@/lib/domain/assumptions";

/**
 * v4.9.0 W1 seam pass — the values handed between DIFFERENT W1 builders' files,
 * both real halves run together (nothing on either side is mocked; the only
 * stubs are `fetch` (no network), `next/cache`, and the header's two client
 * islands BackButton / HelpLink, which are leaves, not seam halves).
 *
 * | # | crossing value | producer | consumer | unit | case |
 * |---|----------------|----------|----------|------|------|
 * | 1a | `result.added` of a pull commit → trial stamp | app/api/import/broker/route.ts:1750 (B-FIRST afterCommit) | lib/import/after-commit.ts:42 → lib/queries/license.ts:76 startTrialIfUnset | count / ISO UTC | "S1 save does not stamp; first adding pull stamps once" |
 * | 1b | stored auth blob → packAuth.zerodha `stored` | route.ts:956 readAuthBlob (B-RESID) | route.ts:399 packAuth.zerodha | JSON (vault-sealed) | "S1 key-less re-save keeps kiteUserId and the stamp" |
 * | 2 | dividend_tds note "₹N" + FY bucket | lib/corporate-actions-apply.ts:203 (B-TAX W0, tdsThresholdFor) | lib/queries/data-quality.ts:224 getStoredDividendTds → lib/analytics/data-quality.ts:370 staleThresholdTdsRows (B-RESID) | ₹ whole, FY label | "S2 …" |
 * | 3a | `banner` ReactNode | components/system/pro-gate.tsx:41 (B-FIRST) | components/layout/page-header.tsx:10 (B-FOLLOW + B-FIRST) | markup | "S3 PageHeader …" |
 * | 3b | `line` = trialLine(ent) | lib/license.ts:554 via pro-gate.tsx:59 | components/system/trial-banner.tsx:40 | copy | "S3 ProGate header …" |
 * | 4 | Host / Origin / Sec-Fetch-Site of the card's and the shell's requests | components/system/snapshot-card.tsx:28,40 + desktop shell (B-SNAP, B-START) | proxy.ts:96 (W0) → app/api/snapshots/route.ts:26 / app/api/health/route.ts | headers | "S4 …" |
 * | 5 | risk_config global perTradeMaxLoss | app/api/settings/route.ts:223 (risk writer) vs lib/db/seed-core.ts:224 (seed) | components/settings/assumptions-card.tsx readSeeded/readCurrent → lib/domain/assumptions.ts listAssumptions (B-FIRST) | ₹ | "S5 …" |
 *
 * Describe order matters (ONE temp DB per file): S3 needs an EMPTY book (pending
 * trial), S1 runs before any trade exists, S2 and S5 after.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/components/layout/back-button", () => ({ BackButton: () => null }));
vi.mock("@/components/help/help-link", () => ({ HelpLink: () => null }));
process.env.VYUHA_VAULT_PROVIDER = "machine";

let t: TempDb;
let brokerRoute: typeof import("@/app/api/import/broker/route");
let settingsRoute: typeof import("@/app/api/settings/route");
let lic: typeof import("@/lib/queries/license");
let vault: typeof import("@/lib/vault");
let dq: typeof import("@/lib/queries/data-quality");
let dqPure: typeof import("@/lib/analytics/data-quality");
let ca: typeof import("@/lib/corporate-actions-apply");
let card: typeof import("@/components/settings/assumptions-card");
let PageHeader: typeof import("@/components/layout/page-header").PageHeader;
let ProGate: typeof import("@/components/system/pro-gate").ProGate;
let proxy: typeof import("@/proxy").proxy;
let snapRoute: typeof import("@/app/api/snapshots/route");
let healthRoute: typeof import("@/app/api/health/route");

// Measured locally 2026-12-10: migrate + seed + the broker / settings / ProGate import graphs, ~4 s
// with other builders running (over the 3 s hook budget for that reason); 60 s for the Windows CI runner.
beforeAll(async () => {
  t = await openTempDb("seams-v49-w1", { seed: true });
  brokerRoute = await import("@/app/api/import/broker/route");
  settingsRoute = await import("@/app/api/settings/route");
  lic = await import("@/lib/queries/license");
  vault = await import("@/lib/vault");
  dq = await import("@/lib/queries/data-quality");
  dqPure = await import("@/lib/analytics/data-quality");
  ca = await import("@/lib/corporate-actions-apply");
  card = await import("@/components/settings/assumptions-card");
  PageHeader = (await import("@/components/layout/page-header")).PageHeader;
  ProGate = (await import("@/components/system/pro-gate")).ProGate;
  proxy = (await import("@/proxy")).proxy;
  snapRoute = await import("@/app/api/snapshots/route");
  healthRoute = await import("@/app/api/health/route");
}, 90_000); // measured 4.5 s locally 2026-12-10 (x15 Windows CI = ~68 s, so 90 s, not 60) (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => {
  vi.unstubAllGlobals();
  t?.cleanup();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const select = (id: number) => t.db.update(t.schema.settings).set({ selectedAccountId: id }).run();
const stamp = () => t.db.select({ s: t.schema.settings.trialStartedAt }).from(t.schema.settings).get()?.s ?? null;
const setStamp = (s: string | null) => t.db.update(t.schema.settings).set({ trialStartedAt: s, licenseKey: null }).run();
const tradeCount = () => (t.sqlite.prepare("SELECT COUNT(*) AS n FROM trades").get() as { n: number }).n;

// ════════════════════════════════════════════════════════════════════════════
// S3 — PageHeader (B-FOLLOW: search button gone; B-FIRST: banner slot) × ProGate header
// ════════════════════════════════════════════════════════════════════════════

const ACT = React.createElement("button", { id: "act" }, "ACT");
const ph = (banner?: React.ReactNode) => renderToStaticMarkup(React.createElement(PageHeader, { title: "Atlas", actions: ACT, banner }));
const gate = () =>
  renderToStaticMarkup(
    React.createElement(ProGate, { header: { title: "Atlas", actions: ACT } } as unknown as React.ComponentProps<typeof ProGate>, React.createElement("p", { id: "body" }, "BODY")),
  );

describe("S3 PageHeader banner slot × ProGate header (B-FOLLOW × B-FIRST)", () => {
  it("without a banner: ONE sticky shell, the actions slot, no search button", () => {
    const html = ph();
    expect(html.startsWith('<div class="sticky top-0')).toBe(true);
    expect(html.match(/sticky top-0/g)).toHaveLength(1);
    expect(html).toContain('<button id="act">ACT</button>');
    expect(html.match(/<button/g)).toHaveLength(1); // the actions button only — no palette search button
  });

  it("with a banner: the sticky shell wraps bar + band, the actions stay in the bar before the band", () => {
    const html = ph(React.createElement("span", { id: "band" }, "BAND"));
    expect(html.startsWith('<div class="sticky top-0')).toBe(true);
    expect(html.match(/sticky top-0/g)).toHaveLength(1);
    const h1 = html.indexOf("<h1");
    const act = html.indexOf('id="act"');
    const band = html.indexOf('id="band"');
    expect([h1 > -1, act > h1, band > act]).toEqual([true, true, true]);
  });

  it("ProGate header, PENDING trial (empty book): the band in the header reads trialLine(ent) = the pending line", () => {
    setStamp(null);
    expect(tradeCount()).toBe(0);
    const ent = lic.getEntitlement();
    expect(trialLine(ent)).toBe(TRIAL_PENDING_LINE);
    const html = gate();
    expect(html.startsWith('<div class="sticky top-0')).toBe(true);
    const band = html.indexOf('data-testid="trial-banner"');
    expect(band).toBeGreaterThan(html.indexOf("<h1"));
    expect(band).toBeLessThan(html.indexOf('id="body"'));
    expect(html).toContain(TRIAL_PENDING_LINE);
    expect(html).toContain('<button id="act">ACT</button>');
    expect(stamp(), "rendering the gate must not start the trial").toBeNull();
  });

  it("ProGate header, RUNNING trial: the band reads the countdown trialLine(ent) gives", () => {
    setStamp(new Date(Date.now() - 2 * 86_400_000).toISOString());
    const line = trialLine(lic.getEntitlement());
    expect(line).toMatch(/^Pro trial — \d+ days? left\.$/);
    const html = gate();
    expect(html.match(/data-testid="trial-banner"/g)).toHaveLength(1);
    expect(html).toContain(line!);
    expect(html).not.toContain(TRIAL_PENDING_LINE);
  });

  it("ProGate header, EXPIRED trial: trialLine is null, no band, the header still renders sticky with its actions", () => {
    setStamp("2026-01-01T00:00:00.000Z");
    expect(trialLine(lic.getEntitlement())).toBeNull();
    const html = gate();
    expect(html).not.toContain("trial-banner");
    expect(html.startsWith('<div class="sticky top-0')).toBe(true);
    expect(html).toContain('<button id="act">ACT</button>');
    expect(html).toContain("<h1");
  });
});

// ════════════════════════════════════════════════════════════════════════════
// S1 — one broker route, two builders: afterCommit (B-FIRST) × kiteUserId keep (B-RESID)
// ════════════════════════════════════════════════════════════════════════════

const A_PULL = 81;
const CLIENT = "1000000081";
const DAY = 86_400_000;
const NOW = new Date("2026-09-10T18:29:59.000Z"); // 23:59:59 IST — no case straddles IST midnight
const istDay = (offset = 0) => new Date(Date.now() + 5.5 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);
const stampOn = (offset: number) => `${istDay(offset)}T05:00:00.000Z`;
const alive = () => ["e30", Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url"), "sig"].join(".");

function stubDhan(fills: { id: string; side: "BUY" | "SELL"; qty: number; price: number; at: string }[]) {
  vi.stubGlobal("fetch", async (url: string) => {
    const u = new URL(url);
    if (u.pathname === "/v2/positions") return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    const body =
      u.host === "auth.dhan.co"
        ? { accessToken: alive() }
        : /^\/v2\/trades\/[\d-]+\/[\d-]+\/0$/.test(u.pathname)
          ? fills.map((f) => ({
              exchangeTradeId: f.id, orderId: `O-${f.id}`, transactionType: f.side, exchangeSegment: "NSE_EQ", productType: "CNC",
              tradingSymbol: "TCS", tradedQuantity: f.qty, tradedPrice: f.price, exchangeTime: f.at,
            }))
          : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}
const postBroker = (body: unknown) =>
  brokerRoute.POST(new Request("http://localhost/api/import/broker", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));
function zerodhaAuth(): { apiSecret?: string; kiteUserId?: string } {
  const row = t.sqlite.prepare("SELECT auth_json FROM broker_connections WHERE broker = 'zerodha' AND account_id = 1").get() as { auth_json: string | null };
  const read = vault.readSecret(row.auth_json);
  if (!read.ok) throw new Error(`unreadable auth_json: ${read.reason}`);
  return JSON.parse(read.value) as { apiSecret?: string; kiteUserId?: string };
}

describe("S1 broker route: save never stamps, the first adding pull stamps once, a key-less Zerodha re-save keeps kiteUserId and the stamp", () => {
  it("the whole sequence through the real route", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    setStamp(null);
    expect(tradeCount()).toBe(0);
    t.db.insert(t.schema.accounts).values({ id: A_PULL, name: "W1 seam pull", isDefault: false }).run();
    t.sqlite
      .prepare("INSERT INTO broker_connections (account_id, broker, api_key, access_token, auth_json) VALUES (1, 'zerodha', 'kite-api-key', '', ?)")
      .run(JSON.stringify({ apiSecret: "old-secret", kiteUserId: "AB1234" }));
    t.sqlite
      .prepare("INSERT INTO broker_connections (account_id, broker, api_key, access_token, auth_json, last_pull_at) VALUES (?, 'dhan', ?, ?, NULL, ?)")
      .run(A_PULL, CLIENT, alive(), stampOn(-4));
    vi.stubGlobal("fetch", () => {
      throw new Error("TEST GUARD: a save reached the network");
    });

    // (i) a key-less Zerodha save: kiteUserId kept, trial NOT stamped.
    select(1);
    const s1 = await postBroker({ action: "save", broker: "zerodha", apiKey: "", apiSecret: "secret-2" });
    expect(s1.status).toBe(200);
    expect(zerodhaAuth()).toEqual({ apiSecret: "secret-2", kiteUserId: "AB1234" });
    expect(stamp(), "a save must not start the trial").toBeNull();

    // (ii) a pull that adds nothing: still pending.
    select(A_PULL);
    stubDhan([]);
    await postBroker({ action: "pull", broker: "dhan", accountId: A_PULL, mode: "commit" });
    expect(tradeCount()).toBe(0);
    expect(stamp(), "a pull that wrote nothing must not start the trial").toBeNull();

    // (iii) the first pull that ADDS a trade stamps the trial at the route's clock.
    t.sqlite.prepare("UPDATE broker_connections SET last_pull_at = ? WHERE account_id = ?").run(stampOn(-4), A_PULL);
    stubDhan([{ id: "W1-B", side: "BUY", qty: 10, price: 100, at: `${istDay(-3)} 09:30:00` }]);
    const p = await postBroker({ action: "pull", broker: "dhan", accountId: A_PULL, mode: "commit" });
    const pj = await p.json();
    expect(p.status, JSON.stringify(pj).slice(0, 300)).toBe(200);
    expect(pj.result.added).toBe(1);
    expect(stamp(), "the first adding pull starts the trial").toBe(NOW.toISOString());

    // (iv) later: a second adding pull and a key-less re-save leave the FIRST stamp; kiteUserId survives again.
    vi.setSystemTime(new Date(NOW.getTime() + 2 * DAY));
    t.sqlite.prepare("UPDATE broker_connections SET last_pull_at = ? WHERE account_id = ?").run(stampOn(-4), A_PULL);
    stubDhan([{ id: "W1-B2", side: "BUY", qty: 5, price: 101, at: `${istDay(-1)} 10:00:00` }]);
    expect((await postBroker({ action: "pull", broker: "dhan", accountId: A_PULL, mode: "commit" })).status).toBe(200);
    select(1);
    vi.stubGlobal("fetch", () => {
      throw new Error("TEST GUARD: a save reached the network");
    });
    expect((await postBroker({ action: "save", broker: "zerodha", apiKey: "", apiSecret: "secret-3" })).status).toBe(200);
    expect(zerodhaAuth()).toEqual({ apiSecret: "secret-3", kiteUserId: "AB1234" });
    expect(stamp(), "never twice").toBe(NOW.toISOString());
  }); // default timeout: measured 111 ms locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine) — x15 still clears the default
});

// ════════════════════════════════════════════════════════════════════════════
// S2 — corporate-action TDS writer (B-TAX tdsThresholdFor) × the stale-threshold DQ line (B-RESID)
// ════════════════════════════════════════════════════════════════════════════

const A_DIV = 82;
const line = () => dq.getDataQualityReport().issues.find((x) => x.code === "dividend_tds_threshold");

describe("S2 dividend TDS: a row written by today's applyCorporateAction is never flagged; an old-₹5,000 FY 2025-26 row is", () => {
  it("FY 2025-26: the legacy row is flagged, the writer's own row is not", () => {
    t.db.update(t.schema.settings).set({ fyStartMonth: 4 }).run();
    t.db.insert(t.schema.accounts).values({ id: A_DIV, name: "W1 seam div", isDefault: false }).run();
    t.db.insert(t.schema.trades).values(tradeRow({ accountId: A_DIV, symbol: "SEAMDIV", tradingsymbol: "SEAMDIV", buyQty: 200, avgBuyPrice: 100, buyValue: 20000, buyDate: "2025-04-02", isOpen: true }) as never).run();
    const legacyId = (t.sqlite
      .prepare("INSERT INTO ledger_entries (account_id, date, bucket, type, amount_paise, symbol, note, source) VALUES (?, '2025-06-10', 'equity', 'dividend_tds', -60000, 'SEAMDIV', ?, 'corporate_action') RETURNING id")
      .get(A_DIV, "SEAMDIV TDS @10% on dividend (FY 2025-26 aggregate crossed ₹5,000)") as { id: number }).id;

    const caId = (t.db.insert(t.schema.corporateActions).values({ symbol: "SEAMDIV", type: "dividend", exDate: "2025-09-10", dividendPerShare: 60 } as never).returning({ id: t.schema.corporateActions.id }).get() as { id: number }).id;
    const r = ca.applyCorporateAction(caId);
    expect(r.ok, r.message).toBe(true);
    const written = t.sqlite.prepare("SELECT id, note FROM ledger_entries WHERE type = 'dividend_tds' AND symbol = 'SEAMDIV' AND id <> ?").all(legacyId) as { id: number; note: string }[];
    expect(written).toHaveLength(1); // ₹12,000 > ₹10,000 → TDS posted by the writer

    // The All-accounts view: the writer posts its ledger rows to account 1 (defect below), so a
    // per-account view would hide the writer's row and prove nothing about the threshold seam.
    select(0);
    const stale = dqPure.staleThresholdTdsRows(dq.getStoredDividendTds()).map((x) => x.id);
    expect(stale).toEqual([legacyId]);
    expect(line()?.count).toBe(1);
    select(1);
  });

  // FIXED (was a pre-existing defect since 94564d5, surfaced by this seam): lib/corporate-actions-apply.ts
  // inserted the dividend and dividend_tds ledger rows with NO accountId, so they took the column default 1
  // whatever account held the position. The writer now posts both rows with `accountId: t.accountId` (the
  // holding's account), so the W1 DQ feed (scoped by getSelectedAccountId) counts a TDS row under its
  // holder. This `it` pins that. (The s.194 running total itself is per TAX PERSON since the v4.9.0 fix
  // wave, MB-F2 — tests/dividend-tds-person.test.ts.)
  it("the writer's TDS row lands in the HOLDING's account, so the holder's view sees it", () => {
    const acct = t.sqlite.prepare("SELECT DISTINCT account_id AS a FROM ledger_entries WHERE symbol = 'SEAMDIV' AND type IN ('dividend', 'dividend_tds') AND note NOT LIKE '%₹5,000%'").all() as { a: number }[];
    expect(acct.map((r) => r.a)).toEqual([A_DIV]);
  });

  it("FY 2024-25: a writer row stating ₹5,000 is that FY's own threshold — not flagged", () => {
    t.db.insert(t.schema.trades).values(tradeRow({ accountId: A_DIV, symbol: "SEAMDIV2", tradingsymbol: "SEAMDIV2", buyQty: 100, avgBuyPrice: 100, buyValue: 10000, buyDate: "2024-04-02", isOpen: true }) as never).run();
    const caId = (t.db.insert(t.schema.corporateActions).values({ symbol: "SEAMDIV2", type: "dividend", exDate: "2024-09-10", dividendPerShare: 70 } as never).returning({ id: t.schema.corporateActions.id }).get() as { id: number }).id;
    expect(ca.applyCorporateAction(caId).ok).toBe(true);
    const note = (t.sqlite.prepare("SELECT note FROM ledger_entries WHERE type = 'dividend_tds' AND symbol = 'SEAMDIV2'").get() as { note: string }).note;
    expect(note).toContain("₹5,000");
    select(0);
    expect(line()?.count).toBe(1); // still only the legacy SEAMDIV row
    select(1);
  });

  // DEFECT (pre-existing, W0 B-TAX writer; mirrored by the W1 DQ feed): the statutory Section 194 FY is the
  // Indian April FY, but lib/corporate-actions-apply.ts:152-153 buckets the threshold by the USER's
  // `fyStartMonth` (lib/queries/data-quality.ts:225 does the same). With fyStartMonth = 1 a 2025-02-10
  // dividend is labelled "2025-26" and judged at ₹10,000; statutorily it is FY 2024-25 at ₹5,000, so a
  // ₹6,000 dividend that WAS taxed at source posts no TDS row.
  it("fyStartMonth = 1: a Feb-2025 ₹6,000 dividend crosses FY 2024-25's ₹5,000 and posts TDS", () => {
    t.db.update(t.schema.settings).set({ fyStartMonth: 1 }).run();
    try {
      t.db.insert(t.schema.trades).values(tradeRow({ accountId: A_DIV, symbol: "SEAMDIV3", tradingsymbol: "SEAMDIV3", buyQty: 100, avgBuyPrice: 100, buyValue: 10000, buyDate: "2024-12-02", isOpen: true }) as never).run();
      const caId = (t.db.insert(t.schema.corporateActions).values({ symbol: "SEAMDIV3", type: "dividend", exDate: "2025-02-10", dividendPerShare: 60 } as never).returning({ id: t.schema.corporateActions.id }).get() as { id: number }).id;
      expect(ca.applyCorporateAction(caId).ok).toBe(true);
      const tds = t.sqlite.prepare("SELECT note FROM ledger_entries WHERE type = 'dividend_tds' AND symbol = 'SEAMDIV3'").all();
      expect(tds).toHaveLength(1);
    } finally {
      t.db.update(t.schema.settings).set({ fyStartMonth: 4 }).run();
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════
// S4 — the card's and the shell's requests through proxy.ts into the real routes
// ════════════════════════════════════════════════════════════════════════════

/** What Next does: the proxy first; `undefined` = continue to the route. */
async function through(req: Request, handler: (r: Request) => Response | Promise<Response>): Promise<Response> {
  return proxy(req) ?? (await handler(req));
}
const LOCAL = "127.0.0.1:3000";

describe("S4 /api/snapshots and /api/health reached through proxy.ts (B-SNAP / B-START × W0 proxy)", () => {
  it("the card's GET (same-origin fetch, Host 127.0.0.1) reaches the catalogue", async () => {
    const res = await through(new Request(`http://${LOCAL}/api/snapshots`, { headers: { host: LOCAL, "sec-fetch-site": "same-origin" } }), () => snapRoute.GET());
    expect(res.status).toBe(200);
    const cat = await res.json();
    expect(cat).toMatchObject({ entries: [], totalBytes: 0 });
  });

  it("the card's POST (Origin = the page, same-origin) passes BOTH guards and reaches the action switch", async () => {
    const res = await through(
      new Request(`http://${LOCAL}/api/snapshots`, {
        method: "POST",
        headers: { host: LOCAL, origin: `http://${LOCAL}`, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: JSON.stringify({ action: "restore", name: "../../etc" }),
      }),
      (r) => snapRoute.POST(r),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Not a snapshot name.");
  });

  it("a foreign Host (DNS rebinding) is refused 403 FOREIGN_HOST before either route runs", async () => {
    for (const [path, h] of [["/api/snapshots", () => snapRoute.GET()], ["/api/health", () => healthRoute.GET()]] as const) {
      const res = await through(new Request(`http://evil.example:3000${path}`, { headers: { host: "evil.example:3000" } }), h);
      expect(res.status, path).toBe(403);
      expect((await res.json()).code, path).toBe("FOREIGN_HOST");
    }
  });

  it("a cross-site page's POST under our Host is refused 403 CROSS_SITE", async () => {
    const res = await through(
      new Request(`http://${LOCAL}/api/snapshots`, {
        method: "POST",
        headers: { host: LOCAL, origin: "https://evil.example", "sec-fetch-site": "cross-site", "content-type": "text/plain" },
        body: JSON.stringify({ action: "take" }),
      }),
      (r) => snapRoute.POST(r),
    );
    expect(res.status).toBe(403);
  });

  it("the shell's readiness GET (Host 127.0.0.1, no Sec-Fetch-Site) gets its own token echoed", async () => {
    const prev = process.env.VYUHA_BOOT_TOKEN;
    process.env.VYUHA_BOOT_TOKEN = "seam-token-81";
    try {
      const res = await through(new Request(`http://${LOCAL}/api/health`, { headers: { host: LOCAL } }), () => healthRoute.GET());
      expect(res.status).toBe(200);
      const j = await res.json();
      expect([j.app, j.token]).toEqual(["vyuha", "seam-token-81"]);
    } finally {
      if (prev === undefined) delete process.env.VYUHA_BOOT_TOKEN;
      else process.env.VYUHA_BOOT_TOKEN = prev;
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════
// S5 — the seed and the risk writer × the assumptions card (B-FIRST)
// ════════════════════════════════════════════════════════════════════════════

const ids = () => listAssumptions(card.readSeededValues(), card.readCurrentValues()).map((i) => i.id);
const postRisk = (rows: unknown[]) =>
  settingsRoute.POST(new Request("http://localhost/api/settings", { method: "POST", body: JSON.stringify({ type: "risk", rows }), headers: { "Content-Type": "application/json" } }));

describe("S5 the per-trade cap: seed → card lists it; the real risk writer changes it → it leaves", () => {
  it("re-saving the seeded ₹9,500 keeps the entry; saving ₹15,000 drops it; FY start stays", async () => {
    const g = t.sqlite.prepare("SELECT id, per_trade_max_loss AS cap, monthly_target_base AS b, monthly_target_stretch AS s FROM risk_config WHERE scope = 'global'").get() as { id: number; cap: number; b: number; s: number };
    expect(ids()).toEqual(expect.arrayContaining(["per-trade-cap", "fy-start"]));
    const row = (cap: number) => ({ id: g.id, perTradeMaxLoss: cap, monthlyTargetBase: g.b, monthlyTargetStretch: g.s }); // REAL rupee columns (schema.ts:749-754)
    expect((await postRisk([row(9500)])).status).toBe(200);
    expect(ids()).toContain("per-trade-cap");
    expect((await postRisk([row(15000)])).status).toBe(200);
    expect(card.readCurrentValues().perTradeMaxLoss).toBe(15000);
    expect(ids()).not.toContain("per-trade-cap");
    expect(ids()).toContain("fy-start");
  });
});
