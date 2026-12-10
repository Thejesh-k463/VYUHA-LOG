import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash } from "node:crypto";
import { openTempDb, type TempDb } from "./helpers/temp-db";
import {
  loadOracleConsumers,
  seedOracleBook,
  selectOracleAccount,
  ORACLE_A1,
  ORACLE_A2,
  ORACLE_A3,
  ORACLE_FY,
  type OracleBook,
} from "./helpers/oracle-book";
import { brokerTruthStampRows, canonicalJson, comparePacket, packetDigests, packetWorksheets, rowsFrom, type CaPacketModel } from "@/lib/analytics/ca-packet";
import { readFileSync } from "node:fs";
import { NOT_ITEMISED_AFTER_RESTORE } from "@/lib/analytics/audit-diff";
import path from "node:path";

/**
 * v4.9.0 W2 B-TAX (TX-14) — the CA packet: ONE composer (getItrModel), hashes of
 * the pure model (never the XLSX bytes), "changed since" recomputed.
 *
 * Local timing: one temp database for the file (AGENTS.md Testing); the oracle
 * book is seeded once; the hook mirrors tests/seams-v47-c0.test.ts (~3 s local),
 * raised for the Windows runner.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
// The route's Pro gate (the /api/tax-itr predicate). Default: a licensed copy.
const ent = vi.hoisted(() => ({ value: { pro: true, state: "licensed", enforcement: "block" } as { pro: boolean; state: string; enforcement: string } }));
vi.mock("@/lib/queries/license", () => ({ getEntitlement: () => ent.value }));
// The packet ships held (lib/domain/ca-packet-gate.ts, TX-19); these route cases test it switched ON.
// The held behaviour is pinned in tests/ca-packet-gate.test.ts.
vi.mock("@/lib/domain/ca-packet-gate", () => ({ CA_PACKET_ENABLED: true, CA_PACKET_HELD_MESSAGE: "held" }));

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("canonical JSON (pure)", () => {
  it("sorts keys at every depth and renders money at paise", () => {
    expect(canonicalJson({ b: 1, a: { d: 0.1 + 0.2, c: null } })).toBe(canonicalJson({ a: { c: null, d: 0.3 }, b: 1 }));
  });
  it("a blank and a zero hash differently (invariant 6)", () => {
    expect(canonicalJson({ amount: null })).not.toBe(canonicalJson({ amount: 0 }));
  });
  it("a repeated row key is suffixed, never collapsed", () => {
    const rows = rowsFrom([{ k: "x", v: 1 }, { k: "x", v: 2 }], ["k"]);
    expect(rows.map((r) => r.key)).toEqual(["x", "x#2"]);
  });
  it("comparePacket names the changed sheet and row; a different account set reads 'scope changed'", () => {
    const model = (v: number, ids = [1]): CaPacketModel => ({
      personKey: "p", personLabel: "P", accountIds: ids, fy: "2025-26", layoutVersion: 1,
      sheets: [{ name: "S", rows: rowsFrom([{ k: "a", v }, { k: "b", v: 1 }], ["k"]) }, { name: "T", rows: [] }],
    });
    const a = packetDigests(model(1), sha);
    const b = packetDigests(model(2, [1, 2]), sha);
    const c = comparePacket({ ...a, accountIds: [1], layoutVersion: 1 }, { ...b, accountIds: [1, 2], layoutVersion: 1 });
    expect(c.changed).toBe(true);
    expect(c.scopeChanged).toBe(true);
    expect(c.sheetsChanged).toEqual(["S"]);
    expect(c.rowsChanged).toEqual(["S/a"]);
    const same = comparePacket({ ...a, accountIds: [1], layoutVersion: 1 }, { ...packetDigests(model(1), sha), accountIds: [1], layoutVersion: 1 });
    expect(same.changed || same.sheetsChanged.length > 0 || same.rowsChanged.length > 0).toBe(false);
  });
});

describe("Broker Truth stamps (pure)", () => {
  const line = (broker: string, g: number, matched: boolean) => ({
    fy: "2025-26", key: "2025-26", broker, stated: { grossPnl: g }, vyuha: { grossPnl: g - 1 }, delta: { grossPnl: 1 }, matched,
  });
  it("two accounts with a statement each give two lines with their own figures", () => {
    const rows = brokerTruthStampRows(
      [
        { accountId: 1, accountName: "Zerodha", sources: ["Zerodha tax P&L"], fyLines: [line("zerodha", 100, true)] },
        { accountId: 2, accountName: "Dhan", sources: ["Dhan realised P&L"], fyLines: [line("dhan", 50, false)] },
      ],
      "2025-26",
    );
    expect(rows.map((r) => [r.account, r.statedGross])).toEqual([["Zerodha", 100], ["Dhan", 50]]);
    expect(rows.some((r) => r.statedGross === 150)).toBe(false);
  });
  it("an account with no statement stamps blank, never 0", () => {
    const [r] = brokerTruthStampRows([{ accountId: 1, accountName: "A", sources: [], fyLines: [] }], "2025-26");
    expect(r.statedGross).toBeNull();
    expect(r.stamp).toMatch(/No broker statement/);
  });
});

let t: TempDb;
let book: OracleBook;
let pkt: typeof import("@/lib/queries/ca-packet");
let taxItr: typeof import("@/lib/queries/tax-itr");

beforeAll(async () => {
  t = await openTempDb("ca-packet", { seed: true });
  await loadOracleConsumers();
  pkt = await import("@/lib/queries/ca-packet");
  taxItr = await import("@/lib/queries/tax-itr");
  book = await seedOracleBook(t);
}, 120_000); // measured 2.0 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

const sheet = (m: CaPacketModel, name: string) => m.sheets.find((s) => s.name === name)!;

describe("the packet over the oracle book", () => {
  it.each([
    ["account 1", ORACLE_A1],
    ["account 2", ORACLE_A2],
    ["account 3", ORACLE_A3],
  ])("%s: the packet's Tax summary IS /reports/tax's FY summary", (_n, id) => {
    selectOracleAccount(t, id);
    const m = pkt.getCaPacketModel(undefined, ORACLE_FY)!;
    expect(m).not.toBeNull();
    const want = taxItr.getFySummaries().filter((s) => s.fy === ORACLE_FY);
    expect(sheet(m, "Tax summary").rows.map((r) => r.cells)).toEqual(want);
    // …and the ITR heads sheet is the page's own pack export for that FY.
    expect(sheet(m, "ITR heads").rows.map((r) => r.cells)).toEqual(
      taxItr.getItrModel().packExportRows.filter((r) => r.fy === ORACLE_FY),
    );
  });

  it("TX-16 assumptions name every bundled snapshot's sha256 and the FY's charge epochs; AIS says it is not stored", async () => {
    selectOracleAccount(t, ORACLE_A1);
    const m = pkt.getCaPacketModel(undefined, ORACLE_FY)!;
    const rows = sheet(m, "Assumptions").rows.map((r) => r.cells);
    const { getMapDigests } = await import("@/lib/queries/atlas");
    for (const d of getMapDigests()) expect(rows.some((r) => r.sha256 === d.sha256)).toBe(true);
    expect(rows.some((r) => r.kind === "Charge rates")).toBe(true);
    expect(rows.filter((r) => r.kind === "Charge rates").every((r) => String(r.asOf) < `${Number(ORACLE_FY.slice(0, 4)) + 1}-04-01`)).toBe(true);
    expect(sheet(m, "AIS").rows[0].cells.note).toMatch(/not stored/);
    expect(sheet(m, "Dividends").rows.map((r) => r.cells.symbol)).toEqual(
      taxItr.getDividendSummaries().filter((d) => d.fy === ORACLE_FY).map((d) => d.symbol),
    );
    expect(m.sheets.map((s) => s.name)).toContain("Set-off alternatives");
  });

  it("the same book generated twice hashes the same", () => {
    selectOracleAccount(t, ORACLE_A1);
    const a = pkt.caPacketDigests(pkt.getCaPacketModel(undefined, ORACLE_FY)!);
    const b = pkt.caPacketDigests(pkt.getCaPacketModel(undefined, ORACLE_FY)!);
    expect(a).toEqual(b);
    expect(a.cellsSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("a sell-price edit changes the hash and names the per-sale sheet; the stored row holds hashes only", () => {
    selectOracleAccount(t, ORACLE_A1);
    const id = pkt.recordCaPacket(pkt.getCaPacketModel(undefined, ORACLE_FY)!, "test");
    const stored = t.sqlite.prepare("SELECT * FROM ca_packets WHERE id = ?").get(id) as Record<string, unknown>;
    expect(Object.keys(stored).some((k) => k.endsWith("_paise"))).toBe(false);
    expect(pkt.listCaPackets().map((r) => r.id)).toContain(id);
    expect(pkt.caPacketChangedSince(id)!.changed).toBe(false);

    t.sqlite
      .prepare(
        "UPDATE trades SET sell_value_paise = sell_value_paise + 10000, gross_pnl_paise = gross_pnl_paise + 10000, net_pnl_paise = net_pnl_paise + 10000 WHERE id = ?",
      )
      .run(book.ids.a1Sold1);
    try {
      const c = pkt.caPacketChangedSince(id)!;
      expect(c.changed).toBe(true);
      expect(c.scopeChanged).toBe(false);
      expect(c.sheetsChanged).toContain("Per-sale rows");
      expect(c.sheetsChanged).toContain("Tax summary");
      expect(c.rowsChanged.some((k) => k.startsWith("Per-sale rows/"))).toBe(true);
    } finally {
      t.sqlite
        .prepare(
          "UPDATE trades SET sell_value_paise = sell_value_paise - 10000, gross_pnl_paise = gross_pnl_paise - 10000, net_pnl_paise = net_pnl_paise - 10000 WHERE id = ?",
        )
        .run(book.ids.a1Sold1);
    }
    expect(pkt.caPacketChangedSince(id)!.changed).toBe(false);
  });

  it("Broker Truth: one stamp per account of the person, never one summed line", () => {
    selectOracleAccount(t, ORACLE_A1);
    const m = pkt.getCaPacketModel(undefined, ORACLE_FY)!;
    const rows = sheet(m, "Broker Truth").rows;
    expect(m.accountIds.length).toBeGreaterThan(1);
    expect(new Set(rows.map((r) => r.cells.account)).size).toBe(m.accountIds.length);
    expect(JSON.stringify(rows)).not.toMatch(/verified/i);
  });

  it("a short closed across the year end files in its CLOSING leg's FY on every sheet (taxByFy's rule)", async () => {
    selectOracleAccount(t, ORACLE_A1);
    const { tradeRow } = await import("./helpers/temp-db");
    const [row] = t.db
      .insert(t.schema.trades)
      .values(tradeRow({
        accountId: ORACLE_A1, segment: "stock_option", instrumentType: "option", symbol: "XSHORTFY", tradingsymbol: "XSHORTFY",
        side: "short", sellDate: "2025-03-25", buyDate: "2025-04-05", buyQty: 10, sellQty: 10,
        buyValue: 1000, sellValue: 1500, grossPnl: 500, netPnl: 480, chargesTotal: 20, isOpen: false,
      }) as never)
      .returning({ id: t.schema.trades.id })
      .all();
    try {
      const now = pkt.getCaPacketModel(undefined, ORACLE_FY)!;
      const prev = pkt.getCaPacketModel(undefined, "2024-25")!;
      expect(sheet(now, "Per-sale rows").rows.some((r) => r.cells.scrip === "XSHORTFY")).toBe(true);
      expect(sheet(prev, "Per-sale rows").rows.some((r) => r.cells.scrip === "XSHORTFY")).toBe(false);
      expect(sheet(prev, "Tax summary").rows).toEqual([]);
    } finally {
      t.sqlite.prepare("DELETE FROM trades WHERE id = ?").run(row.id);
    }
  });

  it("TX-13 over a real book: a pre-2018 and a post-2018 long-term sale give a Schedule 112A that validates and ties to the Tax summary", async () => {
    selectOracleAccount(t, ORACLE_A1);
    const { tradeRow } = await import("./helpers/temp-db");
    const ins = (over: Record<string, unknown>) =>
      t.db.insert(t.schema.trades).values(tradeRow({ accountId: ORACLE_A1, segment: "eq_delivery", instrumentType: "equity", isOpen: false, ...over }) as never)
        .returning({ id: t.schema.trades.id }).all()[0].id;
    const ids = [
      // FMV 800/share x 10 = 8,000 > cost 5,000, < sale 12,000 -> cost of acquisition 8,000.
      ins({ symbol: "INFY", tradingsymbol: "INFY", isin: "INE009A01021", buyDate: "2017-06-01", sellDate: "2025-07-01", buyQty: 10, sellQty: 10,
        buyValue: 5000, sellValue: 12000, grossPnl: 7000, netPnl: 6970, chargesTotal: 30, sttCtt: 12, fmv31Jan2018: 800, avgBuyPrice: 500 }),
      ins({ symbol: "RELIANCE", tradingsymbol: "RELIANCE", isin: "INE002A01018", buyDate: "2023-01-10", sellDate: "2025-08-01", buyQty: 10, sellQty: 10,
        buyValue: 20000, sellValue: 30000, grossPnl: 10000, netPnl: 9930, chargesTotal: 70, sttCtt: 30, avgBuyPrice: 2000 }),
    ];
    try {
      const p = pkt.getItrPrefill(undefined, ORACLE_FY)!;
      const f = p.fragments.find((x) => x.definition === "Schedule112A");
      expect(f, JSON.stringify(p.omitted[0])).toBeDefined();
      const Ajv = (await import("ajv")).default;
      const ajv = new Ajv({ schemaId: "id", meta: false });
      ajv.addMetaSchema(JSON.parse(readFileSync(path.join(process.cwd(), "node_modules/ajv/lib/refs/json-schema-draft-04.json"), "utf8")));
      ajv.addSchema(JSON.parse(readFileSync(path.join(process.cwd(), "tests/fixtures/itr/ITR-3_2026_Main_V1.1.json"), "utf8")), "itr3");
      const v = ajv.getSchema("itr3#/definitions/Schedule112A")!;
      expect(v(f!.value), JSON.stringify(v.errors)).toBe(true);
      // Σ col 14 ties to the SET-OFF ENGINE's s.112A gross (aggregateTradesByFy over classifyGain,
      // grandfathered) within the per-row rounding. Since v4.9.0 W2 taxByFy grandfathers by the same
      // rule (lib/analytics/tax.ts, fmv31Jan2018; tests/tax-summary-grandfather.test.ts), so the two agree.
      const engine = taxItr.getItrModel().byFy.find((x) => x.fy === ORACLE_FY)!;
      expect(Math.abs((f!.value.Balance112A as number) - engine.ltcg112A)).toBeLessThanOrEqual(2 * 2);
      const be = (f!.value.Schedule112ADtls as Record<string, unknown>[]).find((d) => d.ISINCode === "INE009A01021")!;
      expect(be).toMatchObject({ ShareOnOrBefore: "BE", TotFairMktValueCapAst: 8000, CostAcqWithoutIndx: 8000, FairMktValuePerShareunit: 800 });
    } finally {
      for (const id of ids) t.sqlite.prepare("DELETE FROM trades WHERE id = ?").run(id);
    }
  }, 30_000); // measured 0.4 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower

  it("another person cannot compare person 1's packet", () => {
    selectOracleAccount(t, ORACLE_A1);
    const id = pkt.recordCaPacket(pkt.getCaPacketModel(undefined, ORACLE_FY)!, null);
    selectOracleAccount(t, ORACLE_A3);
    expect(pkt.caPacketChangedSince(id)).toBeNull();
  });

  it("the XLSX worksheets state the model cell for cell (Tax summary == /reports/tax)", () => {
    selectOracleAccount(t, ORACLE_A1);
    const m = pkt.getCaPacketModel(undefined, ORACLE_FY)!;
    const ws = packetWorksheets(m, { generatedAt: "x", appVersion: null, cellsSha256: "h", accountNames: pkt.accountNamesOf(m.accountIds) }, []);
    const tax = ws.find((w) => w.name === "Tax summary")!;
    const [summary] = taxItr.getFySummaries().filter((s) => s.fy === ORACLE_FY);
    const header = tax.aoa[0] as string[];
    expect(Object.fromEntries(header.map((h, i) => [h, tax.aoa[1][i]]))).toEqual(summary);
    expect(ws.map((w) => w.name)).toEqual(["Packet", ...m.sheets.map((s) => s.name)]);
  });

  it("POST /api/ca-packet records hashes and returns the sheets + prefill; GET lists it unchanged", async () => {
    selectOracleAccount(t, ORACLE_A1);
    const route = await import("@/app/api/ca-packet/route");
    const before = (t.sqlite.prepare("SELECT count(*) AS n FROM ca_packets").get() as { n: number }).n;
    const res = await route.POST(new Request("http://x/api/ca-packet", { method: "POST", body: JSON.stringify({ fy: ORACLE_FY }) }));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.model.fy).toBe(ORACLE_FY);
    expect(json.prefill.gate.ok).toBe(true);
    expect(json.prefill.omitted.map((o: { definition: string }) => o.definition)).toContain("Schedule112A");
    expect((t.sqlite.prepare("SELECT count(*) AS n FROM ca_packets").get() as { n: number }).n).toBe(before + 1);
    const list = await (await route.GET(new Request(`http://x/api/ca-packet?fy=${ORACLE_FY}`))).json();
    expect(list.packets.map((p: { id: number }) => p.id)).toContain(json.id);
    expect("change" in list.packets[0], "the list rebuilds no model").toBe(false);
    const one = await (await route.GET(new Request(`http://x/api/ca-packet?id=${json.id}`))).json();
    expect(one.change.changed).toBe(false);
    selectOracleAccount(t, ORACLE_A3);
    expect((await route.GET(new Request(`http://x/api/ca-packet?id=${json.id}`))).status, "another person's packet").toBe(404);
    selectOracleAccount(t, ORACLE_A1);
    const bad = await route.POST(new Request("http://x/api/ca-packet", { method: "POST", body: JSON.stringify({ fy: "2025" }) }));
    expect(bad.status).toBe(400);
  });

  it("a blocked copy is refused on both handlers (no side door around <ProGate>)", async () => {
    selectOracleAccount(t, ORACLE_A1);
    const route = await import("@/app/api/ca-packet/route");
    ent.value = { pro: false, state: "unlicensed", enforcement: "block" };
    try {
      const post = await route.POST(new Request("http://x/api/ca-packet", { method: "POST", body: JSON.stringify({ fy: ORACLE_FY }) }));
      const get = await route.GET(new Request("http://x/api/ca-packet"));
      expect([post.status, get.status]).toEqual([403, 403]);
    } finally {
      ent.value = { pro: true, state: "licensed", enforcement: "block" };
    }
  });

  it("the workbook builds in node from the worksheets (xlsx): every sheet, every cell", async () => {
    selectOracleAccount(t, ORACLE_A1);
    const m = pkt.getCaPacketModel(undefined, ORACLE_FY)!;
    const ws = packetWorksheets(m, { generatedAt: "2026-12-10 00:00:00", appVersion: "t", cellsSha256: "h", accountNames: pkt.accountNamesOf(m.accountIds) }, [{ definition: "X", reason: "r" }]);
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    for (const w of ws) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(w.aoa), w.name);
    const back = XLSX.read(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), { type: "buffer" });
    expect(back.SheetNames).toEqual(ws.map((w) => w.name));
    const tax = XLSX.utils.sheet_to_json<Record<string, unknown>>(back.Sheets["Tax summary"]);
    expect(tax).toEqual(taxItr.getFySummaries().filter((x) => x.fy === ORACLE_FY));
  });

  it("/reports/itr's list rebuilds no model: stored columns only, the change comes on demand", () => {
    selectOracleAccount(t, ORACLE_A1);
    pkt.recordCaPacket(pkt.getCaPacketModel(undefined, ORACLE_FY)!, null);
    const items = pkt.caPacketListItems();
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(Object.keys(i).sort()).toEqual(["cellsSha256", "fy", "generatedAt", "id"]);
    expect(pkt.caPacketChange(items[0].id)!.changed).toBe(false);
  });

  it("the packet UI is a client fetch to the route, importing nothing server-only", () => {
    const src = readFileSync(path.join(process.cwd(), "components/reports/itr-export.tsx"), "utf8");
    expect(src).toMatch(/^"use client";/m);
    expect(src).toMatch(/fetch\("\/api\/ca-packet"/);
    expect(src).toMatch(/router\.refresh\(\)/);
    expect(src).not.toMatch(/["']use server["']/);
    expect(src).not.toMatch(/^import (?!type )[^;]*from "@\/lib\/(queries|db)\//m);
  });

  it("after a backup restore the packet RECOMPUTES (changed) and the changes are not itemised", async () => {
    selectOracleAccount(t, ORACLE_A1);
    const id = pkt.recordCaPacket(pkt.getCaPacketModel(undefined, ORACLE_FY)!, null);
    const bump = (d: number) =>
      t.sqlite.prepare("UPDATE trades SET sell_value_paise = sell_value_paise + ?, gross_pnl_paise = gross_pnl_paise + ?, net_pnl_paise = net_pnl_paise + ? WHERE id = ?").run(d, d, d, book.ids.a1Sold1);
    const { recordAudit } = await import("@/lib/audit");
    bump(5000);
    // The entry app/api/backup/route.ts writes after a restore (source "backup").
    recordAudit({ entity: "settings", action: "update", summary: "restored from backup — 12 rows", source: "backup" });
    try {
      const c = pkt.caPacketChangedSince(id)!;
      expect(c.packet.auditHighWaterId, "the book wrote audit entries, so the mark is set").not.toBeNull();
      expect(c.changed).toBe(true);
      expect(c.explanation).toEqual({ itemised: false, reason: NOT_ITEMISED_AFTER_RESTORE, entries: [] });
      // An OLDER backup's audit log ends below the packet's mark: not itemised either.
      t.sqlite.prepare("DELETE FROM audit_log WHERE id >= ?").run(c.packet.auditHighWaterId ?? 0);
      expect(pkt.caPacketChangedSince(id)!.explanation.itemised).toBe(false);
    } finally {
      bump(-5000);
    }
  });

  it("a packet of person 1 is not listed for person 2", () => {
    selectOracleAccount(t, ORACLE_A1);
    const id = pkt.recordCaPacket(pkt.getCaPacketModel(undefined, ORACLE_FY)!, null);
    selectOracleAccount(t, ORACLE_A3);
    expect(pkt.listCaPackets().map((r) => r.id)).not.toContain(id);
  });
});
