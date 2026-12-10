import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W2 FE-04 — the breadth stamp. `refreshAtlasSnapshot` writes
 * atlas_breadth_history (migration 0088) for every session the stored bars
 * produce — incrementally, newest first, at most BREADTH_SESSIONS_PER_REFRESH
 * a refresh — with coverage_ppm = min(SMA50 coverage, net high-low coverage),
 * the REAL coverage (never a weaker fact). The per-trade read is
 * previousTradingDay(entry) → row → classifyRegime under the CURRENT thresholds.
 * RED on HEAD: nothing writes the table and `getTradeBreadth` does not exist.
 * ONE temp database per FILE; lib/db is imported dynamically.
 */

let t: TempDb;
let atlas: typeof import("@/lib/queries/atlas");
let lib: typeof import("@/lib/atlas");

const SYMBOLS = 30;
/** 60 weekday sessions from 2026-09-01 (synthetic bars; the market calendar is read only by the entry lookup). */
const DAYS: string[] = (() => {
  const out: string[] = [];
  const d = new Date("2026-09-01T00:00:00Z");
  while (out.length < 60) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
})();

beforeAll(async () => {
  t = await openTempDb("atlas-breadth-history", { seed: true });
  atlas = await import("@/lib/queries/atlas");
  lib = await import("@/lib/atlas");
  const ins = t.sqlite.prepare(
    "INSERT INTO price_history (symbol, date, open, high, low, close, volume, source) VALUES (?,?,?,?,?,?,?,'bhavcopy')",
  );
  t.sqlite.transaction(() => {
    for (let s = 0; s < SYMBOLS; s++) {
      let px = 100 + s;
      DAYS.forEach((date, i) => {
        px *= 1 + (((s * 31 + i * 17) % 11) - 5) / 400;
        ins.run(`SYM${s}`, date, px, px * 1.01, px * 0.99, px, 1000 + i);
      });
    }
    // A NEW listing with only the last 30 sessions: counted by the high-low
    // (≥ 20 sessions) but not by SMA50 (< 50) — the two coverages DIFFER, so the
    // stored min is a real choice.
    DAYS.slice(-30).forEach((date, i) => ins.run("NEWCO", date, 50 + i, 51 + i, 49 + i, 50 + i, 10));
  })();
  t.db.insert(t.schema.trades).values([tradeRow({ id: 1, accountId: 1, symbol: "SYM1", buyDate: DAYS[55] })]).run();
});
afterAll(() => t?.cleanup());

const rows = () =>
  t.sqlite.prepare("SELECT as_of, above_sma50_ppm a, net_high_low n, coverage_ppm c FROM atlas_breadth_history ORDER BY as_of").all() as Array<{
    as_of: string; a: number | null; n: number | null; c: number | null;
  }>;

