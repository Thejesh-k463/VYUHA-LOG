import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { openTempDb, type TempDb } from "./helpers/temp-db";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

/**
 * v4.9.0 W2 FE-03 — the F&O ban history (lib/jobs/fo-ban.ts) and the upload
 * route (app/api/restrictions/route.ts) sharing ONE reader over
 * `parseNseSurveillance`. Real NSE files (tests/fixtures/fo/, byte-identical to
 * VYUHA/LIVE-DESK-RESEARCH/_data/fo-fixtures-2026-12-09/raw, sha256 per MANIFEST):
 * fo_secban_08122026.csv (AMBUJACEM, APLAPOLLO, KAYNES) and fo_secban_31122024.csv
 * (a stated NIL day). `fetch` is stubbed; no network.
 *
 * RED on HEAD (route half): HEAD wrote an EMPTY, NIL-less ban file as "an empty
 * ban day" and cleared the fno_ban category — a failed download erased the ban.
 */

const FIX = "tests/fixtures/fo";
const norm = (f: string) => readFileSync(`${FIX}/${f}`, "utf8").replace(/\r\n/g, "\n");
const LISTED = norm("fo_secban_08122026.csv");
const NIL = norm("fo_secban_31122024.csv");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let t: TempDb;
let ban: typeof import("@/lib/jobs/fo-ban");
let route: typeof import("@/app/api/restrictions/route");
const calls: string[] = [];

function stubFetch(resp: () => Response) {
  vi.stubGlobal("fetch", (async (url: string) => {
    calls.push(String(url));
    return resp();
  }) as typeof fetch);
}
const noSleep = async () => {};
// Tue 2026-12-08 10:00 IST: today is a session, before the evening post.
const NOW = new Date("2026-12-08T04:30:00Z");

function gate(enabled: boolean, ack: number | null) {
  t.sqlite.prepare("UPDATE settings SET fo_ban_enabled = ?, nse_data_ack_version = ?").run(enabled ? 1 : 0, ack);
}
function banList() {
  return t.sqlite.prepare("SELECT symbol, as_of_date FROM restricted_securities WHERE category = 'fno_ban' ORDER BY symbol").all();
}
function seedOldBan() {
  t.sqlite.prepare("DELETE FROM restricted_securities").run();
  t.sqlite.prepare("INSERT INTO restricted_securities (symbol, category, as_of_date, source) VALUES ('SAIL','fno_ban','2026-12-07','NSE')").run();
}
async function upload(text: string, fileName: string) {
  const res = await route.POST(new Request("http://x/api/restrictions", { method: "POST", body: JSON.stringify({ action: "file", text, fileName }) }));
  return { status: res.status, body: (await res.json()) as { ok: boolean; message: string } };
}

beforeAll(async () => {
  t = await openTempDb("fo-ban", { seed: true });
  ban = await import("@/lib/jobs/fo-ban");
  route = await import("@/app/api/restrictions/route");
});
afterAll(() => t?.cleanup());
beforeEach(() => {
  calls.length = 0;
  t.sqlite.prepare("DELETE FROM fo_ban_history").run();
  t.sqlite.prepare("DELETE FROM fo_ban_days").run();
  seedOldBan();
});
afterEach(() => vi.unstubAllGlobals());

describe("fixtures", () => {
  it("are NSE's bytes (MANIFEST sha256)", () => {
    expect(sha(LISTED)).toBe("2b13d2a66ea45cd2d7eb4bcf643d96dfa7fd998ed8037b8d125d7a58f7526ec8");
    expect(sha(NIL)).toBe("d6108f0c79ba43e5f57ef8b7916330f45cb3103bed609721f178ad60c075c4c6");
  });
});

describe("readBanFile", () => {
  it("listed, stated NIL, and an empty NIL-less body (refused)", () => {
    expect(ban.readBanFile(LISTED)).toEqual({ ok: true, tradeDate: "2026-12-08", status: "listed", symbols: ["AMBUJACEM", "APLAPOLLO", "KAYNES"] });
    expect(ban.readBanFile(NIL)).toEqual({ ok: true, tradeDate: "2024-12-31", status: "nil", symbols: [] });
    expect(ban.readBanFile("Securities in Ban For Trade Date 08-DEC-2026:\n")).toMatchObject({ ok: false, reason: expect.stringContaining("NIL") });
  });
});

describe("runFoBan", () => {
  it("OFF or without a current ack: no request", async () => {
    stubFetch(() => new Response(LISTED));
    gate(false, 1);
    expect((await ban.runFoBan({ sleep: noSleep, now: NOW })).ran).toBe(false);
    gate(true, null);
    expect((await ban.runFoBan({ sleep: noSleep, now: NOW })).ran).toBe(false);
    expect(calls).toEqual([]);
  });

  it("a validated file: dated history with its sha, the ban category replaced, nsearchives only", async () => {
    gate(true, 1);
    stubFetch(() => new Response(LISTED));
    const out = await ban.runFoBan({ sleep: noSleep, now: NOW });
    expect(out).toMatchObject({ ran: true, stored: ["2026-12-08"] });
    expect(calls).toEqual(["https://nsearchives.nseindia.com/archives/fo/sec_ban/fo_secban_08122026.csv"]);
    expect(t.sqlite.prepare("SELECT status, source_sha256 FROM fo_ban_days").all()).toEqual([{ status: "listed", source_sha256: sha(LISTED) }]);
    expect(t.sqlite.prepare("SELECT count(*) n FROM fo_ban_history WHERE trade_date='2026-12-08'").get()).toEqual({ n: 3 });
    expect(banList()).toEqual([
      { symbol: "AMBUJACEM", as_of_date: "2026-12-08" },
      { symbol: "APLAPOLLO", as_of_date: "2026-12-08" },
      { symbol: "KAYNES", as_of_date: "2026-12-08" },
    ]);
  });

  it("404, 403 and a NIL-less empty body are UNKNOWN: no day row, restricted_securities untouched", async () => {
    gate(true, 1);
    for (const r of [() => new Response("", { status: 404 }), () => new Response("", { status: 403 }), () => new Response("Securities in Ban For Trade Date 08-DEC-2026:\n")]) {
      stubFetch(r);
      const out = await ban.runFoBan({ sleep: noSleep, now: NOW });
      expect(out).toMatchObject({ ran: false, unknown: ["2026-12-08"] });
      expect(t.sqlite.prepare("SELECT count(*) n FROM fo_ban_days").get()).toEqual({ n: 0 });
      expect(banList()).toEqual([{ symbol: "SAIL", as_of_date: "2026-12-07" }]);
    }
  });
});

