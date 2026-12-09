import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W2 FE-02 — the opt-in F&O bhavcopy job (lib/jobs/fo-bhavcopy.ts) and
 * its reader (getContractMarkMap → deriveOpenPositions), against a temp DB with
 * `fetch` STUBBED. No network: the bytes are a 1,102-row SLICE of NSE's real
 * F&O bhavcopy for 2026-12-08 (tests/fixtures/fo/; source member sha256
 * aac505545692…ddc3d per VYUHA/LIVE-DESK-RESEARCH/_data/fo-fixtures-2026-12-09/
 * MANIFEST.md): the first 1,100 data rows plus NIFTY 26000 CE (expiry day,
 * ClsPric 1.00 / SttlmPric 25930.51), ABCAPITAL 445 CE (zero volume) and the
 * BANKNIFTY Dec future.
 *
 * ONE temp database per FILE; lib/db is imported dynamically (temp-db helper).
 */

const SLICE = "tests/fixtures/fo/BhavCopy_NSE_FO_20261208_slice.csv";
// sha256 of the slice with LF endings (CRLF folded first: a Windows checkout may convert).
const SLICE_SHA = "c7e9590b63a0a06a01e7d574cb4b7ee1f8dd05963e6df1a5fe3f405bd95054ea";
const csv = readFileSync(SLICE, "utf8").replace(/\r\n/g, "\n");

/** A one-member zip the way NSE ships it (local header, method 8). */
function zipOf(name: string, text: string): Buffer {
  const body = deflateRawSync(Buffer.from(text, "utf8"));
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(20, 4);
  h.writeUInt16LE(0, 6);
  h.writeUInt16LE(8, 8);
  h.writeUInt32LE(body.length, 18);
  h.writeUInt32LE(Buffer.byteLength(text), 22);
  h.writeUInt16LE(name.length, 26);
  return Buffer.concat([h, Buffer.from(name), body]);
}

// 2026-12-08 15:00 UTC = 20:30 IST, after the F&O publication on a trading day.
const NOW = new Date("2026-12-08T15:00:00Z");

let t: TempDb;
let job: typeof import("@/lib/jobs/fo-bhavcopy");
let marks: typeof import("@/lib/queries/fo-marks");
let positions: typeof import("@/lib/analytics/positions");
const calls: string[] = [];

function stub(responses: Array<() => Response>): typeof fetch {
  let i = 0;
  return (async (url: string | URL) => {
    calls.push(String(url));
    const r = responses[Math.min(i, responses.length - 1)];
    i++;
    return r();
  }) as typeof fetch;
}
const ok = (b: Buffer) => () => new Response(new Uint8Array(b), { status: 200 });
const status = (n: number) => () => new Response("", { status: n });
const noSleep = async () => {};
/** The job calls the GLOBAL fetch (so tests/egress-guard.test.ts sees the site); stub it per run. */
function runWith(f: typeof fetch) {
  vi.stubGlobal("fetch", f);
  return job.runFoMarks({ sleep: noSleep, now: NOW });
}

function setGate(enabled: boolean, ack: number | null) {
  t.sqlite.prepare("UPDATE settings SET fo_marks_enabled = ?, nse_data_ack_version = ?, last_fo_marks_date = NULL").run(enabled ? 1 : 0, ack);
}

beforeAll(async () => {
  t = await openTempDb("fo-bhav", { seed: true });
  job = await import("@/lib/jobs/fo-bhavcopy");
  marks = await import("@/lib/queries/fo-marks");
  positions = await import("@/lib/analytics/positions");
  seedFoTrades();
});

/**
 * SESSION RULING (W2 box 2): the job stores ONLY underlyings the journal has
 * traded in F&O. The book below trades NIFTY (option), ABCAPITAL (option) and
 * BANKNIFTY (future) — 141 of the slice's 1,102 rows (NIFTY 1, ABCAPITAL 139,
 * BANKNIFTY 1). On the WHOLE real file the same three underlyings are 3,534 of
 * 39,760 rows a day (NIFTY 2,097, BANKNIFTY 1,298, ABCAPITAL 139); the file's
 * mean is 177.5 rows per underlying over 224 underlyings.
 */
