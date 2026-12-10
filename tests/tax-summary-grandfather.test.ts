import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W2 B-TAX box 3 — MONEY DEFECT: /reports/tax's FY summary stated a
 * pre-2018 lot's LTCG WITHOUT the 31-Jan-2018 FMV (s.55(2)(ac)).
 *
 * Root cause (writer/reader pair): the WRITER `getTaxBase` (lib/queries/tax-itr.ts)
 * built `taxRows` with no `fmv31Jan2018`, and the READER `taxByFy`
 * (lib/analytics/tax.ts) re-bucketed delivery rows itself with no grandfathering
 * — while `cgTrades` → `classifyGain` → `aggregateTradesByFy` (the set-off
 * engine, the ITR page, the CA packet's Schedule 112A) did apply it. One lot,
 * two LTCG figures for one FY.
 *
 * The lot: bought 2017-06-01 for 5,000 (10 shares), FMV 800/share on
 * 31-01-2018 (8,000), sold 2025-07-01 for 12,000, net 6,970 after 30 of
 * charges of which 12 STT. Grandfathered cost 8,000 -> taxable LTCG
 * 6,970 - 3,000 + 12 = 3,982 (ungrandfathered: 6,982).
 *
 * One temp database for the file; local `it`s well under 300 ms.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const FY = "2025-26";
let t: TempDb;
let taxItr: typeof import("@/lib/queries/tax-itr");
let pkt: typeof import("@/lib/queries/ca-packet");

beforeAll(async () => {
  t = await openTempDb("tax-summary-grandfather", { seed: true });
  taxItr = await import("@/lib/queries/tax-itr");
  pkt = await import("@/lib/queries/ca-packet");
  t.db.insert(t.schema.trades).values(tradeRow({
    accountId: 1, segment: "eq_delivery", instrumentType: "equity", isOpen: false,
    symbol: "INFY", tradingsymbol: "INFY", isin: "INE009A01021",
    buyDate: "2017-06-01", sellDate: "2025-07-01", buyQty: 10, sellQty: 10, avgBuyPrice: 500,
    buyValue: 5000, sellValue: 12000, grossPnl: 7000, netPnl: 6970, chargesTotal: 30, sttCtt: 12,
    fmv31Jan2018: 800,
  }) as never).run();
}, 60_000); // measured 1.1 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

describe("a pre-2018 lot states ONE LTCG on every tax surface", () => {
  it("the FY summary (taxByFy / getFySummaries) applies the 31-Jan-2018 FMV: 3,982", () => {
    const [s] = taxItr.getFySummaries().filter((x) => x.fy === FY);
    expect(s.ltcg112A).toBe(3982);
  });

  it("…and equals the set-off engine, the ITR pack and the CA packet's Schedule 112A", () => {
    const m = taxItr.getItrModel();
    const [s] = taxItr.getFySummaries().filter((x) => x.fy === FY);
    expect(m.byFy.find((x) => x.fy === FY)!.ltcg112A).toBe(s.ltcg112A);
    expect(m.packs.find((p) => p.fy === FY)!.capitalGains.ltcg112A).toBe(s.ltcg112A);
    const f = pkt.getItrPrefill(undefined, FY)!.fragments.find((x) => x.definition === "Schedule112A")!;
    expect(f.value.Balance112A).toBe(s.ltcg112A);
    // …and the CA packet's own sheets state the same 3,982.
    const model = pkt.getCaPacketModel(undefined, FY)!;
    const cell = (sheet: string) => model.sheets.find((x) => x.name === sheet)!.rows;
    expect(cell("Tax summary")[0].cells.ltcg112A).toBe(3982);
    expect(cell("ITR heads").find((r) => r.cells.head === "Capital gains — LTCG (s.112A)")!.cells.net).toBe(3982);
  });
});
