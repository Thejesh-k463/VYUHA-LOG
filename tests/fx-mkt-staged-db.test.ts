import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 release-audit fix lane FX-MKT, item 1 — the REAL wiring (design review
 * D7: K1/K2, MA-F3): `loadLiveDesk` and the /risk page, on one book, against a
 * temp DB. The pure halves are pinned in tests/fx-mkt-staged.test.ts; this file
 * proves the loaders hand them the tranches and the mark the way the rule says.
 *
 * Book: STGX, a staged ladder (100 @ ₹100 stop ₹95 → ₹500 at risk; 100 @ ₹110
 * stop ₹113 → trailed past its fill, −₹300 locked in; 50 @ ₹120 no stop), closing
 * price ₹115; UNM, an unstaged 10 @ ₹100 stop ₹90 with NO mark and no close, 25
 * stored sessions each gapping −20 %.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

let t: TempDb;
const run = (s: string, ...a: unknown[]) => t.sqlite.prepare(s).run(...a);
function flat(n: unknown, out: string[] = []): string[] {
  if (n == null || typeof n === "boolean") return out;
  if (typeof n === "string" || typeof n === "number") return (out.push(String(n)), out);
  if (Array.isArray(n)) return (n.forEach((x) => flat(x, out)), out);
  const p = (n as { props?: Record<string, unknown> }).props;
  if (p) flat(p.children, out);
  return out;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (n: number) => iso(new Date(Date.now() + n * 86400000));
let STGX = 0;
let UNM = 0;

beforeAll(async () => {
  t = await openTempDb("fx-mkt-staged-db", { seed: true });
  // "My typed marks" (the manual feed): the desk quotes mtm_prices only, so UNM —
  // no stored mark, no close — has NO mark there (MA-F3's case). Under the default
  // EOD feed the desk would quote price_history's last close instead (recorded).
  run("UPDATE settings SET selected_account_id = 1, trial_started_at = ?, license_key = NULL, live_feed_provider = 'manual'", new Date().toISOString());
  STGX = t.db
    .insert(t.schema.trades)
    .values(tradeRow({ accountId: 1, bucket: "equity", symbol: "STGX", tradingsymbol: "STGX", buyQty: 250, avgBuyPrice: 108, closingPrice: 115, slPlanned: 95, isOpen: true, staged: true, buyDate: plusDays(-5) }))
    .returning({ id: t.schema.trades.id })
    .get().id;
  t.db.insert(t.schema.tradeLegs).values([
    { tradeId: STGX, kind: "entry", seq: 1, tradeDate: plusDays(-5), qty: 100, price: 100, slPlanned: 95, chargesTotal: 0, netPnl: 0 },
    { tradeId: STGX, kind: "entry", seq: 2, tradeDate: plusDays(-4), qty: 100, price: 110, slPlanned: 113, chargesTotal: 0, netPnl: 0 },
    { tradeId: STGX, kind: "entry", seq: 3, tradeDate: plusDays(-3), qty: 50, price: 120, chargesTotal: 0, netPnl: 0 },
  ] as never).run();
  UNM = t.db
    .insert(t.schema.trades)
    .values(tradeRow({ accountId: 1, bucket: "equity", symbol: "UNMK", tradingsymbol: "UNMK", buyQty: 10, avgBuyPrice: 100, closingPrice: null, slPlanned: 90, isOpen: true, buyDate: plusDays(-40) }))
    .returning({ id: t.schema.trades.id })
    .get().id;
  const ins = t.sqlite.prepare("INSERT INTO price_history (symbol, date, open, high, low, close, volume) VALUES ('UNMK', ?, 80, 100, 80, 100, 1000)");
  for (let i = 30; i >= 6; i--) ins.run(plusDays(-i));
}, 60_000);
afterAll(() => t?.cleanup());

describe("FX-MKT D7 — the Live Desk loader reads the ladder tranche by tranche", () => {
  it("riskAtStop = Σ stopped tranches (₹500 − ₹300); heat clamps per tranche; the gap triple agrees; lower bound, partial", async () => {
    const live = await import("@/components/live/load-desk");
    const data = (await live.loadLiveDesk({ pro: true })) as unknown as {
      rows: Array<{ id: number; riskAtStopP: number | null; markP: number | null }>;
      heat: { openRiskP: number | null; lockedInProfitP: number; basis: string; partialRows: number; rowsWithoutStop: number };
      gapHeat: { atStopsP: number | null; ifGapP: number | null; stoplessRows: number; notMeasuredRows: number };
    };
    const stg = data.rows.find((r) => r.id === STGX)!;
    expect(stg.riskAtStopP).toBe(20_000); // K2: never (108 − 95) × 250 = ₹3,250
    // ₹500 (STGX tranche 1) + UNM 10 × (100 − 90) = ₹100 → 60,000 paise
    expect(data.heat.openRiskP).toBe(60_000);
    expect(data.heat.lockedInProfitP).toBe(30_000);
    expect(data.heat.basis).toBe("lower-bound");
    expect(data.heat.partialRows).toBe(1);
    expect(data.heat.rowsWithoutStop).toBe(0);
    expect(data.gapHeat.atStopsP).toBe(60_000);
    expect(data.gapHeat.stoplessRows).toBe(1);
    // UNM has no mark on the desk → its gap is not measured (B = A for it).
    expect(data.rows.find((r) => r.id === UNM)!.markP).toBeNull();
    expect(data.gapHeat.ifGapP).toBe(60_000);
  }, 30_000); // measured ~2 s locally (first import of the desk graph)

  it("/risk prints the SAME at-stops and if-they-gap pair (MA-F3: the unmarked row is not measured there either)", async () => {
    const { GAP_HEAT_COPY } = await import("@/components/live/desk-copy");
    const { inr } = await import("@/lib/format");
    const risk = (await import("@/app/(app)/risk/page")).default as () => unknown;
    const text = flat((await risk())).join("");
    expect(text).toContain(GAP_HEAT_COPY.pair(inr(600), inr(600)));
    expect(text).toContain(GAP_HEAT_COPY.lowerBound(3));
  }, 30_000); // measured ~2 s locally (first render of /risk)
});