const FILTERED = 141;
/** The reader's open derivative rows (what a page hands getContractMarkMap). */
const OPEN_FO = [
  { symbol: "NIFTY", instrumentType: "option", isOpen: true },
  { symbol: "ABCAPITAL", instrumentType: "option", isOpen: true },
];
function seedFoTrades() {
  const fo = (id: number, symbol: string, instrumentType: string) =>
    tradeRow({ id, accountId: 1, bucket: "active", segment: instrumentType === "option" ? "index_option" : "index_future", instrumentType, symbol, tradingsymbol: `${symbol}-X`, isOpen: false, buyQty: 1, sellQty: 1, avgBuyPrice: 1, avgSellPrice: 1 });
  t.db.insert(t.schema.trades).values([fo(701, "NIFTY", "option"), fo(702, "abcapital", "option"), fo(703, "BANKNIFTY", "future"), tradeRow({ id: 704, accountId: 1, symbol: "RELIANCE" })]).run();
}
afterAll(() => t?.cleanup());
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  calls.length = 0;
  t.sqlite.prepare("DELETE FROM fo_contract_marks").run();
});

describe("fixture", () => {
  it("the slice is the pinned bytes", () => {
    expect(createHash("sha256").update(csv).digest("hex")).toBe(SLICE_SHA);
  });
});

describe("parseFoBhavcopy — validation refuses, never half-stores", () => {
  it("accepts the real slice (1,102 rows) and refuses each broken shape", () => {
    const p = job.parseFoBhavcopy(csv, "2026-12-08");
    expect(p.ok && p.rows.length).toBe(1102);
    expect(job.parseFoBhavcopy(csv, "2026-12-09")).toMatchObject({ ok: false, reason: expect.stringContaining("TradDt") });
    expect(job.parseFoBhavcopy("<html>blocked</html>\n", "2026-12-08")).toMatchObject({ ok: false });
    expect(job.parseFoBhavcopy(csv.slice(0, -1), "2026-12-08")).toMatchObject({ ok: false, reason: expect.stringContaining("newline") });
    const short = csv.split("\n").slice(0, 900).join("\n") + "\n";
    expect(job.parseFoBhavcopy(short, "2026-12-08")).toMatchObject({ ok: false, reason: expect.stringContaining("fewer than") });
    expect(job.parseFoBhavcopy(csv.replace("TradDt,BizDt", "TradDate,BizDt"), "2026-12-08")).toMatchObject({ ok: false });
  });
});

describe("runFoMarks", () => {
  it("OFF by default and without a current ack: no request at all", async () => {
    setGate(false, 1);
    expect((await runWith(stub([ok(zipOf("x.csv", csv))]))).ran).toBe(false);
    setGate(true, null);
    expect((await runWith(stub([ok(zipOf("x.csv", csv))]))).ran).toBe(false);
    setGate(true, 0);
    expect((await runWith(stub([ok(zipOf("x.csv", csv))]))).ran).toBe(false);
    expect(calls).toEqual([]);
  });

  it("stores the file once, from nsearchives only, and a re-fetch upserts (no duplicate future)", async () => {
    setGate(true, 1);
    const zip = zipOf("BhavCopy_NSE_FO_0_0_0_20261208_F_0000.csv", csv);
    const out = await runWith(stub([ok(zip)]));
    expect(out).toMatchObject({ ran: true, date: "2026-12-08", stored: FILTERED });
    expect(calls).toEqual(["https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_20261208_F_0000.csv.zip"]);
    // Same session again: the stamp stops it.
    expect((await runWith(stub([ok(zip)]))).ran).toBe(false);
    // Forced re-fetch: the upsert keeps one row per contract (futures included).
    t.sqlite.prepare("UPDATE settings SET last_fo_marks_date = NULL").run();
    await runWith(stub([ok(zip)]));
    expect(t.sqlite.prepare("SELECT count(*) n FROM fo_contract_marks").get()).toEqual({ n: FILTERED });
    const sha = createHash("sha256").update(zip).digest("hex");
    expect(t.sqlite.prepare("SELECT count(*) n FROM fo_contract_marks WHERE source_sha256 = ?").get(sha)).toEqual({ n: FILTERED });
    const fut = t.sqlite.prepare("SELECT strike_paise, optn_tp, sttlm_pric FROM fo_contract_marks WHERE tckr_symb='BANKNIFTY' AND actl_xpry_dt='2026-12-29' AND instr='IDF'").all();
    expect(fut).toEqual([{ strike_paise: null, optn_tp: null, sttlm_pric: 64579.2 }]);
  });

  it("404 is absent (one request, no retry); 403 is retried; HTML is refused; nothing stored", async () => {
    setGate(true, 1);
    expect(await runWith(stub([status(404)]))).toMatchObject({ ran: false, reason: expect.stringContaining("no F&O file") });
    expect(calls.length).toBe(1);
    calls.length = 0;
    expect(await runWith(stub([status(403)]))).toMatchObject({ ran: false, reason: expect.stringContaining("403") });
    expect(calls.length).toBe(job.FO_MAX_ATTEMPTS);
    calls.length = 0;
    const out = await runWith(stub([status(503), ok(zipOf("x.csv", csv))]));
    expect(out.ran).toBe(true);
    t.sqlite.prepare("DELETE FROM fo_contract_marks").run();
    t.sqlite.prepare("UPDATE settings SET last_fo_marks_date = NULL").run();
    expect((await runWith(stub([ok(Buffer.from("<html>Access denied</html>"))]))).ran).toBe(false);
    expect(t.sqlite.prepare("SELECT count(*) n FROM fo_contract_marks").get()).toEqual({ n: 0 });
  });
});

