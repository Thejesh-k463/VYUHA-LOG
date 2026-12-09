import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import calendar from "@/lib/data/market-calendar.json";
import {
  CALENDAR_COVERS_THROUGH,
  CAS_EFFECTIVE_FROM,
  CAS_MEMBERS_AS_OF,
  COVERAGE_WARN_DAYS,
  calendarCoverage,
  casMembership,
  cashMarkMinute,
  classOf,
  derivativeTradingEndsAt,
  expirySettlementOn,
  isMarketOpen,
  isTradingDay,
  liveWindowOn,
  marketOf,
  nseTradingDaysInYear,
  officialCloseAvailableAt,
  phaseAt,
  previousTradingDay,
  sessionFor,
  tradingBandsOn,
  tradingDayStatus,
  type SessionRow,
} from "@/lib/domain/market-calendar";
import { sessionOf, sessionSpanLabel } from "@/lib/analytics/cockpit";
import { calendarCoverageIssue } from "@/lib/analytics/data-quality";
import { shouldSendDigest } from "@/lib/telegram/digest-gate";
import { TELEGRAM_DISCLOSURE } from "@/lib/domain/telegram-disclosure";
import { markAfterIstMin, shouldPersistMark } from "@/lib/quotes/persist-mark";
import { closeReopenMinute } from "@/lib/live/stream-link";
import { isWithinLiveWindow, sessionCloseIso } from "@/lib/quotes/mapping";

/**
 * v4.6.0 W1 — THE MARKET CALENDAR (owner rulings K1–K3, 2026-09-24).
 *
 * SEBI's Closing Auction Session went live 2026-08-03 and the app did not know
 * for 52 days: it saved the day's mark from 15:30 (an F&O stock's PRE-AUCTION
 * price), filed every fill after 15:30 as "outside the session", and kept a
 * sidebar clock that was green on Republic Day. These pins are the spec's W1
 * test list; the scan at the bottom fails on the drift class that produced
 * research R4's rows 14–17.
 */

