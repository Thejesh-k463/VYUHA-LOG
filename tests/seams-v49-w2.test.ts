import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W2 SEAM PASS — the values handed between DIFFERENT builders' files, both real halves together
 * (vyuha-seam-tester). Framework stubs only (next/cache, next/navigation); no seam side is mocked — the
 * entitlement comes from the REAL lib/queries/license.ts over the temp DB's settings row.
 *
 * | # | crossing value                          | producer (file)                                   | consumer (file)                                         | unit                     |
 * |---|-----------------------------------------|---------------------------------------------------|---------------------------------------------------------|--------------------------|
 * | 1 | F&O contract key (ticket ↔ fill)        | B-MKT lib/domain/contract-key.ts contractKeyOf    | B-TICKET lib/queries/trade-tickets.ts matchDeps/runTicketMatcher | strike REAL→paise, ISO expiry |
 * | 1b| bhavcopy row keys (XpryDt + Actl)       | B-MKT foRowContractKeys                           | B-TICKET ticket facts (same key space)                  | ISO day                  |
 * | 2 | contract mark (fo_contract_marks 0085)  | B-MKT getContractMarkMap(trades) + storedMarkFor  | /risk inputs.mtm  AND  /reports/performance terminal    | rupees REAL              |
 * | 3 | heat A (at stops)                       | B-MKT lib/live/heat.ts gapHeat                    | heat.ts portfolioHeat openRiskP (desk) + /risk card; W1 licence (free wire) | paise |
 * | 4 | trade_tickets in the envelope           | W2.0 lib/db/backup-format.ts BACKUP_TABLES        | B-TICKET lib/backup.ts restore rule                     | rows / null links        |
 * | 5 | pro (pending / trial / expired)         | W1 lib/queries/license.ts getEntitlement          | B-INSIGHT components/dashboard/dashboard-insight.ts     | boolean → payload keys   |
 * | 6 | why[] parallel to rows                  | B-INSIGHT lib/queries/review.ts getReviewQueue    | B-TICKET components/review/review-queue-panel.tsx whyById | string per trade id    |
 * | 7 | ban day (fo_ban_days)                   | B-MKT app/api/restrictions/route.ts upload        | W0 app/surveillance/page.tsx via getFoBanDayStatus      | IST session day          |
 *
 * ONE temp database for the file; describes run in order and each seeds what it needs.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
// FX-UI-a (UB-F3): the panel's DEFAULT order is now the server's own (rankReviewQueue), so seam 6
// stores a "Newest close first" choice to drive a real client re-sort. Pass-through everywhere else.
const storedPrefs = vi.hoisted(() => ({ review: null as string | null }));
vi.mock("@/components/layout/use-stored-value", async (orig) => {
  const m = await orig<typeof import("@/components/layout/use-stored-value")>();
  return { ...m, useStoredValue: (k: string) => (k === "vyuha-review-prefs" && storedPrefs.review != null ? storedPrefs.review : m.useStoredValue(k)) };
});

let t: TempDb;
const run = (s: string, ...a: unknown[]) => t.sqlite.prepare(s).run(...a);
const all = <T,>(s: string, ...a: unknown[]) => t.sqlite.prepare(s).all(...a) as T[];