describe("storage ruling: traded underlyings only, newest 60 sessions", () => {
  it("only the journal's F&O underlyings are stored; an equity-only journal downloads nothing", async () => {
    setGate(true, 1);
    await runWith(stub([ok(zipOf("x.csv", csv))]));
    const syms = t.sqlite.prepare("SELECT DISTINCT tckr_symb s FROM fo_contract_marks ORDER BY s").all();
    expect(syms).toEqual([{ s: "ABCAPITAL" }, { s: "BANKNIFTY" }, { s: "NIFTY" }]);
    t.sqlite.prepare("UPDATE trades SET instrument_type = 'equity' WHERE id IN (701, 702, 703)").run();
    try {
      setGate(true, 1);
      calls.length = 0;
      const out = await runWith(stub([ok(zipOf("x.csv", csv))]));
      expect(out).toMatchObject({ ran: false, stored: 0, reason: expect.stringContaining("no F&O trade") });
      expect(calls).toEqual([]);
    } finally {
      t.sqlite.prepare("UPDATE trades SET instrument_type = CASE id WHEN 703 THEN 'future' ELSE 'option' END WHERE id IN (701, 702, 703)").run();
    }
  });

  it("after a store, sessions older than the newest 60 are pruned", async () => {
    const ins = t.sqlite.prepare("INSERT INTO fo_contract_marks (trad_dt,tckr_symb,instr,xpry_dt,actl_xpry_dt,cls_pric,sttlm_pric,source_sha256) VALUES (?,'NIFTY','IDF','2027-03-30','2027-03-30',1,1,'s')");
    // 65 older sessions (2026-07-01 … 2026-09-03), then today's real store makes 66.
    const d0 = Date.parse("2026-07-01T00:00:00Z");
    for (let i = 0; i < 65; i++) ins.run(new Date(d0 + i * 86_400_000).toISOString().slice(0, 10));
    setGate(true, 1);
    await runWith(stub([ok(zipOf("x.csv", csv))]));
    const days = t.sqlite.prepare("SELECT count(DISTINCT trad_dt) n, min(trad_dt) lo FROM fo_contract_marks").get() as { n: number; lo: string };
    expect(days.n).toBe(job.FO_KEEP_SESSIONS);
    expect(days.lo).toBe(new Date(d0 + 6 * 86_400_000).toISOString().slice(0, 10));
  });
});

describe("the reader: an open option priced from 0085", () => {
  it("expiry-day NIFTY 26000 CE reads ClsPric 1.00 with its day; the untraded option is flagged; MCX has no mark", async () => {
    setGate(true, 1);
    await runWith(stub([ok(zipOf("x.csv", csv))]));
    const map = marks.getContractMarkMap(OPEN_FO, "2026-12-08");
    const option = tradeRow({
      instrumentType: "option", segment: "fno_opt", bucket: "active", symbol: "NIFTY", tradingsymbol: "NIFTY26D0826000CE",
      expiry: "2026-12-08", strike: 26000, optionType: "CE", isOpen: true, buyQty: 65, sellQty: 0, avgBuyPrice: 40, closingPrice: 3.1,
    });
    const [p] = positions.deriveOpenPositions([{ ...option, id: 1 } as never], new Map([["NIFTY", 25935.35]]), "2026-12-08", map);
    expect(p.mtmPrice).toBe(1.0);
    const untraded = positions.storedMarkEntryFor(
      { symbol: "ABCAPITAL", tradingsymbol: "ABCAPITAL27JAN445CE", instrumentType: "option", exchange: "NSE", expiry: "2027-01-25", strike: 445, optionType: "CE" },
      new Map(),
      map,
    );
    expect(untraded).toEqual({ price: 8.7, asOf: "2026-12-08", untraded: true, source: "contract" });
    // An expired contract is not read as current: on 2026-12-09 the NIFTY row is gone from the map.
    expect(positions.storedMarkFor({ ...option, exchange: "NSE" } as never, new Map(), marks.getContractMarkMap(OPEN_FO, "2026-12-09"))).toBeNull();
    expect(positions.storedMarkFor({ ...option, exchange: "MCX" } as never, new Map(), map)).toBeNull();
  });
});