/** An IST wall-clock instant: `ist("2026-09-25", "15:35")`. */
const ist = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+05:30`);
const hm = (h: number, m: number) => h * 60 + m;
const CAS_STOCK = { symbol: "RELIANCE", exchange: "NSE" as const };
const NON_CAS = { symbol: "IRCTCZZZ", exchange: "NSE" as const }; // not an F&O underlying

describe("the snapshot — shape, provenance, non-overlap", () => {
  const rows = calendar.sessions as unknown as SessionRow[];
  const ids = new Set(calendar.provenance.map((p) => p.id));

  it("carries asOf / capturedAt / coversThrough and a sources digest", () => {
    expect(calendar.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(calendar.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(CALENDAR_COVERS_THROUGH).toBe("2026-12-31");
    expect(calendar.sourcesSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("every session row, holiday and special session names a source in provenance", () => {
    for (const r of rows) expect(ids.has(r.source), `${r.market} ${r.class} ${r.effectiveFrom}`).toBe(true);
    for (const h of calendar.holidays) expect(ids.has(h.source)).toBe(true);
    for (const s of calendar.specialSessions) expect(ids.has(s.source)).toBe(true);
  });

  it("every primary / supporting source carries a sha256; the required six are primary", () => {
    for (const p of calendar.provenance) {
      if (p.sourceKind !== "secondary") expect(p.sha256, p.id).toMatch(/^[0-9a-f]{64}$/);
    }
    const primary = new Set(calendar.provenance.filter((p) => p.sourceKind === "primary").map((p) => p.item));
    for (const item of [1, 2, 3, 4, 5, 7]) expect(primary.has(item), `DOWNLOAD-LIST item ${item}`).toBe(true);
  });

  it("rows of one market × class never overlap in their effective range", () => {
    const key = (r: SessionRow) => `${r.market}|${r.class}`;
    const groups = new Map<string, SessionRow[]>();
    for (const r of rows) groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
    // A "*" row stands for every cash class, so it joins each cash class's group.
    for (const r of rows.filter((x) => x.class === "*")) {
      for (const cls of ["cas_stock", "equity"]) groups.set(`${r.market}|${cls}`, [...(groups.get(`${r.market}|${cls}`) ?? []), r]);
    }
    for (const [k, list] of groups) {
      const sorted = [...list].sort((a, b) => (a.effectiveFrom ?? "").localeCompare(b.effectiveFrom ?? ""));
      for (let i = 1; i < sorted.length; i++) {
        const prevTo = sorted[i - 1].effectiveTo;
        expect(prevTo, `${k}: an open-ended row is followed by another`).not.toBeNull();
        expect(sorted[i].effectiveFrom! > prevTo!, `${k}: ${prevTo} overlaps ${sorted[i].effectiveFrom}`).toBe(true);
      }
    }
  });

  it("phases inside a row are ordered and non-overlapping", () => {
    for (const r of rows) {
      for (let i = 1; i < r.phases.length; i++) expect(r.phases[i].from >= r.phases[i - 1].to, `${r.market} ${r.class}`).toBe(true);
    }
  });

  it("the CAS row starts 2026-08-03 and the revised pre-open row 2026-09-07", () => {
    const cas = rows.filter((r) => r.class === "cas_stock").map((r) => r.effectiveFrom);
    expect(cas).toContain("2026-08-03");
    expect(cas).toContain("2026-09-07");
    expect(CAS_EFFECTIVE_FROM).toBe("2026-08-03");
  });

  // v4.9.0 W0 (design B-CAL D1): membership is a list of DATED snapshots (Q50) —
  // the 2026-09-24 list is kept beside the folder's 2026-12-09 one, so membership
  // stays KNOWN from 2026-09-24 (was: one snapshot dated calendar.asOf).
  it("holds the ~200 F&O underlyings as CAS members, in dated snapshots known from the first one", () => {
    const snaps = calendar.casMembers.snapshots;
    expect(snaps.map((s) => s.asOf)).toEqual(["2026-09-24", calendar.asOf]);
    for (const s of snaps) {
      expect(s.symbols.length).toBeGreaterThan(150);
      expect(s.symbols).toContain("RELIANCE");
    }
    expect(CAS_MEMBERS_AS_OF).toBe("2026-09-24");
  });
  it("a symbol is judged by the snapshot of ITS date: IREDA left F&O on 2026-10-28 (NSE/FAOP/76657)", () => {
    const [old, now] = calendar.casMembers.snapshots;
    expect(old.symbols).toContain("IREDA");
    expect(now.symbols).not.toContain("IREDA");
    expect(casMembership("IREDA", "2026-10-01")).toBe("cas");
    expect(casMembership("IREDA", "2026-12-09")).toBe("not-cas");
  });
});

describe("trading days — holidays, special sessions, coverage", () => {
  it("2026-01-26 (Republic Day) is not a trading day; 2026-02-01 (Budget Sunday) and 2026-11-08 (Muhurat) are", () => {
    expect(isTradingDay("2026-01-26")).toBe(false);
    expect(tradingDayStatus("2026-01-26").reason).toBe("holiday");
    expect(isTradingDay("2026-02-01")).toBe(true);
    expect(tradingDayStatus("2026-02-01").reason).toBe("special");
    expect(isTradingDay("2026-11-08")).toBe(true);
    expect(isTradingDay("2026-11-07")).toBe(false); // a plain Saturday
  });

  it("2026 has 245 weekday sessions — special sessions are NOT counted for annualisation", () => {
    expect(nseTradingDaysInYear(2026)).toBe(245);
    expect(nseTradingDaysInYear(2027)).toBeNull();
  });

  it("previousTradingDay skips holidays and visits a special Sunday", () => {
    expect(previousTradingDay("2026-01-27")).toBe("2026-01-23"); // Tue → past Mon holiday → Fri
    expect(previousTradingDay("2026-02-02")).toBe("2026-02-01"); // Mon → the Budget Sunday
    expect(previousTradingDay("2026-10-05")).toBe("2026-10-01"); // Mon → past Fri 10-02 holiday
  });

  // v4.6.0 audit TI-9: `isCovered`'s `<= CALENDAR_COVERS_THROUGH` → `<` survived,
  // because no case asked about the LAST covered day itself. It is a weekday in
  // this snapshot (checked below, so the pin cannot go vacuous on a weekend
  // coversThrough), and it must answer from the list — verified.
  it("the LAST covered day answers from the bundled list (verified); the day after does not", () => {
    const last = CALENDAR_COVERS_THROUGH;
    const weekday = new Date(`${last}T00:00:00Z`).getUTCDay();
    expect([0, 6], `coversThrough ${last} is a weekend — the pin needs a weekday`).not.toContain(weekday);
    const status = tradingDayStatus(last);
    expect(status.verified).toBe(true);
    expect(["session", "holiday"]).toContain(status.reason);
    const next = new Date(`${last}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const after = tradingDayStatus(next.toISOString().slice(0, 10));
    if (after.reason !== "weekend") expect(after).toMatchObject({ verified: false, reason: "unverified" });
  });

  it("past coversThrough a weekday is a session but NOT verified; a weekend is still closed", () => {
    expect(tradingDayStatus("2027-01-04")).toEqual({ trading: true, verified: false, reason: "unverified", name: null });
    expect(isTradingDay("2027-01-02")).toBe(false);
  });

  it(`Data Quality coverage: ok, then expiring ${COVERAGE_WARN_DAYS} days out, then expired`, () => {
    expect(calendarCoverage("2026-09-25").state).toBe("ok");
    expect(calendarCoverage("2026-11-01").state).toBe("expiring"); // 60 days before 12-31
    expect(calendarCoverage("2026-10-31").state).toBe("ok");
    expect(calendarCoverage("2027-01-01").state).toBe("expired");
  });
});

