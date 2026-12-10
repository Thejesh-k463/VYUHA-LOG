// v4.9.0 fix lane FX-UI-b, D5 / UB-F1 — getPortfolioState is SIDE-AWARE, read
// through the real query layer (one temp DB for the file):
//   - tradesToday counts positions OPENED today (entryDateOf — a short opens on
//     its sale), never one merely CLOSED today;
//   - realisedLossToday sums the realised rows (getRealisedRows, "average")
//     CLOSED today (exitDateOf — a short closes on its buy-back), including a
//     partial exit of a still-open staged ladder;
//   - existingSymbolValue values an open SHORT at |buyQty − sellQty| × its sale
//     price (it used to read qty 0).
// The rulebook strip (getRulebookToday) and the pre-trade check read the SAME
// state, so both are asserted on the same book.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";
import { evaluateLimits } from "@/lib/risk/limits";

const TODAY = "2026-12-10";
const YDAY = "2026-12-09";

let t: TempDb;
let limits: typeof import("@/lib/queries/limits");
let rulebook: typeof import("@/lib/queries/rulebook");

beforeAll(async () => {
  t = await openTempDb("limits-side-aware", { seed: true });
  limits = await import("@/lib/queries/limits");
  rulebook = await import("@/lib/queries/rulebook");
  t.db.update(t.schema.settings).set({ selectedAccountId: 1 }).run();
  t.sqlite.prepare("DELETE FROM risk_config").run();
  t.db.insert(t.schema.riskConfig).values({ scope: "global", key: "", dailyLossStop: 700, maxTradesDay: 1 }).run();

  // (a) a SHORT sold yesterday, covered today at a loss of 500.
  t.db.insert(t.schema.trades).values(tradeRow({
    accountId: 1, symbol: "SHRT", tradingsymbol: "SHRT", side: "short",
    sellQty: 10, avgSellPrice: 100, sellDate: YDAY, buyQty: 10, avgBuyPrice: 150, buyDate: TODAY,
    isOpen: false, netPnl: -500, grossPnl: -500,
  })).run();
  // (b) a LONG bought yesterday, sold today at a loss of 200 — closed today, not entered today.
  t.db.insert(t.schema.trades).values(tradeRow({
    accountId: 1, symbol: "LNG", tradingsymbol: "LNG", side: "long",
    buyQty: 5, avgBuyPrice: 100, buyDate: YDAY, sellQty: 5, avgSellPrice: 60, sellDate: TODAY,
    isOpen: false, netPnl: -200, grossPnl: -200,
  })).run();
  // (c) an OPEN staged long ladder: 10 @ 100 yesterday, 5 sold today @ 90 (a realised loss of 50).
  const ladder = t.db.insert(t.schema.trades).values(tradeRow({
    accountId: 1, symbol: "LADR", tradingsymbol: "LADR", side: "long", staged: true,
    buyQty: 10, avgBuyPrice: 100, buyDate: YDAY, sellQty: 5, avgSellPrice: 90, sellDate: TODAY,
    isOpen: true, netPnl: -50, grossPnl: -50,
  })).returning({ id: t.schema.trades.id }).get().id;
  t.db.insert(t.schema.tradeLegs).values([
    { tradeId: ladder, kind: "entry", seq: 1, tradeDate: YDAY, qty: 10, price: 100 },
    { tradeId: ladder, kind: "exit", seq: 2, tradeDate: TODAY, qty: 5, price: 90 },
  ]).run();
  // (d) an OPEN short entered today: 50 sold @ 200 (₹10,000 deployed).
  t.db.insert(t.schema.trades).values(tradeRow({
    accountId: 1, symbol: "OPSH", tradingsymbol: "OPSH", side: "short",
    sellQty: 50, avgSellPrice: 200, sellDate: TODAY, buyQty: 0, avgBuyPrice: 0,
    isOpen: true, netPnl: 0,
  })).run();
  // Account 2 — never this account's figures.
  t.db.insert(t.schema.accounts).values({ id: 2, name: "Other", isDefault: false }).run();
  t.db.insert(t.schema.trades).values(tradeRow({
    accountId: 2, symbol: "SHRT", tradingsymbol: "SHRT", side: "short",
    sellQty: 10, avgSellPrice: 100, sellDate: YDAY, buyQty: 10, avgBuyPrice: 999, buyDate: TODAY,
    isOpen: false, netPnl: -8990,
  })).run();
}, 30_000); // a migrated temp DB; CI is >15x slower than a dev machine on SQLite-file work
afterAll(() => t?.cleanup());

describe("getPortfolioState — side-aware (UB-F1)", () => {
  it("tradesToday counts positions OPENED today only (the open short), not ones closed today", () => {
    expect(limits.getPortfolioState("", "", TODAY).tradesToday).toBe(1);
  });

  it("realisedLossToday: the short covered today + the long sold today + the ladder's partial exit", () => {
    expect(limits.getPortfolioState("", "", TODAY).realisedLossToday).toBe(750);
  });

  it("existingSymbolValue values an open short at its sale price × open qty", () => {
    expect(limits.getPortfolioState("", "OPSH", TODAY).existingSymbolValue).toBe(10000);
    // the open ladder: 5 still open × the entry side's average price
    expect(limits.getPortfolioState("", "LADR", TODAY).existingSymbolValue).toBe(500);
  });

  it("the pre-trade check on the same book blocks on the daily loss stop and the trades/day limit", () => {
    const state = limits.getPortfolioState("", "OPSH", TODAY);
    const verdict = evaluateLimits(
      { bucket: "", segment: "eq_delivery", symbol: "OPSH", entry: 200, stop: null, qty: 1 },
      limits.resolveRules("", ""),
      state,
    );
    const ids = verdict.checks.filter((c) => c.status === "block").map((c) => c.rule);
    expect(ids).toEqual(expect.arrayContaining(["daily_loss_stop", "max_trades_day"]));
  });
});

describe("getRulebookToday — the strip reads the same side-aware state", () => {
  it("a short covered today at a loss shows the loss and the stop reached", () => {
    const r = rulebook.getRulebookToday(TODAY);
    expect(r.kind).toBe("account");
    if (r.kind !== "account") return;
    const loss = r.rulebook.lines.find((l) => l.key === "risk-daily-loss")!;
    expect(loss.status).toBe("reached");
    expect(loss.now).toContain("750");
    const trades = r.rulebook.lines.find((l) => l.key === "risk-max-trades")!;
    expect(trades).toMatchObject({ now: "1 today", status: "reached" });
  });
});