describe("the Settings switch route (consent is checked server-side)", () => {
  async function post(body: unknown) {
    const mod = await import("@/app/api/settings/nse-data/route");
    const res = await mod.POST(new Request("http://x/api/settings/nse-data", { method: "POST", body: JSON.stringify(body) }));
    return res.status;
  }
  const row = () => t.sqlite.prepare("SELECT fo_marks_enabled m, fo_ban_enabled b, nse_data_ack_version a FROM settings").get();

  it("switching on without the current ack is refused; with acknowledge it records v1; off needs nothing", async () => {
    // FX-MKT UB-F4: an enabling save now starts the job(s) in the background — stub
    // NSE (404) so nothing leaves the machine, and await that run before the end.
    stubFetch(() => new Response("", { status: 404 }));
    t.sqlite.prepare("UPDATE settings SET fo_marks_enabled = 0, fo_ban_enabled = 0, nse_data_ack_version = NULL").run();
    expect(await post({ foMarksEnabled: true, foBanEnabled: false })).toBe(400);
    expect(row()).toEqual({ m: 0, b: 0, a: null });
    expect(await post({ foMarksEnabled: true, foBanEnabled: true, acknowledge: true })).toBe(200);
    expect(row()).toEqual({ m: 1, b: 1, a: 1 });
    expect(await post({ foMarksEnabled: false, foBanEnabled: false })).toBe(200);
    expect(row()).toEqual({ m: 0, b: 0, a: 1 });
    t.sqlite.prepare("UPDATE settings SET nse_data_ack_version = 0").run(); // an older text's ack
    expect(await post({ foMarksEnabled: false, foBanEnabled: true })).toBe(400);
    await ban.pendingNseDataRun();
  });
});

describe("the ban-day reader: a day with no row is UNKNOWN (/surveillance, /risk)", () => {
  function text(node: unknown, out: string[] = []): string[] {
    if (node == null || typeof node === "boolean") return out;
    if (typeof node === "string" || typeof node === "number") {
      out.push(String(node));
      return out;
    }
    if (Array.isArray(node)) {
      for (const n of node) text(n, out);
      return out;
    }
    const props = (node as { props?: Record<string, unknown> }).props;
    if (props) text(props.children, out);
    return out;
  }

  it("listed / nil / unknown, and nothing at all for a user who never used it", async () => {
    const q = await import("@/lib/queries/fo-ban");
    t.sqlite.prepare("UPDATE settings SET fo_ban_enabled = 0").run();
    expect(q.getFoBanDayStatus("2026-12-08")).toBeNull();
    t.sqlite.prepare("UPDATE settings SET fo_ban_enabled = 1").run();
    expect(q.getFoBanDayStatus("2026-12-08")).toEqual({ day: "2026-12-08", status: "unknown" });
    ban.recordBanHistory({ ok: true, tradeDate: "2026-12-08", status: "listed", symbols: ["AMBUJACEM", "KAYNES"] }, "s");
    expect(q.getFoBanDayStatus("2026-12-08")).toEqual({ day: "2026-12-08", status: "listed", count: 2 });
    // A Saturday reads the session before it.
    expect(q.getFoBanDayStatus("2026-12-12")).toMatchObject({ day: "2026-12-11", status: "unknown" });
  });

  it("/surveillance prints the unknown line for today when no file was read", async () => {
    t.sqlite.prepare("UPDATE settings SET fo_ban_enabled = 1").run();
    const page = (await import("@/app/(app)/surveillance/page")).default as () => unknown;
    expect(text((await page())).join("")).toMatch(/F&O ban list for \d{4}-\d{2}-\d{2}: unknown/);
  });
});

describe("the upload route shares the reader", () => {
  it("an empty NIL-less ban file is REFUSED and the ban stays", async () => {
    const r = await upload("Securities in Ban For Trade Date 08-DEC-2026:\n", "fo_secban.csv");
    expect(r.status).toBe(400);
    expect(banList()).toEqual([{ symbol: "SAIL", as_of_date: "2026-12-07" }]);
  });

  it("a stated NIL day clears the category and is kept as a 'nil' history day with its sha", async () => {
    const r = await upload(NIL, "fo_secban_31122024.csv");
    expect(r.body.ok).toBe(true);
    expect(banList()).toEqual([]);
    expect(t.sqlite.prepare("SELECT trade_date, status, source_sha256 FROM fo_ban_days").all()).toEqual([
      { trade_date: "2024-12-31", status: "nil", source_sha256: sha(NIL) },
    ]);
  });
});