describe("K3 — marks wait for the official close (the spec's minute pins, 2026-09-25)", () => {
  const D = "2026-09-25"; // a Friday, a trading day
  it("a CAS stock: refused at 15:35, allowed at 15:36", () => {
    expect(officialCloseAvailableAt(D, "NSE_CM", "cas_stock")).toBe(hm(15, 36));
    expect(shouldPersistMark(ist(D, "15:35"), null, CAS_STOCK).code).toBe("before-close");
    expect(shouldPersistMark(ist(D, "15:36"), null, CAS_STOCK).ok).toBe(true);
  });
  it("a non-CAS stock: refused at 15:30, allowed at 15:31", () => {
    expect(officialCloseAvailableAt(D, "NSE_CM", "equity")).toBe(hm(15, 31));
    expect(shouldPersistMark(ist(D, "15:30"), null, NON_CAS).code).toBe("before-close");
    expect(shouldPersistMark(ist(D, "15:31"), null, NON_CAS).ok).toBe(true);
  });
  it("an F&O contract: refused at 15:44, allowed at 15:45", () => {
    const at = officialCloseAvailableAt(D, "NSE_FO", "derivative")!;
    expect(at).toBe(hm(15, 45));
    expect(hm(15, 44) < at && hm(15, 45) >= at).toBe(true);
  });
  it("2026-07-31, before CAS: every stock's mark from 15:31", () => {
    expect(markAfterIstMin("2026-07-31", CAS_STOCK)).toBe(hm(15, 31));
    expect(shouldPersistMark(ist("2026-07-31", "15:31"), null, CAS_STOCK).ok).toBe(true);
  });
  it("between CAS's start and the F&O snapshot membership is UNKNOWN → the later (CAS) minute", () => {
    expect(casMembership("RELIANCE", "2026-08-10")).toBe("unknown");
    expect(classOf("NSE_CM", "RELIANCE", "2026-08-10")).toBe("cash_unknown");
    expect(markAfterIstMin("2026-08-10", NON_CAS)).toBe(hm(15, 36));
    expect(casMembership("RELIANCE", "2026-09-25")).toBe("cas");
    expect(casMembership("IRCTCZZZ", "2026-09-25")).toBe("not-cas");
  });
  it("the desk reconnects once at the LATEST cash mark minute — 15:36 since CAS, 15:31 before", () => {
    expect(closeReopenMinute(D)).toBe(hm(15, 36));
    expect(cashMarkMinute("2026-07-31")).toBe(hm(15, 31));
    expect(closeReopenMinute("2026-09-26")).toBeNull(); // Saturday
  });
  it("a special session with no bundled hours (Muhurat) has no close — refused, never guessed", () => {
    expect(sessionFor("2026-11-08", "NSE_CM", "equity")).toBeNull();
    expect(markAfterIstMin("2026-11-08")).toBeNull();
    expect(shouldPersistMark(ist("2026-11-08", "20:00"), null).code).toBe("before-close");
  });
  it("the Budget Sunday runs normal hours: marks from 15:31 (pre-CAS)", () => {
    expect(shouldPersistMark(ist("2026-02-01", "15:31"), null).ok).toBe(true);
  });
});

