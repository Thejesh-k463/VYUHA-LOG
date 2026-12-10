import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/** /risk's heat-triple tile is Pro: the entitlement is the only thing mocked. */
const ent = vi.hoisted(() => ({ pro: true }));
vi.mock("@/lib/queries/license", async (orig) => ({
  ...(await orig<typeof import("@/lib/queries/license")>()),
  getEntitlement: () => ({ pro: ent.pro }),
}));
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W2 FE-02 — the READER WIRING of NSE's F&O bhavcopy marks, against a
 * real (temp) database: /risk (`ExposureInput.mtm`, app/risk/page.tsx) and the
 * breach scan (`scanBreaches`, lib/jobs/auto-mtm.ts) must price an open option
 * from its own `fo_contract_marks` row. RED on HEAD's two files: both read the
 * recorded close (130) and the scan raises no target breach.
 *
 * The contract-mark row is seeded directly (the job is covered by
 * tests/fo-bhavcopy-job.test.ts). ONE temp database per FILE; dynamic imports.
 */

let t: TempDb;
let riskPage: () => unknown;
let scanBreaches: typeof import("@/lib/jobs/auto-mtm").scanBreaches;

const OPTION_ID = 951;
const MCX_ID = 952;
const UNTRADED_ID = 953;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (n: number) => iso(new Date(Date.now() + n * 86400000));
const EXPIRY = plusDays(20);
/** NSE's close for THIS contract — past the 150 target; the recorded close (130) is not. */
const NSE_CLOSE = 160;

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

