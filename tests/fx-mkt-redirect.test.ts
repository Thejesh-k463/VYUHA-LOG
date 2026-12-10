import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 release-audit fix lane FX-MKT, item 2 (security-A SCA-C18): every NSE
 * archive fetch refuses redirects. With fetch's default `redirect: "follow"` a
 * 3xx to another host (www.nseindia.com, or anywhere) would make a request the
 * egress guard — which checks URL literals only — never saw. `redirect:
 * "manual"`: any 3xx is a FAILED fetch, never followed and never retried.
 * `fetch` is STUBBED; nothing touches the network. One temp DB per file (both
 * modules import lib/db).
 */

let t: TempDb;
let fo: typeof import("@/lib/jobs/fo-bhavcopy");
let mtm: typeof import("@/lib/jobs/auto-mtm");

beforeAll(async () => {
  t = await openTempDb("fx-mkt-redirect");
  fo = await import("@/lib/jobs/fo-bhavcopy");
  mtm = await import("@/lib/jobs/auto-mtm");
});
afterAll(() => t.cleanup());
afterEach(() => vi.unstubAllGlobals());

/** A stub that answers 302 → www.nseindia.com and records every init it was handed. */
function redirecting() {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 302, headers: { location: "https://www.nseindia.com/elsewhere" } });
  }) as typeof fetch;
  vi.stubGlobal("fetch", f);
  return calls;
}

describe("SCA-C18 — NSE archive fetches never follow a redirect", () => {
  it("getNseArchive (F&O marks + ban list): asks for redirect 'manual'; a 302 is failed, requested once", async () => {
    const calls = redirecting();
    const got = await fo.getNseArchive("https://nsearchives.nseindia.com/content/fo/x.csv", { sleep: async () => {} });
    expect(got.status).toBe("failed");
    expect(got.status === "failed" && got.detail).toMatch(/302/);
    expect(calls).toHaveLength(1); // a redirect is not a transient error: no retry
    expect(calls[0].init?.redirect).toBe("manual");
    expect(calls.every((c) => !c.url.includes("www.nseindia.com"))).toBe(true);
  });

  it("auto-MTM bhavcopy fetch: asks for redirect 'manual' on both rungs; a 302 is no file", async () => {
    const calls = redirecting();
    const got = await mtm.fetchBhavcopyForDate("2026-12-08");
    expect(got).toBeNull();
    expect(calls.length).toBe(2); // UDiFF, then the legacy fallback
    expect(calls.map((c) => c.init?.redirect)).toEqual(["manual", "manual"]);
  });
});