function flat(n: unknown, out: string[] = []): string[] {
  if (n == null || typeof n === "boolean") return out;
  if (typeof n === "string" || typeof n === "number") return (out.push(String(n)), out);
  if (Array.isArray(n)) return (n.forEach((x) => flat(x, out)), out);
  const p = (n as { props?: Record<string, unknown> }).props;
  if (p) flat(p.children, out);
  return out;
}
function collectProps(node: unknown, key: string, out: unknown[] = []): unknown[] {
  if (Array.isArray(node)) {
    for (const n of node) collectProps(n, key, out);
    return out;
  }
  if (!node || typeof node !== "object") return out;
  const props = (node as { props?: Record<string, unknown> }).props;
  if (props) {
    if (key in props) out.push(props[key]);
    collectProps(props.children, key, out);
  }
  return out;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (n: number) => iso(new Date(Date.now() + n * 86400000));
const proNow = () => run("UPDATE settings SET trial_started_at = ?, license_key = NULL", new Date().toISOString());
const expired = () => run("UPDATE settings SET trial_started_at = ?, license_key = NULL", new Date(Date.now() - 40 * 86400000).toISOString());

beforeAll(async () => {
  t = await openTempDb("seams-v49-w2", { seed: true });
  t.sqlite.prepare("UPDATE settings SET selected_account_id = 1").run();
}, 60_000);
afterAll(() => t?.cleanup());

// ─── Seam 5: W1 licence → B-INSIGHT dashboard payload ────────────────────────
describe("seam 5 — pending trial is Pro on the dashboard payload; an expired trial carries no clusters", () => {
  it("pending (no book, no stamp) → Pro → evidence object; trial → clusters; expired → evidence null, no 'clusters'", async () => {
    const { getEntitlement } = await import("@/lib/queries/license");
    const { dashboardInsight } = await import("@/components/dashboard/dashboard-insight");
    const { parseDashboardFilters } = await import("@/lib/analytics/dashboard-aggregate");
    const filters = parseDashboardFilters({}, "total");
    run("UPDATE settings SET trial_started_at = NULL, license_key = NULL");
    expect(all<{ n: number }>("SELECT count(*) n FROM trades")[0].n).toBe(0);
    const pending = getEntitlement();
    expect([pending.pro, pending.trialPending]).toEqual([true, true]);
    expect(dashboardInsight(filters, pending.pro).evidence).toEqual({ winRate: { none: "no-trades" }, expectancy: { none: "no-trades" } });

    // 12 closed trades on 12 sessions → the first read with a book starts the trial (still Pro) → G = 12 clusters.
    const days = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01"];
    t.db
      .insert(t.schema.trades)
      .values(days.map((d, i) => tradeRow({ id: 500 + i, accountId: 1, symbol: `EV${i}`, tradingsymbol: `EV${i}`, buyDate: d, sellDate: d, entryTime: "10:00", buyQty: 10, sellQty: 10, avgBuyPrice: 100, avgSellPrice: i % 3 ? 110 : 95, netPnl: i % 3 ? 100 : -50, isOpen: false })))
      .run();
    const trial = getEntitlement();
    expect([trial.pro, Boolean(trial.trialPending), trial.state]).toEqual([true, false, "trial"]);
    expect(JSON.stringify(dashboardInsight(filters, trial.pro))).toContain('"clusters":12');

    expired();
    const free = getEntitlement();
    expect(free.pro).toBe(false);
    const wire = dashboardInsight(filters, free.pro);
    expect(wire.evidence).toBeNull();
    expect(JSON.stringify(wire)).not.toContain("clusters");
  }, 30_000); // measured 1.2 s locally (first import of the licence + evidence graph)
  afterAll(() => run("DELETE FROM trades"));
});

// ─── Seam 1: B-MKT contract key → B-TICKET matcher ───────────────────────────
describe("seam 1 — an NFO ticket links to its fill through the domain contract key; MCX/BSE never auto-link", () => {
  // Holiday-shifted contract: NSE states XpryDt (scheduled) and FininstrmActlXpryDt (actual) — two different days.
  const SCHEDULED = "2026-12-29";
  const ACTUAL = "2026-12-28";
  let q: typeof import("@/lib/queries/trade-tickets");
  let ck: typeof import("@/lib/domain/contract-key");
  let hash = 0;
  const addFo = (o: Record<string, unknown>) =>
    t.db
      .insert(t.schema.trades)
      .values(tradeRow({ accountId: 1, bucket: "active", instrumentType: "option", buyQty: 75, avgBuyPrice: 120, isOpen: true, entryTime: "10:15", dedupHash: `s1-${++hash}`, ...o }))
      .returning({ id: t.schema.trades.id })
      .get().id;
  const ticket = (o: Parameters<typeof q.createTicket>[0]) => {
    const r = q.createTicket(o);
    if (!r.ok) throw new Error(r.message);
    run("UPDATE trade_tickets SET created_at = '2026-12-07 03:00:00', valid_through = '2026-12-31' WHERE id = ?", r.id);
    return r.id;
  };
  const linkOf = (id: number) => all<{ m: number | null }>("SELECT matched_trade_id m FROM trade_tickets WHERE id = ?", id)[0].m;

  beforeAll(async () => {
    q = await import("@/lib/queries/trade-tickets");
    ck = await import("@/lib/domain/contract-key");
  });

  it("a long NIFTY CE ticket (NFO, actual expiry, strike 24000) links to the NSE fill stated 24000.0; a short PE links too", () => {
    const k = ticket({ symbol: "nifty", segment: "index_option", exchange: "NFO", side: "long", contractExpiry: ACTUAL, strike: 24000, optionType: "CE" });
    const ks = ticket({ symbol: "BANKNIFTY", segment: "index_option", exchange: "NFO", side: "short", contractExpiry: ACTUAL, strike: 51000.5, optionType: "PE" });
    const fill = addFo({ symbol: "NIFTY", tradingsymbol: "NIFTY26D2824000CE", segment: "index_option", exchange: "NSE", expiry: ACTUAL, strike: 24000.0, optionType: "CE", buyDate: "2026-12-08" });
    const shortFill = addFo({ symbol: "BANKNIFTY", tradingsymbol: "BANKNIFTY26D2851000.5PE", segment: "index_option", exchange: "NSE", side: "short", expiry: ACTUAL, strike: 51000.5, optionType: "PE", buyQty: 0, sellQty: 30, avgSellPrice: 300, sellDate: "2026-12-08", buyDate: null });
    q.runTicketMatcher(1);
    expect([linkOf(k), linkOf(ks)]).toEqual([fill, shortFill]);
  });

  it("the ticket's key is in the key space of the bhavcopy row that prices the same contract (both expiries)", () => {
    const keys = ck.foRowContractKeys({ tckrSymb: "NIFTY", instr: "IDO", xpryDt: SCHEDULED, actlXpryDt: ACTUAL, strikePaise: 2400000, optnTp: "CE" } as never);
    const ticketKey = ck.contractKeyOf({ symbol: "NIFTY", instrumentType: "option", exchange: "NFO", expiry: ACTUAL, strike: 24000, optionType: "CE" });
    expect(keys).toContain(ticketKey);
  });

  it("an MCX option ticket and a BSE SENSEX ticket never auto-link, even to an identical fill", () => {
    const mcx = ticket({ symbol: "CRUDEOIL", segment: "commodity_option", exchange: "MCX", side: "long", contractExpiry: "2026-12-16", strike: 5000, optionType: "CE" });
    const bse = ticket({ symbol: "SENSEX", segment: "index_option", exchange: "BSE", side: "long", contractExpiry: "2026-12-24", strike: 80000, optionType: "CE" });
    addFo({ symbol: "CRUDEOIL", tradingsymbol: "CRUDEOIL26DEC5000CE", segment: "commodity_option", exchange: "MCX", expiry: "2026-12-16", strike: 5000, optionType: "CE", buyDate: "2026-12-08" });
    addFo({ symbol: "SENSEX", tradingsymbol: "SENSEX26D2480000CE", segment: "index_option", exchange: "BSE", expiry: "2026-12-24", strike: 80000, optionType: "CE", buyDate: "2026-12-08" });
    q.runTicketMatcher(1);
    expect([linkOf(mcx), linkOf(bse)]).toEqual([null, null]);
  });

  // lib/import/contract-key.ts's contractKeyOf is MONTH-level (`option|SYM|YYYY-MM|strike|CE`); the matcher must use
  // the DAY-level domain key, so a ticket never links to the same strike on another weekly expiry of the month.
  it("a ticket for the 22-Dec weekly never links to the same strike's 28-Dec fill (domain key, not the import month key)", () => {
    const k = ticket({ symbol: "MIDCPNIFTY", segment: "index_option", exchange: "NFO", side: "long", contractExpiry: "2026-12-22", strike: 13000, optionType: "CE" });
    addFo({ symbol: "MIDCPNIFTY", tradingsymbol: "MIDCPNIFTY26D2813000CE", segment: "index_option", exchange: "NSE", expiry: ACTUAL, strike: 13000, optionType: "CE", buyDate: "2026-12-08" });
    q.runTicketMatcher(1);
    expect(linkOf(k)).toBeNull();
  });

  // SEAM DEFECT (fixed, v4.9.0 W2 fix lane D1): B-MKT's key header says a journal row "may carry either" expiry
  // (scheduled XpryDt or actual FininstrmActlXpryDt) and indexes a FILE row under both — but a ticket and a fill are
  // BOTH journal rows, and the matcher compared two single-expiry keys. The PAIR is known only from a stored bhavcopy
  // row (a journal row carries one day), so the case seeds the row NSE states for the contract; the next case pins
  // the limit: with no stored row the two days are two contracts and nothing links.
  it("a ticket typed with the SCHEDULED expiry links to the fill stated on the holiday-shifted ACTUAL day", () => {
    // trad_dt is an old fixed day so seam 2's newest-session read is untouched; deleted after.
    run(
      "INSERT INTO fo_contract_marks (trad_dt,tckr_symb,instr,xpry_dt,actl_xpry_dt,strike_paise,optn_tp,cls_pric,sttlm_pric,ttl_tradg_vol,source_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      "2026-12-07", "FINNIFTY", "IDO", SCHEDULED, ACTUAL, 2300000, "CE", 50, 50, 10, "seed-d1",
    );
    let k = 0;
    try {
      k = ticket({ symbol: "FINNIFTY", segment: "index_option", exchange: "NFO", side: "long", contractExpiry: SCHEDULED, strike: 23000, optionType: "CE" });
      const fill = addFo({ symbol: "FINNIFTY", tradingsymbol: "FINNIFTY26D2823000CE", segment: "index_option", exchange: "NSE", expiry: ACTUAL, strike: 23000, optionType: "CE", buyDate: "2026-12-08" });
      q.runTicketMatcher(1);
      expect(linkOf(k)).toBe(fill);
    } finally {
      run("DELETE FROM fo_contract_marks WHERE source_sha256 = 'seed-d1'");
      // Seam 4 below pins the two links of the first case; this ticket is not part of that envelope.
      if (k) run("DELETE FROM trade_tickets WHERE id = ?", k);
    }
  });

  it("guard: a stored contract that REALLY expires on the scheduled day keeps a 29-Dec ticket off the 28-Dec fill", () => {
    const ins = (xp: string, ax: string) =>
      run(
        "INSERT INTO fo_contract_marks (trad_dt,tckr_symb,instr,xpry_dt,actl_xpry_dt,strike_paise,optn_tp,cls_pric,sttlm_pric,ttl_tradg_vol,source_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        "2026-12-07", "FINNIFTY", "IDO", xp, ax, 2320000, "CE", 50, 50, 10, "seed-d1g",
      );
    ins(SCHEDULED, ACTUAL); // the shifted contract
    ins(SCHEDULED, SCHEDULED); // a different contract that expires ON the 29th
    let k = 0;
    try {
      k = ticket({ symbol: "FINNIFTY", segment: "index_option", exchange: "NFO", side: "long", contractExpiry: SCHEDULED, strike: 23200, optionType: "CE" });
      addFo({ symbol: "FINNIFTY", tradingsymbol: "FINNIFTY26D2823200CE", segment: "index_option", exchange: "NSE", expiry: ACTUAL, strike: 23200, optionType: "CE", buyDate: "2026-12-08" });
      q.runTicketMatcher(1);
      expect(linkOf(k)).toBeNull();
    } finally {
      run("DELETE FROM fo_contract_marks WHERE source_sha256 = 'seed-d1g'");
      if (k) run("DELETE FROM trade_tickets WHERE id = ?", k);
    }
  });

  it("the limit: with NO stored bhavcopy row stating the pair, a scheduled-day ticket does not link the actual-day fill", () => {
    const k = ticket({ symbol: "FINNIFTY", segment: "index_option", exchange: "NFO", side: "long", contractExpiry: SCHEDULED, strike: 23100, optionType: "CE" });
    addFo({ symbol: "FINNIFTY", tradingsymbol: "FINNIFTY26D2823100CE", segment: "index_option", exchange: "NSE", expiry: ACTUAL, strike: 23100, optionType: "CE", buyDate: "2026-12-08" });
    q.runTicketMatcher(1);
    expect(linkOf(k)).toBeNull();
  });
});

// ─── Seam 4: W2.0 BACKUP_TABLES → B-TICKET restore rule ──────────────────────
describe("seam 4 — a round-trip WITH trade_tickets keeps links; an old envelope clears them", () => {
  it("dump → restore keeps every link on the same trade; the same dump without trade_tickets clears every link", async () => {
    const backup = await import("@/lib/backup");
    const before = all<{ id: number; m: number | null; sym: string | null }>(
      "SELECT k.id, k.matched_trade_id m, t.symbol sym FROM trade_tickets k LEFT JOIN trades t ON t.id = k.matched_trade_id ORDER BY k.id",
    );
    expect(before.filter((r) => r.m != null).length).toBe(2);
    const dump = backup.dumpDatabase(false);
    const r1 = backup.restoreDatabase(JSON.parse(JSON.stringify(dump)));
    expect(r1.ok).toBe(true);
    const after = all<{ id: number; m: number | null; sym: string | null }>(
      "SELECT k.id, k.matched_trade_id m, t.symbol sym FROM trade_tickets k LEFT JOIN trades t ON t.id = k.matched_trade_id ORDER BY k.id",
    );
    expect(after).toEqual(before);

    const old = JSON.parse(JSON.stringify(dump)) as { tables: Record<string, unknown> };
    delete old.tables.trade_tickets;
    expect(backup.restoreDatabase(old).ok).toBe(true);
    const cleared = all<{ n: number; linked: number }>("SELECT count(*) n, count(matched_trade_id) linked FROM trade_tickets")[0];
    expect(cleared).toEqual({ n: before.length, linked: 0 });
  }, 30_000); // measured 1.6 s locally (two full restores)
  afterAll(() => run("DELETE FROM trades"));
});

// ─── Seam 2 + 3: B-MKT marks / heat → /risk, /reports/performance, desk; W1 licence ─
describe("seams 2+3 — one stored contract mark prices /risk and /performance alike; heat A = portfolioHeat openRiskP", () => {
  const OPT = 951;
  const SHORT = 952;
  const BARE = 953;
  const EXP = plusDays(20);
  const MARK = 160;
  beforeAll(() => {
    proNow();
    t.db.update(t.schema.settings).set({ equityCapital: 1_000_000, activeCapital: 1_000_000 }).run();
    t.db
      .insert(t.schema.trades)
      .values([
        tradeRow({ id: OPT, accountId: 1, bucket: "active", segment: "index_option", instrumentType: "option", exchange: "NSE", symbol: "NIFTY", tradingsymbol: "NIFTY26DEC23500CE", optionType: "CE", strike: 23500, expiry: EXP, buyQty: 75, sellQty: 0, avgBuyPrice: 120, closingPrice: 130, slPlanned: 100, isOpen: true, buyDate: plusDays(-3) }),
        tradeRow({ id: SHORT, accountId: 1, bucket: "equity", symbol: "RELIANCE", tradingsymbol: "RELIANCE", side: "short", buyQty: 0, sellQty: 10, avgSellPrice: 1300, avgBuyPrice: 0, closingPrice: 1300, slPlanned: 1350, isOpen: true, sellDate: plusDays(-3), buyDate: null }),
        // A realised trade: /performance renders nothing without a dated close.
        tradeRow({ id: 954, accountId: 1, bucket: "equity", symbol: "INFY", tradingsymbol: "INFY", buyQty: 10, sellQty: 10, avgBuyPrice: 1500, avgSellPrice: 1550, netPnl: 500, isOpen: false, buyDate: plusDays(-9), sellDate: plusDays(-8) }),
        tradeRow({ id: BARE, accountId: 1, bucket: "equity", symbol: "TCS", tradingsymbol: "TCS", buyQty: 5, avgBuyPrice: 3000, closingPrice: 3000, isOpen: true, buyDate: plusDays(-3) }),
      ])
      .run();
    run(
      "INSERT INTO fo_contract_marks (trad_dt,tckr_symb,instr,xpry_dt,actl_xpry_dt,strike_paise,optn_tp,cls_pric,sttlm_pric,ttl_tradg_vol,source_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      plusDays(-1), "NIFTY", "IDO", EXP, EXP, 2350000, "CE", MARK, 23990.5, 1200, "seed",
    );
  });

  it("seam 2: /risk prices the option at the 0085 mark and /performance's terminal value carries the SAME mark", async () => {
    const risk = (await import("@/app/(app)/risk/page")).default as () => unknown;
    const perf = (await import("@/app/(app)/reports/performance/page")).default as () => unknown;
    const inputs = collectProps((await risk()), "inputs")[0] as Array<{ id: number; mtm: number; qty: number; entry: number }>;
    const riskMtm = inputs.find((p) => p.id === OPT)!.mtm;
    expect(riskMtm).toBe(MARK);
    const text = flat((await perf())).join("");
    const m = text.match(/starting capital \(₹([\d,]+)\)[\s\S]*?over ₹([\d,]+) terminal value/);
    expect(m).not.toBeNull();
    const num = (s: string) => Number(s.replace(/,/g, ""));
    // terminal − opening = realised ₹500 + unrealised Σ open side-aware (mark − entry) × qty: the option at /risk's
    // own mark; the RELIANCE short is flat at its entry (avgSell 1300, close 1300) and TCS at its entry (fix lane D3).
    expect(num(m![2]) - num(m![1])).toBe(500 + (riskMtm - 120) * 75);
  }, 30_000); // measured 2.7 s locally (first render of both pages); CI is >15x slower

  it("seam 3: desk heat A === portfolioHeat openRiskP (long + short stops; the unstopped row is C), /risk prints the same A", async () => {
    const { getEntitlement } = await import("@/lib/queries/license");
    const live = await import("@/components/live/load-desk");
    const { GAP_HEAT_COPY } = await import("@/components/live/desk-copy");
    const { inr } = await import("@/lib/format");
    const ent = getEntitlement();
    expect(ent.pro).toBe(true);
    const data = (await live.loadLiveDesk({ pro: ent.pro })) as unknown as {
      heat: { openRiskP: number | null };
      gapHeat: { atStopsP: number | null; ifGapP: number | null; stoplessRows: number };
    };
    // long 75 × (120 − 100) = ₹1,500; short 10 × (1350 − 1300) = ₹500 → ₹2,000 = 200,000 paise.
    expect(data.gapHeat.atStopsP).toBe(200_000);
    expect(data.heat.openRiskP).toBe(data.gapHeat.atStopsP);
    expect(data.gapHeat.stoplessRows).toBe(1);
    const risk = (await import("@/app/(app)/risk/page")).default as () => unknown;
    expect(flat((await risk())).join("")).toContain(GAP_HEAT_COPY.pair(inr(200_000 / 100), inr(data.gapHeat.ifGapP! / 100)));
  });

  it("seam 3: no stop anywhere → A null AND openRiskP null (unmeasured, never ₹0); /risk prints no card", async () => {
    run("UPDATE trades SET sl_planned = NULL, trailing_sl = NULL WHERE id IN (?, ?)", OPT, SHORT);
    try {
      const live = await import("@/components/live/load-desk");
      const data = (await live.loadLiveDesk({ pro: true })) as unknown as { heat: { openRiskP: number | null }; gapHeat: { atStopsP: number | null } };
      expect([data.gapHeat.atStopsP, data.heat.openRiskP]).toEqual([null, null]);
      const risk = (await import("@/app/(app)/risk/page")).default as () => unknown;
      expect(flat((await risk())).join("")).not.toContain("if they gap");
    } finally {
      run("UPDATE trades SET sl_planned = 100 WHERE id = ?", OPT);
      run("UPDATE trades SET sl_planned = 1350 WHERE id = ?", SHORT);
    }
  });

  // SEAM DEFECT (recorded): W0 B4b made lib/analytics/exposure.ts:285 read a staged ladder with NO stopped tranche as
  // UNMEASURED (openRiskAmt null). /risk hands B-MKT's gapHeat the POSITION-level stop instead
  // (app/risk/page.tsx:394 `i.trailingSl ?? i.originalSl`), so on the same page the exposure engine says "no open
  // risk measured" while the gap card prints "₹1,000.00 at stops" for the same row. Right: the gap triple reads the
  // row's stop by the exposure engine's rule (tranches when staged), or both say unmeasured.
  it("seam 3: a staged ladder with a position stop but no tranche stop is unmeasured on BOTH /risk figures", async () => {
    const { computeExposure } = await import("@/lib/analytics/exposure");
    run("UPDATE trades SET sl_planned = NULL, trailing_sl = NULL WHERE id IN (?, ?)", OPT, SHORT);
    const stg = t.db
      .insert(t.schema.trades)
      .values(tradeRow({ accountId: 1, bucket: "equity", symbol: "STGW2", tradingsymbol: "STGW2", buyQty: 100, avgBuyPrice: 150, closingPrice: 150, slPlanned: 140, isOpen: true, staged: true, buyDate: plusDays(-5) }))
      .returning({ id: t.schema.trades.id })
      .get().id;
    t.db.insert(t.schema.tradeLegs).values([
      { tradeId: stg, kind: "entry", seq: 1, tradeDate: plusDays(-5), qty: 50, price: 100, chargesTotal: 0, netPnl: 0 },
      { tradeId: stg, kind: "entry", seq: 2, tradeDate: plusDays(-4), qty: 50, price: 200, chargesTotal: 0, netPnl: 0 },
    ] as never).run();
    try {
      const risk = (await import("@/app/(app)/risk/page")).default as () => unknown;
      const tree = (await risk());
      const inputs = collectProps(tree, "inputs")[0] as Parameters<typeof computeExposure>[0];
      const e = computeExposure(inputs, 2_000_000);
      expect(e.positions.find((p) => p.id === stg)!.openRiskAmt).toBeNull(); // W0 B4b: unmeasured
      expect(flat(tree).join("")).not.toContain(" at stops · "); // B-MKT's card must agree: nothing measured
    } finally {
      run("DELETE FROM trade_legs WHERE trade_id = ?", stg);
      run("DELETE FROM trades WHERE id = ?", stg);
      run("UPDATE trades SET sl_planned = 100 WHERE id = ?", OPT);
      run("UPDATE trades SET sl_planned = 1350 WHERE id = ?", SHORT);
    }
  }); // default timeout: measured 35 ms locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine) — x15 still clears the default

  // Fix lane D2, the measured half: tranche 1 (50 @ 100, stop 90) stopped, tranche 2 (50 @ 200) not. The card reads the
  // stopped tranche at its OWN fill (release-audit FX-MKT, D7 — supersedes fix lane D2's weighted-entry note):
  // A = 50 × (100 − 90) = ₹500 (no gap series → B = A, lower bound); the unstopped 50 joins the stopless figure as
  // ONE row (50 × mark 150 = ₹7,500). The position-level stop (140) is never read: it would print 100 × 10 = ₹1,000.
  it("seam 3: a partly stopped ladder → A from the stopped tranche only; the unstopped remainder is one stopless row", async () => {
    const { GAP_HEAT_COPY } = await import("@/components/live/desk-copy");
    const { inr } = await import("@/lib/format");
    run("UPDATE trades SET sl_planned = NULL, trailing_sl = NULL WHERE id IN (?, ?)", OPT, SHORT);
    const stg = t.db
      .insert(t.schema.trades)
      .values(tradeRow({ accountId: 1, bucket: "equity", symbol: "STGW3", tradingsymbol: "STGW3", buyQty: 100, avgBuyPrice: 150, closingPrice: 150, slPlanned: 140, isOpen: true, staged: true, buyDate: plusDays(-5) }))
      .returning({ id: t.schema.trades.id })
      .get().id;
    t.db.insert(t.schema.tradeLegs).values([
      { tradeId: stg, kind: "entry", seq: 1, tradeDate: plusDays(-5), qty: 50, price: 100, slPlanned: 90, chargesTotal: 0, netPnl: 0 },
      { tradeId: stg, kind: "entry", seq: 2, tradeDate: plusDays(-4), qty: 50, price: 200, chargesTotal: 0, netPnl: 0 },
    ] as never).run();
    try {
      const text = flat((await ((await import("@/app/(app)/risk/page")).default as () => unknown)())).join("");
      expect(text).toContain(GAP_HEAT_COPY.pair(inr(500), inr(500)));
      // OPT 75 × 160 + SHORT 10 × 1300 + TCS 5 × 3000 + the ladder's unstopped 50 × 150 = ₹47,500 over 4 rows.
      expect(text).toContain(GAP_HEAT_COPY.stopless(inr(47_500), 4));
    } finally {
      run("DELETE FROM trade_legs WHERE trade_id = ?", stg);
      run("DELETE FROM trades WHERE id = ?", stg);
      run("UPDATE trades SET sl_planned = 100 WHERE id = ?", OPT);
      run("UPDATE trades SET sl_planned = 1350 WHERE id = ?", SHORT);
    }
  }); // default timeout: measured 44 ms locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine) — x15 still clears the default

  // SEAM DEFECT (recorded, PRE-W2 formula, now fed B-MKT's contract mark): app/reports/performance/page.tsx:185-194
  // takes open qty as `max(buyQty − sellQty, 0) || buyQty` and unrealised as `(px − avgBuyPrice) × qty`, so a
  // sell-to-open option contributes 0 to the terminal value (and XIRR) whatever its stored mark, while /risk prices
  // it at that mark. Right: side-aware qty and (avgSell − mark) × qty for a short, as /risk and the desk do.
  it("seam 2: a SHORT option with a stored mark adds (avgSell − mark) × qty to /performance's terminal value", async () => {
    const SHORT_OPT = 958;
    t.db
      .insert(t.schema.trades)
      .values(tradeRow({ id: SHORT_OPT, accountId: 1, bucket: "active", segment: "index_option", instrumentType: "option", exchange: "NSE", symbol: "NIFTY", tradingsymbol: "NIFTY26DEC23500PE", optionType: "PE", strike: 23500, expiry: EXP, side: "short", buyQty: 0, sellQty: 75, avgSellPrice: 90, avgBuyPrice: 0, closingPrice: 85, isOpen: true, sellDate: plusDays(-3), buyDate: null }))
      .run();
    run(
      "INSERT INTO fo_contract_marks (trad_dt,tckr_symb,instr,xpry_dt,actl_xpry_dt,strike_paise,optn_tp,cls_pric,sttlm_pric,ttl_tradg_vol,source_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      plusDays(-1), "NIFTY", "IDO", EXP, EXP, 2350000, "PE", 70, 70, 900, "seed",
    );
    try {
      const risk = (await import("@/app/(app)/risk/page")).default as () => unknown;
      const perf = (await import("@/app/(app)/reports/performance/page")).default as () => unknown;
      const inputs = collectProps((await risk()), "inputs")[0] as Array<{ id: number; mtm: number }>;
      expect(inputs.find((p) => p.id === SHORT_OPT)!.mtm).toBe(70);
      const m = flat((await perf())).join("").match(/starting capital \(₹([\d,]+)\)[\s\S]*?over ₹([\d,]+) terminal value/)!;
      const num = (s: string) => Number(s.replace(/,/g, ""));
      expect(num(m[2]) - num(m[1])).toBe(500 + (MARK - 120) * 75 + (90 - 70) * 75);
    } finally {
      run("DELETE FROM trades WHERE id = ?", SHORT_OPT);
      run("DELETE FROM fo_contract_marks WHERE optn_tp = 'PE'");
    }
  }); // default timeout: measured 50 ms locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine) — x15 still clears the default

  it("seam 3: an EXPIRED trial (real licence) → no gapHeat key on the desk wire, no gap card on /risk", async () => {
    const { getEntitlement } = await import("@/lib/queries/license");
    const live = await import("@/components/live/load-desk");
    expired();
    try {
      const pro = getEntitlement().pro;
      expect(pro).toBe(false);
      expect(JSON.stringify(await live.loadLiveDesk({ pro }))).not.toContain("gapHeat");
      const risk = (await import("@/app/(app)/risk/page")).default as () => unknown;
      expect(flat((await risk())).join("")).not.toContain("if they gap");
    } finally {
      proNow();
    }
  });
});

// ─── Seam 6: B-INSIGHT why[] → B-TICKET panel keyed by trade id ─────────────
describe("seam 6 — after the panel's client re-sort each why chip stays on its own trade", () => {
  afterAll(() => run("DELETE FROM trades"));
  it("the rendered chip after each trade's symbol is rankReviewQueue's chip for THAT trade", async () => {
    run("DELETE FROM trades");
    // Rank order (by |net| vs median) differs from a STORED newest-close sort (the default keeps rank order).
    const rows = [
      { id: 701, symbol: "RQA", netPnl: -40_000, sellDate: "2026-11-02" },
      { id: 702, symbol: "RQB", netPnl: 200, sellDate: "2026-12-05" },
      { id: 703, symbol: "RQC", netPnl: -300, sellDate: "2026-12-04" },
      { id: 704, symbol: "RQD", netPnl: 9_000, sellDate: "2026-11-20" },
      { id: 705, symbol: "RQE", netPnl: 250, sellDate: "2026-12-06" },
    ];
    t.db
      .insert(t.schema.trades)
      .values(rows.map((r) => tradeRow({ id: r.id, accountId: 1, symbol: r.symbol, tradingsymbol: r.symbol, buyDate: r.sellDate, sellDate: r.sellDate, buyQty: 1, sellQty: 1, avgBuyPrice: 1000, avgSellPrice: 1000 + r.netPnl, netPnl: r.netPnl, isOpen: false })))
      .run();
    const { getReviewQueue } = await import("@/lib/queries/review");
    const { rankReviewQueue } = await import("@/lib/analytics/review-order");
    const { ReviewQueuePanel } = await import("@/components/review/review-queue-panel");
    const queue = getReviewQueue();
    const expected = new Map(rankReviewQueue(rows).map((r) => [r.id, r.why]));
    storedPrefs.review = JSON.stringify({ v: 1, sort: "recent" });
    const html = renderToStaticMarkup(
      createElement(ReviewQueuePanel, { rows: queue.rows, total: queue.total, limit: queue.limit, why: queue.why, reviewed: [], reviewedTotal: 0, reviewedLimit: 10, playbooks: [], weekStart: "2026-12-07", weekEnd: "2026-12-13", aggregateView: false }),
    );
    // Panel order really differs from the server's (the seam only matters when it does).
    const panelOrder = rows.map((r) => [r.id, html.indexOf(`>${r.symbol}<`)] as const).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    storedPrefs.review = null;
    expect(panelOrder).not.toEqual(queue.rows.map((r) => r.id));
    for (const r of rows) {
      const at = html.indexOf(`>${r.symbol}<`);
      expect(at).toBeGreaterThan(-1);
      const chip = html.slice(at).match(/data-testid="queue-why"[^>]*>([^<]*)</)?.[1]?.replace(/&#x27;/g, "'");
      expect([r.symbol, chip]).toEqual([r.symbol, expected.get(r.id)]);
    }
  });

  it("FX-UI-a UB-F3: with no stored choice the panel keeps the server's ranked order", async () => {
    run("DELETE FROM trades");
    const rows = [
      { id: 711, symbol: "RQF", netPnl: -40_000, sellDate: "2026-11-02" },
      { id: 712, symbol: "RQG", netPnl: 200, sellDate: "2026-12-05" },
      { id: 713, symbol: "RQH", netPnl: -300, sellDate: "2026-12-04" },
      { id: 714, symbol: "RQI", netPnl: 9_000, sellDate: "2026-11-20" },
      { id: 715, symbol: "RQJ", netPnl: 250, sellDate: "2026-12-06" },
    ];
    t.db
      .insert(t.schema.trades)
      .values(rows.map((r) => tradeRow({ id: r.id, accountId: 1, symbol: r.symbol, tradingsymbol: r.symbol, buyDate: r.sellDate, sellDate: r.sellDate, buyQty: 1, sellQty: 1, avgBuyPrice: 1000, avgSellPrice: 1000 + r.netPnl, netPnl: r.netPnl, isOpen: false })))
      .run();
    const { getReviewQueue } = await import("@/lib/queries/review");
    const { ReviewQueuePanel } = await import("@/components/review/review-queue-panel");
    const queue = getReviewQueue();
    storedPrefs.review = null;
    const html = renderToStaticMarkup(
      createElement(ReviewQueuePanel, { rows: queue.rows, total: queue.total, limit: queue.limit, why: queue.why, reviewed: [], reviewedTotal: 0, reviewedLimit: 10, playbooks: [], weekStart: "2026-12-07", weekEnd: "2026-12-13", aggregateView: false }),
    );
    const panelOrder = rows.map((r) => [r.id, html.indexOf(`>${r.symbol}<`)] as const).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    // The server's order is NOT date order here, so equality proves no client re-sort ran.
    expect(queue.rows.map((r) => r.id)).not.toEqual([715, 712, 713, 714, 711]);
    expect(panelOrder).toEqual(queue.rows.map((r) => r.id));
  });
});

// ─── Seam 7: B-MKT upload → fo_ban_days → W0 /surveillance ──────────────────
describe("seam 7 — an uploaded NIL day reads 'none' on /surveillance; a missing day reads unknown (IST boundary)", () => {
  afterAll(() => vi.useRealTimers());
  const post = async (text: string, fileName: string) => {
    const { POST } = await import("@/app/api/restrictions/route");
    return POST(new Request("http://x/api/restrictions", { method: "POST", body: JSON.stringify({ action: "file", text, fileName }) }));
  };
  const page = async () => flat((await ((await import("@/app/(app)/surveillance/page")).default as () => unknown)())).join("");

  it("NIL upload for 08-DEC-2026 → NIL on 8 Dec (to 23:59 IST); 00:30 IST 9 Dec → unknown; a truncated file is refused and writes nothing", async () => {
    const res = await post("Securities in Ban For Trade Date 08-DEC-2026: NIL\n", "fo_secban_08122026.csv");
    expect(res.status).toBe(200);
    const bad = await post("Securities in Ban For Trade Date 09-DEC-2026:\n", "fo_secban_09122026.csv");
    expect(bad.status).toBe(400);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-08T18:20:00Z")); // 23:50 IST, 8 Dec
    expect(await page()).toContain("F&O ban list for 2026-12-08: NSE states NIL — nothing in ban.");
    vi.setSystemTime(new Date("2026-12-08T19:00:00Z")); // 00:30 IST, 9 Dec
    const text = await page();
    expect(text).toContain("F&O ban list for 2026-12-09: unknown");
    expect(text).not.toContain("2026-12-09: NSE states NIL");
  });
});