describe("the Telegram digest on special weekend sessions", () => {
  const OPEN = { enabled: true, ackVersion: TELEGRAM_DISCLOSURE.version, hasCredentials: true, sendTime: "15:35", lastSentDate: null };
  it("sends on the Budget-day Sunday (normal hours) and not on Muhurat (hours not bundled) or a plain Saturday", () => {
    expect(shouldSendDigest(OPEN, ist("2026-02-01", "16:00")).send).toBe(true);
    expect(shouldSendDigest(OPEN, ist("2026-11-08", "16:00")).send).toBe(false);
    expect(shouldSendDigest(OPEN, ist("2026-09-26", "16:00")).send).toBe(false);
  });
});

describe("sessions and phases", () => {
  it("F&O trades to 15:40 since 2026-08-03 (15:30 before); the headline open answers with it", () => {
    expect(isMarketOpen(ist("2026-09-25", "15:39"))).toBe(true);
    expect(isMarketOpen(ist("2026-09-25", "15:40"))).toBe(false);
    expect(isMarketOpen(ist("2026-07-31", "15:35"))).toBe(false);
    expect(isMarketOpen(ist("2026-01-26", "11:00"))).toBe(false); // Republic Day
  });
  it("a CAS stock is in the auction 15:15–15:35; a non-CAS stock trades continuously to 15:30", () => {
    expect(phaseAt(ist("2026-09-25", "15:20"), "NSE_CM", "cas_stock").phase).toBe("cas");
    expect(phaseAt(ist("2026-09-25", "15:20"), "NSE_CM", "equity").phase).toBe("normal");
    expect(phaseAt(ist("2026-09-25", "15:55"), "NSE_CM", "equity").phase).toBe("postclose");
    expect(phaseAt(ist("2026-09-25", "15:36"), "NSE_FO", "derivative").phase).toBe("fno-extension");
  });
  it("the live window runs 09:00 to the F&O mark minute (15:45) since CAS", () => {
    expect(liveWindowOn("2026-09-25")).toEqual({ startMin: hm(9, 0), endMin: hm(15, 45) });
    expect(isWithinLiveWindow(ist("2026-09-25", "15:45"))).toBe(true);
    expect(isWithinLiveWindow(ist("2026-09-25", "15:46"))).toBe(false);
    expect(isWithinLiveWindow(ist("2026-01-26", "10:00"))).toBe(false);
  });
  it("an EOD bar's asOf is the close instant of its own day and class", () => {
    expect(sessionCloseIso("2026-09-25", CAS_STOCK)).toBe("2026-09-25T15:35:00+05:30");
    expect(sessionCloseIso("2026-09-25", NON_CAS)).toBe("2026-09-25T15:30:00+05:30");
    expect(sessionCloseIso("2026-07-31", CAS_STOCK)).toBe("2026-07-31T15:30:00+05:30");
  });
  it("marketOf reads exchange + segment", () => {
    expect(marketOf("NSE", "eq_delivery")).toBe("NSE_CM");
    expect(marketOf("NSE", "index_option")).toBe("NSE_FO");
    expect(marketOf("NFO")).toBe("NSE_FO");
    expect(marketOf("BSE", "future")).toBe("BSE_FO");
    expect(marketOf("MCX")).toBe("MCX");
    expect(marketOf("CDS")).toBeNull();
  });
});