describe("refreshAtlasSnapshot writes the breadth history", () => {
  it("incremental: newest 40 first, the rest on the next refresh; values and REAL coverage match the pure definition", () => {
    const tradesBefore = t.sqlite.prepare("SELECT count(*) n FROM trades").get();
    atlas.refreshAtlasSnapshot({ force: true });
    const first = rows();
    expect(first).toHaveLength(atlas.BREADTH_SESSIONS_PER_REFRESH);
    expect(first.at(-1)!.as_of).toBe(DAYS.at(-1));
    atlas.refreshAtlasSnapshot();
    const all = rows();
    expect(all.map((r) => r.as_of)).toEqual(DAYS);

    const pure = lib.computeBreadthSessions(lib.alignUniverse(lib.toSeries(atlas.readUniverseBars())).aligned);
    const last = pure.at(-1)!;
    expect(last.above_sma50_ppm).not.toBeNull(); // 60 sessions ≥ 50: computable
    expect(last.above_sma50_coverage_ppm).toBeLessThan(last.net_high_low_coverage_ppm!); // NEWCO
    expect(all.at(-1)).toEqual({
      as_of: last.as_of,
      a: last.above_sma50_ppm,
      n: last.net_high_low,
      c: Math.min(last.above_sma50_coverage_ppm!, last.net_high_low_coverage_ppm!),
    });
    // Sessions before 50 bars exist have no SMA50 — stored as NULL, never 0.
    expect(all[0].a).toBeNull();
    expect(all[0].c).toBe(0); // the real coverage of an uncomputable session: 0, stated
    // The trades table is never written.
    expect(t.sqlite.prepare("SELECT count(*) n FROM trades").get()).toEqual(tradesBefore);
  });

  it("computeHistory carries the same coverage the stored row keeps (one definition)", () => {
    const bars = atlas.readUniverseBars();
    const daily = lib.computeAtlasDaily(bars, () => null, { generatedAt: "x", sha256: (s: string) => s.slice(0, 8), sourceMode: "bhavcopy_local", historySessions: 5 });
    const h = daily.payload!.history.at(-1)!;
    const pure = lib.computeBreadthSessions(lib.alignUniverse(lib.toSeries(bars)).aligned).at(-1)!;
    expect(h.above_sma50_coverage_ppm).toBe(pure.above_sma50_coverage_ppm);
    expect(h.net_high_low_coverage_ppm).toBe(pure.net_high_low_coverage_ppm);
  });

  it("an emptied table (a restore) refills on the next refreshes", () => {
    t.sqlite.prepare("DELETE FROM atlas_breadth_history").run();
    atlas.refreshAtlasSnapshot();
    atlas.refreshAtlasSnapshot();
    expect(rows()).toHaveLength(DAYS.length);
  });
});

describe("getTradeBreadth — the per-trade read", () => {
  it("reads the session BEFORE entry and labels it under the current thresholds, formula printed", () => {
    const b = atlas.getTradeBreadth(DAYS[55])!;
    expect(b.session).toBe(DAYS[54]);
    expect(b.regime).not.toBeNull();
    expect(b.line).toContain(`Market on ${DAYS[54]}: `);
    expect(b.line).toContain(b.regime!.formula);
  });

  it("older history arriving re-binds every row (the 252-session high-low changes)", () => {
    const before = rows().length;
    t.sqlite.prepare("INSERT INTO price_history (symbol, date, open, high, low, close, volume, source) VALUES (?,?,?,?,?,?,?,'bhavcopy')").run("SYM0", "2026-08-31", 99, 100, 98, 99, 10);
    const n = atlas.refreshBreadthHistory(atlas.readUniverseBars());
    expect(n).toBe(atlas.BREADTH_SESSIONS_PER_REFRESH); // all 61 are re-bound; the newest 40 recompute now
    expect(rows().length).toBeGreaterThanOrEqual(before);
    t.sqlite.prepare("DELETE FROM price_history WHERE date = '2026-08-31'").run();
    atlas.refreshBreadthHistory(atlas.readUniverseBars());
    atlas.refreshBreadthHistory(atlas.readUniverseBars());
    expect(rows().map((r) => r.as_of)).toEqual(DAYS); // the gone session is deleted, the rest re-bound back
  });

  it("the selected-trades report prints the stamp per trade (app/trades/report/page.tsx)", async () => {
    const page = (await import("@/app/(app)/trades/report/page")).default;
    const flat = (n: unknown, out: string[] = []): string[] => {
      if (n == null || typeof n === "boolean") return out;
      if (typeof n === "string" || typeof n === "number") return (out.push(String(n)), out);
      if (Array.isArray(n)) return (n.forEach((x) => flat(x, out)), out);
      const p = (n as { props?: Record<string, unknown> }).props;
      if (p) flat(p.children, out);
      return out;
    };
    const tree = await page({ searchParams: Promise.resolve({ ids: "1" }) });
    expect(flat(tree).join("")).toContain(`Market on ${DAYS[54]}: `);
  });

  it("no row → blank + 'no breadth for <date>'", () => {
    expect(atlas.getTradeBreadth("2026-06-02")).toMatchObject({ regime: null, line: "no breadth for 2026-06-01" });
  });
});