beforeAll(async () => {
  t = await openTempDb("fo-marks-readers-db", { seed: true });
  ({ scanBreaches } = await import("@/lib/jobs/auto-mtm"));
  riskPage = (await import("@/app/(app)/risk/page")).default as () => unknown;
  t.db.update(t.schema.settings).set({ equityCapital: 1_000_000, activeCapital: 1_000_000 }).run();
  t.db
    .insert(t.schema.trades)
    .values([
      tradeRow({
        id: OPTION_ID,
        accountId: 1,
        bucket: "active",
        segment: "index_option",
        instrumentType: "option",
        exchange: "NSE",
        symbol: "NIFTY",
        tradingsymbol: "NIFTY26DEC23500CE",
        optionType: "CE",
        strike: 23500,
        expiry: EXPIRY,
        buyQty: 75,
        sellQty: 0,
        avgBuyPrice: 120,
        closingPrice: 130,
        targetPlanned: 150,
        slPlanned: 100,
        isOpen: true,
      }),
      // An MCX option: the NSE file can never price it.
      tradeRow({
        id: MCX_ID, accountId: 1, bucket: "active", segment: "commodity_option", instrumentType: "option", exchange: "MCX",
        symbol: "CRUDEOIL", tradingsymbol: "CRUDEOIL26DEC5000CE", optionType: "CE", strike: 5000, expiry: EXPIRY,
        buyQty: 100, sellQty: 0, avgBuyPrice: 50, closingPrice: 55, isOpen: true,
      }),
      // A stock option NSE did not trade on the newest day.
      tradeRow({
        id: UNTRADED_ID, accountId: 1, bucket: "active", segment: "stock_option", instrumentType: "option", exchange: "NSE",
        symbol: "ABCAPITAL", tradingsymbol: "ABCAPITAL26DEC445CE", optionType: "CE", strike: 445, expiry: EXPIRY,
        buyQty: 1550, sellQty: 0, avgBuyPrice: 9, closingPrice: 9.5, isOpen: true,
      }),
    ])
    .run();
  t.sqlite
    .prepare(
      "INSERT INTO fo_contract_marks (trad_dt,tckr_symb,instr,xpry_dt,actl_xpry_dt,strike_paise,optn_tp,cls_pric,sttlm_pric,ttl_tradg_vol,source_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    )
    .run(plusDays(-1), "NIFTY", "IDO", EXPIRY, EXPIRY, 2350000, "CE", NSE_CLOSE, 23990.5, 1200, "seed");
  t.sqlite
    .prepare(
      "INSERT INTO fo_contract_marks (trad_dt,tckr_symb,instr,xpry_dt,actl_xpry_dt,strike_paise,optn_tp,cls_pric,sttlm_pric,ttl_tradg_vol,source_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    )
    .run(plusDays(-1), "ABCAPITAL", "STO", EXPIRY, EXPIRY, 44500, "CE", 8.7, 9.81, 0, "seed");
  // 25 OLDER sessions of the option's OWN contract: open 50 against a previous
  // close 110 — an adverse (long) gap of 60/110 = 54.5 % every day, so g95 is it.
  const gap = t.sqlite.prepare(
    "INSERT INTO fo_contract_marks (trad_dt,tckr_symb,instr,xpry_dt,actl_xpry_dt,strike_paise,optn_tp,cls_pric,opn_pric,prvs_clsg_pric,ttl_tradg_vol,source_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  for (let d = 30; d > 5; d--) gap.run(plusDays(-d), "NIFTY", "IDO", EXPIRY, EXPIRY, 2350000, "CE", 110, 50, 110, 10, "seed");
});

afterAll(() => t?.cleanup());

describe("/risk reads the contract mark", () => {
  it("ExposureInput.mtm is NSE's close for the option (160), not the recorded close (130)", async () => {
    const inputs = collectProps((await riskPage()), "inputs")[0] as Array<{ id: number; mtm: number }>;
    expect(inputs.find((p) => p.id === OPTION_ID)!.mtm).toBe(NSE_CLOSE);
  });
});

describe("/risk prints the ban-day state (FE-03)", () => {
  it("a session with no validated ban file reads unknown, never no ban", async () => {
    t.sqlite.prepare("UPDATE settings SET fo_ban_enabled = 1").run();
    const flat = (n: unknown, out: string[] = []): string[] => {
      if (n == null || typeof n === "boolean") return out;
      if (typeof n === "string" || typeof n === "number") return (out.push(String(n)), out);
      if (Array.isArray(n)) return (n.forEach((x) => flat(x, out)), out);
      const p = (n as { props?: Record<string, unknown> }).props;
      if (p) flat(p.children, out);
      return out;
    };
    try {
      expect(flat((await riskPage())).join("")).toMatch(/F&O ban list for \d{4}-\d{2}-\d{2}: unknown/);
    } finally {
      t.sqlite.prepare("UPDATE settings SET fo_ban_enabled = 0").run();
    }
  });
});

describe("the Live Desk reads the contract mark, with its day and the F&O note", () => {
  it("dated contract mark; untraded note; MCX says not in the NSE file", async () => {
    const live = await import("@/components/live/load-desk");
    const data = await live.loadLiveDesk({ pro: true });
    const row = (id: number) => data.rows.find((r) => r.id === id)!;
    expect(row(OPTION_ID)).toMatchObject({ markP: NSE_CLOSE * 100, markAsOf: plusDays(-1), foMarkNote: null });
    expect(row(UNTRADED_ID)).toMatchObject({ markP: 870, foMarkNote: `untraded on ${plusDays(-1)}, NSE carried the previous close` });
    expect(row(MCX_ID).foMarkNote).toBe("not in the NSE file");
  });
});

describe("FE-05 heat triple: one function for the desk and /risk", () => {
  // Stopped row: 75 × (120 − 100) = ₹1,500 at the stop; gapped fill = 160 × (1 − 60/110)
  // = 72.727…, below the stop, so B = 75 × (120 − 72.727…) = ₹3,545.45. ABCAPITAL and
  // the MCX option carry no stop: C, never summed.
  const B_PAISE = Math.round(7500 * 120 * 100 / 100 - 75 * 16000 * (1 - 60 / 110));

  it("the desk (Pro) publishes A ≤ B with the contract's own gaps, and C apart", async () => {
    const live = await import("@/components/live/load-desk");
    const data = await live.loadLiveDesk({ pro: true });
    expect(data.gapHeat).toMatchObject({ atStopsP: 150_000, ifGapP: B_PAISE, gapBasis: "complete", stoplessRows: 2 });
  });

  it("the FREE wire carries no gap figure at all (FAIL-AP: the key is absent)", async () => {
    const live = await import("@/components/live/load-desk");
    const data = await live.loadLiveDesk({ pro: false });
    expect(JSON.stringify(data)).not.toContain("gapHeat");
  });

  it("/risk prints the same A and B (Pro), nothing when free", async () => {
    const flat = (n: unknown, out: string[] = []): string[] => {
      if (n == null || typeof n === "boolean") return out;
      if (typeof n === "string" || typeof n === "number") return (out.push(String(n)), out);
      if (Array.isArray(n)) return (n.forEach((x) => flat(x, out)), out);
      const q = (n as { props?: Record<string, unknown> }).props;
      if (q) flat(q.children, out);
      return out;
    };
    const proText = flat((await riskPage())).join("");
    expect(proText).toContain(" at stops · ");
    expect(proText).toContain("if they gap");
    ent.pro = false;
    try {
      expect(flat((await riskPage())).join("")).not.toContain("if they gap");
    } finally {
      ent.pro = true;
    }
  });
});

describe("scanBreaches reads the contract mark", () => {
  it("the option breaches its 150 target at NSE's 160", () => {
    const b = scanBreaches().find((x) => x.id === OPTION_ID);
    expect(b?.kind).toBe("target");
  });
});