describe("fills are bucketed by the rules of THEIR date (spec W1)", () => {
  it("2026-07-31 15:25 F&O fill → close; 2026-08-04 15:32 → the closing-auction band", () => {
    expect(sessionOf("15:25", "2026-07-31")).toBe("close");
    expect(sessionOf("15:32", "2026-08-04")).toBe("auction");
    expect(sessionOf("15:32", "2026-07-31")).toBeNull(); // before CAS nothing traded then
  });
  it("15:38 (F&O extension) and 15:55 (post-close) are in session since CAS; 15:45 (transition) is not", () => {
    expect(sessionOf("15:38", "2026-09-25")).toBe("auction");
    expect(sessionOf("15:55", "2026-09-25")).toBe("postclose");
    expect(sessionOf("15:45", "2026-09-25")).toBeNull();
  });
  it("15:30 exactly stays a closing-hour fill on both sides of CAS", () => {
    expect(sessionOf("15:30", "2026-07-31")).toBe("close");
    expect(sessionOf("15:30", "2026-09-25")).toBe("close");
  });
  it("the no-session copy names the real gaps — the 15:40–15:50 transition is not a band", () => {
    expect(sessionSpanLabel("2026-09-25")).toBe("09:00–15:40 or 15:50–16:00");
    expect(sessionSpanLabel("2026-07-31")).toBe("09:00–15:30");
  });
  it("the bands' exchange edges come from the calendar", () => {
    expect(tradingBandsOn("2026-07-31")).toEqual({ preopen: { from: "09:00", to: "09:15" }, continuousEnd: "15:30", auction: null, postclose: null });
    expect(tradingBandsOn("2026-09-25").auction).toEqual({ from: "15:30", to: "15:40" });
  });
});

/*
 * v4.9.0 W0 B-CAL (CR-01/02) — SEBI's 15 Oct 2026 review, live from 2026-12-07: the
 * auction is 15:30–15:40 with matching to 15:45 (NSE/CMTR/77355), derivatives trade
 * to 15:45 (NSE/FAOP/77356). Friday 2026-12-04 is the last old-rule day, Tuesday
 * 2026-12-08 a new-rule day; every pin above (dated before 7 Dec) stays as it was.
 */
