import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Papa from "papaparse";
import { openTempDb, type TempDb } from "./helpers/temp-db";
import {
  casContinuousEndOn,
  cashMarkMinute,
  hhmmOf,
  isMarketOpen,
  istClock,
  liveWindowOn,
  markMinuteInForce,
  officialCloseAvailableAt,
  tradingBandsOn,
} from "@/lib/domain/market-calendar";
import { istWallClockIso } from "@/lib/domain/trading-day";
import { DEFAULT_SEND_TIME, shouldSendDigest, type DigestGateState } from "@/lib/telegram/digest-gate";
import { TELEGRAM_DISCLOSURE } from "@/lib/domain/telegram-disclosure";
import { sessionsOn } from "@/lib/analytics/cockpit";
import { proxy } from "@/proxy";
import { rowsToCsv, type ExportColumn } from "@/lib/export";
import { readNumber } from "@/lib/import/generic-map";

/**
 * v4.9.0 W0 seam pass, PART 1 (B-CAL, B-SEC SE-01/SE-03). Both real halves, no mocks.
 *
 * | crossing value                          | producer                                              | consumer                                                    | unit        | test |
 * |-----------------------------------------|-------------------------------------------------------|-------------------------------------------------------------|-------------|------|
 * | F&O close / mark (15:40→15:45 / 15:50)  | lib/data/market-calendar.json rows via markMinuteInForce | lib/telegram/digest-gate.ts shouldSendDigest fallback       | IST minutes | S1a, S1b |
 * | stored telegram_send_time '15:50'       | lib/db/schema.ts:920 default + drizzle/0082            | shouldSendDigest(state.sendTime)                            | "HH:MM" IST | S1c |
 * | CAS stock mark 15:36→15:46              | market-calendar.json cas_stock row                     | cashMarkMinute (live close-door reconnect)                  | IST minutes | S1d |
 * | live window end 15:45→15:50             | market-calendar.json                                   | liveWindowOn (app/api/live/stream/route.ts window timer)    | IST minutes | S1d (GET itself: NO CASE) |
 * | CAS continuous end / auction end        | tradingBandsOn / casContinuousEndOn                    | lib/analytics/cockpit.ts sessionsOn notes                   | "HH:MM"     | S1e |
 * | IST day boundary (18:30Z)               | istClock (lib/domain/market-calendar.ts)               | markMinuteInForce(date)                                     | ISO date    | S1f |
 * | Host header                             | lib/security/same-origin.ts isAllowedHost              | proxy.ts (every path, incl. /api/trades/attachments)        | string      | S2a |
 * | Origin header                           | lib/security/same-origin.ts isSameOrigin               | telegram/alerts, live/stream, live/feed, risk/live-desk, atlas routes | string | S2b, S2c |
 * | CSV cell text                           | lib/export.ts rowsToCsv / neutraliseCsvCell            | papaparse + lib/import/generic-map.ts readNumber (re-import) | text / ₹   | S3 |
 *
 * Dates: 2026-12-04 (Fri, before SEBI's CAS review) and 2026-12-08 (Tue, after).
 */

let t: TempDb;
let alerts: typeof import("@/app/api/telegram/alerts/route");
let stream: typeof import("@/app/api/live/stream/route");
let feed: typeof import("@/app/api/live/feed/route");
let desk: typeof import("@/app/api/risk/live-desk/route");
let atlas: typeof import("@/app/api/atlas/route");
// The route modules import lib/db, so they load AFTER the temp database binds.
beforeAll(async () => {
  t = await openTempDb("seams-v49-w0", { seed: true });
  [alerts, stream, feed, desk, atlas] = await Promise.all([
    import("@/app/api/telegram/alerts/route"),
    import("@/app/api/live/stream/route"),
    import("@/app/api/live/feed/route"),
    import("@/app/api/risk/live-desk/route"),
    import("@/app/api/atlas/route"),
  ]);
  // Timeout raised: seeded temp DB + five route module graphs, measured ~3.5 s locally
  // (file "tests" 5.3 s minus the its' 1.8 s) — over the 3 s hook budget, stated here.
}, 20_000);
afterAll(() => t?.cleanup());

const at = (date: string, hhmm: string) => new Date(istWallClockIso(date, hhmm));
const BEFORE = "2026-12-04";
const AFTER = "2026-12-08";
const gateState = (sendTime: string | null): DigestGateState => ({
  enabled: true,
  ackVersion: TELEGRAM_DISCLOSURE.version,
  hasCredentials: true,
  sendTime,
  lastSentDate: null,
});

/* ─────────────────────────── seam 1: calendar → readers ─────────────────── */

