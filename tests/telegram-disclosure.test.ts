import { describe, expect, it } from "vitest";
import {
  TELEGRAM_DISCLOSURE,
  TELEGRAM_TEST_MESSAGE,
  isTelegramAckCurrent,
  telegramGate,
} from "@/lib/domain/telegram-disclosure";
import { DEFAULT_SEND_TIME, parseSendTime, shouldSendDigest, type DigestGateState } from "@/lib/telegram/digest-gate";
import { PRESCRIPTIVE_LANGUAGE } from "@/lib/intelligence/insight";

/**
 * The disclosure is a RECORD, not decoration: consent is stored against its
 * version, the server gate quotes its sentences, and every digest carries its
 * footer. So the const is pinned — a drive-by edit that softens a risk or
 * changes the version semantics must redden here, deliberately.
 */

describe("TELEGRAM_DISCLOSURE is pinned", () => {
  it("is version 2 (an integer — bump ONLY for a materially changed risk)", () => {
    // 1 → 2 in v4.7.0 wave C5: the stop/target alert path is a NEW risk (a
    // live-feed request about once a minute during market hours, every
    // account, an account name in the message) that the v1 statement never
    // named. Literal on purpose — a pin that followed the constant would go
    // green the moment someone put the number back.
    expect(TELEGRAM_DISCLOSURE.version).toBe(2);
    expect(Number.isInteger(TELEGRAM_DISCLOSURE.version)).toBe(true);
  });

  it("refuses an install that accepted v1 — the digest-only statement does not cover alerts", () => {
    // 1 is the value sitting in `settings.telegram_ack_version` on every
    // install that turned the digest on before v4.7.0. It must close the gate
    // for BOTH paths until the user re-reads (owner answer TG6: the strip).
    expect(isTelegramAckCurrent(1)).toBe(false);
    const g = telegramGate({ enabled: true, ackVersion: 1 });
    expect(g.allowed).toBe(false);
    expect(g.reason).toMatch(/changed since you accepted/i);
  });

  it("v2 states the alert path truthfully: opt-in Pro, cadence, contents, caps, best-effort", () => {
    const head = `${TELEGRAM_DISCLOSURE.title} ${TELEGRAM_DISCLOSURE.intro}`;
    expect(head, "the title/intro must name BOTH paths").toMatch(/digest/i);
    expect(head).toMatch(/stop\/target alerts/i);
    expect(head).toMatch(/Pro/);

    const alert = TELEGRAM_DISCLOSURE.risks.find((r) => /stop\/target alerts/i.test(r.title));
    expect(alert, "the alert risk item is gone").toBeDefined();
    const body = alert!.body;
    expect(body).toMatch(/^Only if you turn them on \(Pro\)/);
    expect(body).toContain("about once a minute while Vyuha is open, minimised included");
    expect(body).toContain("never in the pre-open");
    expect(body).toContain("in every account");
    expect(body).toContain("stops, trailing stops and targets you recorded");
    expect(body).toContain("The end-of-day feed gives no alerts");
    expect(body).toContain("the time of the check in IST");
    expect(body).toContain("the feed's name");
    expect(body).toContain("when you have more than one account, the account's name");
    expect(body).toContain("never a quantity and never a rupee figure");
    expect(body).toContain("At most 20 alerts a day, then one summary line");
    expect(body).toContain("one alert per trade per kind per day");
    // "checked", never "as of": the adapters stamp receipt time (review R2).
    expect(body).not.toMatch(/\bas of\b/i);

    const all = TELEGRAM_DISCLOSURE.risks.map((r) => r.body).join(" ");
    expect(all).toMatch(/risk control/);
    expect(all).toMatch(/a blocked Telegram means no alert/);
  });

  it("carries no prescriptive language anywhere a user reads it", () => {
    const text = [
      TELEGRAM_DISCLOSURE.title,
      TELEGRAM_DISCLOSURE.intro,
      ...TELEGRAM_DISCLOSURE.risks.flatMap((r) => [r.title, r.body]),
      ...TELEGRAM_DISCLOSURE.refusals,
    ].join(" ");
    expect(text).not.toMatch(PRESCRIPTIVE_LANGUAGE);
  });

  it("names the three load-bearing risks: Telegram's servers, the India block, own-risk delivery", () => {
    const all = TELEGRAM_DISCLOSURE.risks.map((r) => `${r.title} ${r.body}`).join(" ");
    expect(all).toMatch(/Telegram's (own )?servers|transits Telegram/i);
    expect(all).toMatch(/blocked .* India|India .* blocked/i);
    expect(all).toMatch(/at your own risk/i);
    expect(all).toMatch(/in-app notice|degrades to an in-app/i);
    expect(all).toMatch(/no proxies/i);
  });

  it("risk #4 tells the retry truth: a failed send retries at the NEXT LAUNCH, not tomorrow", () => {
    // The code deliberately does not stamp on a failed send, so the next
    // launch the same day retries — "stops until tomorrow" contradicted it.
    const all = TELEGRAM_DISCLOSURE.risks.map((r) => r.body).join(" ");
    expect(all).toMatch(/until the next launch/i);
    expect(all).not.toMatch(/until tomorrow/i);
  });

  it("points at the card's real home — Settings → Alerts, not Integrations", () => {
    // The Telegram card renders under its own "Alerts — Telegram"
    // card on /settings; OpenAlgo is the thing under Integrations.
    expect(telegramGate({ enabled: false, ackVersion: null }).reason).toContain("Settings → Alerts");
    expect(telegramGate({ enabled: true, ackVersion: null }).reason).toContain("Settings → Alerts");
    const noCreds = shouldSendDigest({ ...OPEN, hasCredentials: false }, WED_1600_IST);
    expect(noCreds.reason).toContain("Settings → Alerts");
    for (const text of [
      telegramGate({ enabled: false, ackVersion: null }).reason,
      telegramGate({ enabled: true, ackVersion: null }).reason,
      noCreds.reason,
    ]) {
      expect(text).not.toContain("Integrations");
    }
  });

  it("pins the footer and the test message verbatim", () => {
    expect(TELEGRAM_DISCLOSURE.footer).toBe("Your own recorded data. Not investment advice.");
    expect(TELEGRAM_TEST_MESSAGE).toBe("✅ Vyuha connected — test alert");
  });
});

describe("telegramGate — enabling without a current ack is refused (the openAlgoGate rule)", () => {
  it("refuses while off, whatever the ack says", () => {
    expect(telegramGate({ enabled: false, ackVersion: null }).allowed).toBe(false);
    expect(telegramGate({ enabled: false, ackVersion: TELEGRAM_DISCLOSURE.version }).allowed).toBe(false);
  });
  it("refuses on with NO ack — this is the 403 the toggle route returns", () => {
    const g = telegramGate({ enabled: true, ackVersion: null });
    expect(g.allowed).toBe(false);
    expect(g.reason).toMatch(/read it again|disclosure/i);
  });
  it("refuses on with a STALE ack (an older version's acceptance does not carry)", () => {
    expect(telegramGate({ enabled: true, ackVersion: 0 }).allowed).toBe(false);
    expect(isTelegramAckCurrent(TELEGRAM_DISCLOSURE.version + 1)).toBe(false);
  });
  it("allows only enabled AND current ack", () => {
    expect(telegramGate({ enabled: true, ackVersion: TELEGRAM_DISCLOSURE.version })).toEqual({ allowed: true });
  });
});

// ---------------------------------------------------------------------------
// Digest gate — every precondition blocks alone. 2026-09-02 is a Wednesday;
// 16:00 IST = 10:30 UTC.
// ---------------------------------------------------------------------------

const OPEN: DigestGateState = {
  enabled: true,
  ackVersion: TELEGRAM_DISCLOSURE.version,
  hasCredentials: true,
  sendTime: "15:35",
  lastSentDate: null,
};
const WED_1600_IST = new Date("2026-09-02T10:30:00Z");

describe("shouldSendDigest — each precondition blocks on its own", () => {
  it("sends when everything holds, stamping the IST date", () => {
    const r = shouldSendDigest(OPEN, WED_1600_IST);
    expect(r.send).toBe(true);
    expect(r.today).toBe("2026-09-02");
  });

  it("blocks when disabled", () => {
    const r = shouldSendDigest({ ...OPEN, enabled: false }, WED_1600_IST);
    expect(r.send).toBe(false);
    expect(r.reason).toMatch(/off/i);
  });

  it("blocks on a missing or stale ack — consent is checked at SEND time, not only at enable", () => {
    expect(shouldSendDigest({ ...OPEN, ackVersion: null }, WED_1600_IST).send).toBe(false);
    expect(shouldSendDigest({ ...OPEN, ackVersion: 0 }, WED_1600_IST).send).toBe(false);
  });

  it("blocks without credentials", () => {
    const r = shouldSendDigest({ ...OPEN, hasCredentials: false }, WED_1600_IST);
    expect(r.send).toBe(false);
    expect(r.reason).toMatch(/token|setup/i);
  });

  it("blocks on a weekend, in IST terms", () => {
    // Saturday 2026-09-05 16:00 IST.
    const sat = shouldSendDigest(OPEN, new Date("2026-09-05T10:30:00Z"));
    expect(sat.send).toBe(false);
    expect(sat.reason).toMatch(/weekend/i);
    // 20:00 UTC Friday is already 01:30 IST Saturday — the IST day decides.
    expect(shouldSendDigest(OPEN, new Date("2026-09-04T20:00:00Z")).send).toBe(false);
  });

  it("blocks before the configured send time and opens at it", () => {
    // 15:00 IST = 09:30 UTC.
    expect(shouldSendDigest(OPEN, new Date("2026-09-02T09:30:00Z")).send).toBe(false);
    // 15:35 IST exactly = 10:05 UTC.
    expect(shouldSendDigest(OPEN, new Date("2026-09-02T10:05:00Z")).send).toBe(true);
    // A custom later time is honoured.
    expect(shouldSendDigest({ ...OPEN, sendTime: "20:00" }, WED_1600_IST).send).toBe(false);
    expect(shouldSendDigest({ ...OPEN, sendTime: "20:00" }, new Date("2026-09-02T14:35:00Z")).send).toBe(true);
  });

  it("blocks when today's digest was already sent — the once-per-day guard", () => {
    const r = shouldSendDigest({ ...OPEN, lastSentDate: "2026-09-02" }, WED_1600_IST);
    expect(r.send).toBe(false);
    expect(r.reason).toMatch(/already sent/i);
    // Yesterday's stamp does NOT block — this is the catch-up-on-next-launch.
    expect(shouldSendDigest({ ...OPEN, lastSentDate: "2026-09-01" }, WED_1600_IST).send).toBe(true);
  });

  it("falls back to the calendar default (the day's F&O mark minute; DEFAULT_SEND_TIME 15:50 since migration 0082) on an unparseable send time instead of never sending", () => {
    expect(parseSendTime("banana")).toBeNull();
    expect(parseSendTime("25:00")).toBeNull();
    // 15:45 until v4.9.0 W0; SEBI's CAS review (effective 2026-12-07) moved the F&O close to 15:45 → mark 15:50.
    expect(parseSendTime(DEFAULT_SEND_TIME)).toBe(15 * 60 + 50);
    expect(shouldSendDigest({ ...OPEN, sendTime: "banana" }, WED_1600_IST).send).toBe(true);
    expect(shouldSendDigest({ ...OPEN, sendTime: "banana" }, new Date("2026-09-02T09:30:00Z")).send).toBe(false);
  });
});

/**
 * v4.7.0 release audit DC-A3 / RN-4: the client README's "What each request
 * carries" row still closed on "The polling starts when the desk opens and stops
 * when it closes; nothing runs in the background" — false once Telegram
 * stop/target alerts (C5) are on, which ask the same bridge about once a minute
 * on any screen. The row gains the exception, dated like its neighbour's
 * "Since v4.7.0" note, and keeps the true part: nothing about the book is sent.
 */
describe("client README: the OpenAlgo request row names the alert exception (DC-A3)", () => {
  it("the 'What each request carries' row states the C5 background check and what it carries", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const readme = fs.readFileSync(path.join(process.cwd(), "docs/client/README.md"), "utf8");
    const row = readme.split(/\r?\n/).find((l) => l.startsWith("| **What each request carries"));
    expect(row, "the row is gone").toBeDefined();
    expect(row).toMatch(/\*Since v4\.7\.0:\*/);
    expect(row).toMatch(/Telegram stop\/target alerts/);
    expect(row).toMatch(/about once a minute during market hours/);
    expect(row).toMatch(/minimised included/);
    expect(row).toMatch(/the same API key and the same symbols and exchanges/);
  });
});