describe("the 7 Dec 2026 regime (CAS 2.0) — effective-dated against the old rows", () => {
  const OLD = "2026-12-04";
  const NEW = "2026-12-08";
  it("marks: 12-04 CAS 15:36 / F&O 15:45; 12-08 CAS 15:46 / F&O 15:50 / equity 15:31", () => {
    expect(officialCloseAvailableAt(OLD, "NSE_CM", "cas_stock")).toBe(hm(15, 36));
    expect(officialCloseAvailableAt(OLD, "NSE_FO", "derivative")).toBe(hm(15, 45));
    expect(officialCloseAvailableAt(NEW, "NSE_CM", "cas_stock")).toBe(hm(15, 46));
    expect(officialCloseAvailableAt(NEW, "NSE_FO", "derivative")).toBe(hm(15, 50));
    expect(officialCloseAvailableAt(NEW, "NSE_CM", "equity")).toBe(hm(15, 31));
    expect(shouldPersistMark(ist(NEW, "15:45"), null, CAS_STOCK).code).toBe("before-close");
    expect(shouldPersistMark(ist(NEW, "15:46"), null, CAS_STOCK).ok).toBe(true);
    expect(shouldPersistMark(ist(NEW, "15:31"), null, NON_CAS).ok).toBe(true);
  });
  it("the headline open: 12-08 15:44 open, 15:45 shut; 12-04 15:40 already shut", () => {
    expect(isMarketOpen(ist(NEW, "15:44"))).toBe(true);
    expect(isMarketOpen(ist(NEW, "15:45"))).toBe(false);
    expect(isMarketOpen(ist(OLD, "15:40"))).toBe(false);
  });
  it("a CAS stock trades continuously to 15:30 and is in the auction 15:30–15:45 from 12-07", () => {
    expect(phaseAt(ist(NEW, "15:20"), "NSE_CM", "cas_stock").phase).toBe("normal");
    expect(phaseAt(ist(NEW, "15:42"), "NSE_CM", "cas_stock").phase).toBe("cas");
    expect(phaseAt(ist(NEW, "15:42"), "NSE_FO", "derivative").phase).toBe("fno-extension");
    expect(phaseAt(ist(OLD, "15:20"), "NSE_CM", "cas_stock").phase).toBe("cas");
  });
  it("the live window ends 15:50 and the desk reconnects at 15:46 from 12-07", () => {
    expect(liveWindowOn(NEW)).toEqual({ startMin: hm(9, 0), endMin: hm(15, 50) });
    expect(liveWindowOn(OLD)).toEqual({ startMin: hm(9, 0), endMin: hm(15, 45) });
    expect(cashMarkMinute(NEW)).toBe(hm(15, 46));
    expect(closeReopenMinute(NEW)).toBe(hm(15, 46));
  });
  it("an EOD bar of a CAS stock is dated to the 15:45 close from 12-07", () => {
    expect(sessionCloseIso(NEW, CAS_STOCK)).toBe(`${NEW}T15:45:00+05:30`);
    expect(sessionCloseIso(OLD, CAS_STOCK)).toBe(`${OLD}T15:35:00+05:30`);
  });
  it("fills: 15:35 on 12-08 is the auction band (15:30–15:45), 15:47 is the transition", () => {
    expect(sessionOf("15:35", NEW)).toBe("auction");
    expect(sessionOf("15:44", NEW)).toBe("auction");
    expect(sessionOf("15:47", NEW)).toBeNull();
    expect(tradingBandsOn(NEW).auction).toEqual({ from: "15:30", to: "15:45" });
    expect(sessionSpanLabel(NEW)).toBe("09:00–15:45 or 15:50–16:00");
  });
  it("the digest's fallback send time is the F&O mark minute OF THAT DAY", () => {
    const base = { enabled: true, ackVersion: TELEGRAM_DISCLOSURE.version, hasCredentials: true, lastSentDate: null };
    expect(shouldSendDigest({ ...base, sendTime: "garbage" }, ist(OLD, "15:45")).send).toBe(true);
    expect(shouldSendDigest({ ...base, sendTime: "garbage" }, ist(NEW, "15:49")).send).toBe(false);
    expect(shouldSendDigest({ ...base, sendTime: "garbage" }, ist(NEW, "15:50")).send).toBe(true);
  });
  it("an expiring INDEX contract ceases at 15:30 on its expiry day from 12-07; stock and non-expiring contracts run to 15:45", () => {
    expect(derivativeTradingEndsAt(NEW, "NSE_FO", { index: true, expiresToday: true })).toBe("15:30");
    expect(derivativeTradingEndsAt(NEW, "NSE_FO", { index: true, expiresToday: false })).toBe("15:45");
    expect(derivativeTradingEndsAt(NEW, "NSE_FO", { index: false, expiresToday: true })).toBe("15:45");
    expect(derivativeTradingEndsAt(OLD, "NSE_FO", { index: true, expiresToday: true })).toBe("15:40");
    expect(derivativeTradingEndsAt("2026-12-12", "NSE_FO", { index: true, expiresToday: true })).toBeNull(); // Saturday
  });
  it("expiry settlement: VWAP 15:00–15:30 before CAS, the CAS close 08-03..12-06, VWAP again from 12-07", () => {
    expect(expirySettlementOn("2026-07-28")).toMatchObject({ method: "vwap-last-30-min", window: { from: "15:00", to: "15:30" } });
    expect(expirySettlementOn("2026-11-24")?.method).toBe("cas-close");
    expect(expirySettlementOn("2026-12-06")?.method).toBe("cas-close");
    expect(expirySettlementOn("2026-12-07")).toMatchObject({ method: "vwap-last-30-min", window: { from: "15:00", to: "15:30" } });
  });
  it("CR-04: on 2026-12-09 Data Quality says the calendar runs out in 22 days and that Telegram alerts pause", () => {
    const issue = calendarCoverageIssue("2026-12-09")!;
    expect(calendarCoverage("2026-12-09")).toMatchObject({ state: "expiring", daysLeft: 22 });
    expect(issue.detail).toBe(
      "The bundled market calendar covers through 2026-12-31 (22 days left). After that, weekdays are treated as unverified sessions and Telegram alerts pause until an update brings the next year's exchange holidays.",
    );
    expect(calendarCoverageIssue("2027-01-01")!.detail).toContain("Telegram alerts pause");
  });
  it("2027-01-26 stays an UNVERIFIED session: NSE has issued no 2027 list (nothing is built for 2027)", () => {
    expect(CALENDAR_COVERS_THROUGH).toBe("2026-12-31");
    expect(tradingDayStatus("2027-01-26")).toMatchObject({ verified: false, reason: "unverified" });
  });
});