describe("S1 calendar rows → their readers, either side of 2026-12-07", () => {
  it("S1a digest fallback (sendTime unreadable) opens at the DAY's F&O mark: 15:45 on 12-04", () => {
    expect(shouldSendDigest(gateState(null), at(BEFORE, "15:44")).send).toBe(false);
    expect(shouldSendDigest(gateState(null), at(BEFORE, "15:46")).send).toBe(true);
  });

  it("S1b digest fallback opens at 15:50 on 12-08 (F&O trades to 15:45)", () => {
    expect(shouldSendDigest(gateState(null), at(AFTER, "15:47")).send).toBe(false);
    expect(shouldSendDigest(gateState(null), at(AFTER, "15:50")).send).toBe(true);
  });

  it("S1c the seeded settings row's stored send time, handed to the gate, waits for the 12-08 F&O mark", () => {
    const stored = (t.sqlite.prepare("SELECT telegram_send_time AS v FROM settings").get() as { v: string }).v;
    expect(stored).toBe(hhmmOf(markMinuteInForce("NSE_FO", "derivative", AFTER)!));
    expect(DEFAULT_SEND_TIME).toBe(stored);
    expect(shouldSendDigest(gateState(stored), at(AFTER, "15:47")).send).toBe(false);
    expect(shouldSendDigest(gateState(stored), at(AFTER, "15:50")).send).toBe(true);
  });

  it("S1d marks and the live window: CAS 15:36 / F&O 15:45 on 12-04, CAS 15:46 / window end 15:50 on 12-08", () => {
    expect(hhmmOf(cashMarkMinute(BEFORE)!)).toBe("15:36");
    expect(hhmmOf(liveWindowOn(BEFORE)!.endMin)).toBe("15:45");
    expect(hhmmOf(cashMarkMinute(AFTER)!)).toBe("15:46");
    expect(hhmmOf(liveWindowOn(AFTER)!.endMin)).toBe("15:50");
    expect(hhmmOf(officialCloseAvailableAt(AFTER, "NSE_CM", "equity")!)).toBe("15:31");
    expect(isMarketOpen(at(AFTER, "15:44"))).toBe(true);
    expect(isMarketOpen(at(BEFORE, "15:44"))).toBe(false);
  });

  it("S1e cockpit closing-hour / auction notes follow the day's rows", () => {
    const close = (d: string) => sessionsOn(d).find((b) => b.key === "close")!;
    const auction = (d: string) => sessionsOn(d).find((b) => b.key === "auction")!;
    expect(close(BEFORE).note).toBe(`squaring off; F&O stocks trade continuously only to ${casContinuousEndOn(BEFORE)}, then the closing auction`);
    expect(casContinuousEndOn(BEFORE)).toBe("15:15");
    expect(close(AFTER).note).toBe("squaring off before the close");
    expect(auction(BEFORE).to).toBe("15:40");
    expect(auction(AFTER).to).toBe("15:45");
    expect(auction(AFTER).note).toBe("closing-auction prints of F&O stocks and F&O trading to 15:45");
    expect(tradingBandsOn(AFTER).auction).toEqual({ from: "15:30", to: "15:45" });
  });

  it("S1f IST day boundary: 18:29Z on 12-06 is still the 15:45 regime, 18:30Z is 12-07 → 15:50", () => {
    const d1 = istClock(new Date("2026-12-06T18:29:00Z")).date;
    const d2 = istClock(new Date("2026-12-06T18:30:00Z")).date;
    expect([d1, d2]).toEqual(["2026-12-06", "2026-12-07"]);
    expect(hhmmOf(markMinuteInForce("NSE_FO", "derivative", d1)!)).toBe("15:45");
    expect(hhmmOf(markMinuteInForce("NSE_FO", "derivative", d2)!)).toBe("15:50");
  });

  // DEFECT (seam pass v4.9.0 W0): lib/telegram/digest-gate.ts:86 — the refusal
  // REASON prints DEFAULT_SEND_TIME (the rules in force now, 15:50) while the
  // gate it explains opened at the DAY's mark (15:45 on 12-04). Flip to `it`
  // when the reason names the minute the gate actually uses.
  it("S1g the before-send-time reason names the minute the gate uses (12-04: 15:45)", () => {
    const r = shouldSendDigest(gateState(null), at(BEFORE, "15:44"));
    expect(r.reason).toBe("Before today's send time (15:45 IST).");
  });
});

/* ───────────────────── seam 2: same-origin → proxy + routes ──────────────── */

const FOREIGN_BODY = "Refused — this request was not addressed to the app on this machine.";
const probe = (url: string, init: { method?: string; host?: string; origin?: string; site?: string } = {}) =>
  new Request(url, {
    method: init.method ?? "GET",
    headers: {
      ...(init.host ? { Host: init.host } : {}),
      ...(init.origin ? { Origin: init.origin } : {}),
      ...(init.site ? { "Sec-Fetch-Site": init.site } : {}),
    },
  });