/*
 * Each bundled source's sha256 equals the hash the session recorded in the folder's
 * MANIFEST.md (`_data/market-calendar-2026-12-09/`, outside the repo — copied here
 * because CI cannot read it). A file swapped under the right name changes the hash.
 */
const MANIFEST_SHA256: Record<string, string> = {
  "01-sebi-cas-circular-2026-01-16.pdf": "cdd882291c3e788e1f8dcf478b4284604e9d939e12adf1b103e6a50a9d618571",
  "02-nse-cas-fno-1540.pdf": "6a6a932e8d656923e813e8539223cfa6dc2b69025d8a772b97c3e8767ee4dcaf",
  "02-nse-cas-fno-1540-V1.pdf": "c7da4fb3a74954903d9ac2106e16f22679654405774df7abe602f369fd1e8377",
  "03-nse-preopen-revised.pdf": "93df41e7f74cd32f5e93a1934b6d33d9f874dc7e778316c02e0e55f016059d71",
  "04-nse-fno-preopen.pdf": "70ebc9384155235a82da92e50171dc6648cb0d62acef9c1c70c8f10cfd5ea212",
  "05-nse-holidays-2026.pdf": "f82ab382878b00080c14dbc08b0c8774295d44495c86879f9b42f48e91e0042b",
  "07-nse-fo-underlyings.csv": "d2fba260d241f737748e7542bbc9f14df705d1b0efdff492a9810deb5875c79b",
  "fo_mktlots-2026-09-24.csv": "bca9d8d06bb61e4e44ebbcacdda64f061d1f4a6b0ebdd0c23c9dad8d5ef88d61",
  "11-sebi-cas-review-2026-10-15.pdf": "b2bd9c92fdc8bd0b0076792a64cc087dd921037085ff402065acafbe3590f244",
  "12-nse-CMTR76963-cas-review-cover-2026-10-16.pdf": "3bc710fad9fb245b2c7d29a33eaba8ae476bee710b3f1dad969252ef3ce02dd2",
  "13-nse-CMTR77355-cas2-sop-cash-2026-11-06.pdf": "436f67ad210501b2500fee99425bc6c15f88e159bf8591ee88b956c50906a5df",
  "13a-nse-CMTR77355-annexA-data-dissemination.xlsx": "ad9336a45b1047c03ff3ce2c832dee05270eaea7f6989fd17e1b1ad37316251f",
  "13b-nse-CMTR77355-annexB-cas2-faq.pdf": "b0f9ac15a0c1f0f0f7550e90203d140f276bfd63ee383f4406bb3dd608329aad",
  "14-nse-FAOP77356-fo-timings-2026-11-06.pdf": "09901017fe3085b89cc234cf9be1bb225462545b4239628d1217c823c9ba679d",
  "15-nse-CMTR77754-cas2-golive-mock-2026-12-03.pdf": "16b68026f1561bcbab2fe69beb0a73a7f1150c3a1bdc6c438a75e75308b7a440",
  "16-nse-CMTR76941-muhurat-2026-cash.pdf": "ce94ee1c54d98eccdf3c30fa0673ae2b6a49ea4ed4a72fb83d826f4359f71d58",
  "17-nse-FAOP76940-muhurat-2026-fo.pdf": "78d97b9c3632d78272a59dd38349ec1124fa6c34b40efe5a77061992cd7478ff",
  "18-nse-FAOP76657-lot-revision-2026-09-30.pdf": "32186bff5a81c7bdd225c2d1ca980f141267e7ae0758010831231484b0cb14a0",
  "18a-nse-FAOP76657-annexure.xlsx": "5fb50dde449468af5676e5c554d2b28686e8d7aed4c1b61b11e2d0cbf9c48d4a",
  "CMTR76170.pdf": "0df3137e0dee76bfbe2dd8afd19e992a2bc84c100b95e5c22af72f7df8c86045",
  "FAOP68747.pdf": "e1b56024a511135ffd5c6c3c097881dd0ac2c37b15b5f61e94fe84e51cf66762",
  "Annexure_FAQs for Pre-Open Session in Equity Derivatives (F&O) Segment.pdf": "444b7b7a85967af57e8158a30db621db26b82d5044dd8c731e38c695466ec3a5",
};

describe("provenance hashes equal the MANIFEST", () => {
  it("every hashed source is in the MANIFEST with the same sha256, and every MANIFEST file is bundled", () => {
    const hashed = (calendar.provenance as { file?: string; sha256?: string }[]).filter((p) => p.sha256);
    const got = Object.fromEntries(hashed.map((p) => [p.file!, p.sha256!]));
    expect(got).toEqual(MANIFEST_SHA256);
  });
});

/* ── The drift class: a timing literal outside the calendar module ─────────── */

const ROOT = path.resolve(__dirname, "..");
/** Files allowed to spell a timing or the IST offset: the calendar and the one IST. */
const ALLOWED = new Set(["lib/domain/market-calendar.ts", "lib/domain/trading-day.ts"]);
const BANNED: [string, RegExp][] = [
  ['a "15:30" string', /["'`]15:30["'`]/],
  ["15 * 60 arithmetic", /\b15\s*\*\s*60\b/],
  ["a second IST offset (330 * 60)", /\b330\s*\*\s*60/],
  ["a second IST offset (5.5 * 60)", /\b5\.5\s*\*\s*60/],
  ["a literal +05:30 offset", /\+05:30/],
];

/** Blank block and line comments (not `//` inside a URL string's `://`). */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

describe("no timing literal outside the calendar (R4 rows 14–17)", () => {
  it("lib / app / components carry none of the banned spellings", () => {
    const hits: string[] = [];
    for (const tree of ["lib", "app", "components"]) {
      for (const rel of readdirSync(path.join(ROOT, tree), { recursive: true }) as string[]) {
        if (!/\.(ts|tsx)$/.test(rel)) continue;
        const file = `${tree}/${rel.replace(/\\/g, "/")}`;
        if (ALLOWED.has(file)) continue;
        const lines = stripComments(readFileSync(path.join(ROOT, file), "utf8")).split("\n");
        lines.forEach((line, i) => {
          for (const [what, re] of BANNED) if (re.test(line)) hits.push(`${file}:${i + 1} — ${what}`);
        });
      }
    }
    expect(hits).toEqual([]);
  });
});