describe("S2 same-origin.ts → proxy.ts and the route handlers", () => {
  it("S2a proxy: a rebinding Host on the attachments POST and on a page is 403; loopback Hosts pass", async () => {
    const api = proxy(probe("http://evil.example/api/trades/attachments", { method: "POST", host: "evil.example", site: "same-origin" }));
    expect(api?.status).toBe(403);
    expect(await api!.json()).toMatchObject({ code: "FOREIGN_HOST" });
    const page = proxy(probe("http://evil.example/trades", { host: "evil.example" }));
    expect(page?.status).toBe(403);
    expect(await page!.text()).toBe(FOREIGN_BODY);
    expect(proxy(probe("http://127.0.0.1:3000/trades", { host: "127.0.0.1:3000" }))).toBeUndefined();
    expect(proxy(probe("http://localhost:3000/api/trades/attachments", { method: "POST", host: "localhost:3000", site: "same-origin" }))).toBeUndefined();
    expect(proxy(probe("http://tauri.localhost/trades", { host: "tauri.localhost" }))?.status).toBe(403);
  });

  // The rebinding shape every pre-W0 inline copy let through: Origin's host EQUALS Host.
  const rebind = { host: "evil.example", origin: "http://evil.example", site: "same-origin" };

  it("S2b every route that reads the guard refuses an Origin equal to a foreign Host, with its own refusal body", async () => {
    const cases: [string, () => Promise<Response>, Record<string, unknown>][] = [
      ["telegram/alerts POST", () => alerts.POST(probe("http://evil.example/api/telegram/alerts", { method: "POST", ...rebind })), { message: "This door only answers the app itself." }],
      ["live/stream GET", () => stream.GET(probe("http://evil.example/api/live/stream", rebind)), { message: "This stream only answers the app itself." }],
      ["live/feed GET", () => feed.GET(probe("http://evil.example/api/live/feed", rebind)), { message: "This endpoint only answers the app itself." }],
      ["risk/live-desk POST", () => desk.POST(probe("http://evil.example/api/risk/live-desk", { method: "POST", ...rebind })), { message: "This endpoint only answers the app itself." }],
      ["atlas GET", () => atlas.GET(probe("http://evil.example/api/atlas", rebind)), { error: "Cross-origin request refused." }],
    ];
    for (const [name, call, body] of cases) {
      const res = await call();
      expect(res.status, name).toBe(403);
      expect(await res.json(), name).toMatchObject(body);
    }
  });

  it("S2c the app's own origins (127.0.0.1:3000, localhost:3000, tauri.localhost, none) pass the alerts route", async () => {
    for (const origin of ["http://127.0.0.1:3000", "http://localhost:3000", "https://tauri.localhost", undefined]) {
      const host = "127.0.0.1:3000";
      expect(proxy(probe("http://127.0.0.1:3000/api/telegram/alerts", { method: "POST", host, origin, site: "same-origin" }))).toBeUndefined();
      const res = await alerts.POST(probe("http://127.0.0.1:3000/api/telegram/alerts", { method: "POST", host, origin, site: "same-origin" }));
      expect(res.status, String(origin)).toBe(200);
      // Past the guard the JOB answers: a fresh book has Telegram off, refused as a 200 (the route's contract).
      expect(await res.json(), String(origin)).toMatchObject({ ok: true, refused: "telegram-off" });
    }
    // Timeout raised: the alerts job's FIRST run pays its lazy module loads — measured 1.7–3.0 s locally
    // (later calls 2–3 ms). Pre-importing those modules in beforeAll did not move it.
  }, 15_000);
});

/* ──────────────────── seam 3: CSV export → the re-import reader ──────────── */

type Row = { date: string; note: string; amount: number; text: string };
const COLS: ExportColumn<Row>[] = [
  { key: "date", label: "Date" },
  { key: "note", label: "Note" },
  { key: "amount", label: "Amount" },
  { key: "text", label: "Stated" },
];

describe("S3 rowsToCsv → papaparse + generic-map readNumber", () => {
  const rows: Row[] = [
    { date: "2026-12-08", note: "=HYPERLINK(\"http://x\")", amount: -443.14, text: "-1,234.50" },
    { date: "2026-12-08", note: "@SUM(A1)", amount: 1200, text: "-0.25" },
    { date: "2026-12-08", note: "-2+3", amount: -0.5, text: "-5" },
  ];

  it("S3a formula-leading text comes back with a leading ' after a real parse", async () => {
    const csv = await rowsToCsv(COLS, rows);
    const parsed = Papa.parse<Record<string, string>>(csv.trim(), { header: true }).data;
    expect(parsed.map((r) => r.Note)).toEqual(["'=HYPERLINK(\"http://x\")", "'@SUM(A1)", "'-2+3"]);
  });

  it("S3b negative numbers (typed and stated as text) re-import as the same numbers", async () => {
    const csv = await rowsToCsv(COLS, rows);
    const parsed = Papa.parse<Record<string, string>>(csv.trim(), { header: true }).data;
    expect(parsed.map((r) => readNumber(r.Amount))).toEqual([-443.14, 1200, -0.5]);
    expect(parsed.map((r) => readNumber(r.Stated))).toEqual([-1234.5, -0.25, -5]);
    // ("+5" is left unprefixed by the export, but readNumber refuses a leading "+"
    // — a pre-W0 reader limit, reported, not pinned here.)
  });
});
