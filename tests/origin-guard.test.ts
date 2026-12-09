import { describe, expect, it } from "vitest";
import { isCrossSiteWrite, proxy } from "@/proxy";
import { isAllowedHost, isAllowedOrigin, isSameOrigin } from "@/lib/security/same-origin";
import { isSameOrigin as atlasIsSameOrigin, CROSS_ORIGIN_MESSAGE } from "@/app/api/atlas/origin";

/**
 * The cross-site write guard (proxy.ts).
 *
 * Before it, `/api/import/remove-broker` executed for anyone: `Request.json()`
 * ignores `Content-Type`, so a `text/plain` POST is a CORS *simple* request —
 * no preflight to refuse — and any page open in the user's browser could empty
 * a broker out of the journal while the app was running. The attacker never
 * needs to read the reply; the damage is that the route runs.
 *
 * Synthetic requests only: the decision is a pure function of the method and
 * the `Sec-Fetch-Site` header the browser sets, so no server is needed to
 * prove it.
 */

const REMOVE = "http://localhost:3000/api/import/remove-broker";

// v4.9.0 W0 SE-01 (owner ruling E2): the proxy now refuses an absent Host, so
// these synthetic requests carry the loopback Host a real client sends.
const req = (method: string, site: string | null) =>
  new Request(REMOVE, {
    method,
    headers: {
      Host: "localhost:3000",
      "Content-Type": "text/plain",
      ...(site === null ? {} : { "Sec-Fetch-Site": site }),
    },
    ...(method === "GET" || method === "HEAD" ? {} : { body: JSON.stringify({ accountId: 1, broker: "paytm", confirm: true }) }),
  });

describe("isCrossSiteWrite — the decision", () => {
  it("refuses a mutating request that another site's page initiated", () => {
    for (const method of ["POST", "PATCH", "PUT", "DELETE", "post", "delete"]) {
      for (const site of ["cross-site", "same-site", "CROSS-SITE", " cross-site "]) {
        expect(isCrossSiteWrite(method, site), `${method} ${site}`).toBe(true);
      }
    }
  });

  it("allows the app's own writes, address-bar navigations, and header-less callers", () => {
    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      // The Tauri WebView2 shell and Playwright both drive the app's own
      // origin (playwright.config.ts pins baseURL http://localhost:3100 and the
      // Tauri window loads the same server), so their fetches are same-origin.
      expect(isCrossSiteWrite(method, "same-origin")).toBe(false);
      expect(isCrossSiteWrite(method, "none")).toBe(false);
      // Node, curl and this test suite send no such header at all.
      expect(isCrossSiteWrite(method, null)).toBe(false);
    }
  });

  it("never blocks a read — a cross-site GET changes nothing and cannot be read back", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(isCrossSiteWrite(method, "cross-site")).toBe(false);
    }
  });
});

describe("proxy — the response", () => {
  it("answers 403 CROSS_SITE and does not fall through to the route", async () => {
    const res = proxy(req("POST", "cross-site"));
    expect(res).toBeDefined();
    expect(res!.status).toBe(403);
    expect(await res!.json()).toMatchObject({ ok: false, code: "CROSS_SITE" });
  });

  it("passes the honest callers through untouched", () => {
    expect(proxy(req("POST", "same-origin"))).toBeUndefined();
    expect(proxy(req("POST", null))).toBeUndefined();
    expect(proxy(req("GET", "cross-site"))).toBeUndefined();
  });
});

// ── v4.9.0 W0 SE-01 (owner ruling E2): the Host allow-list on EVERY path ────
// A DNS-rebinding page reaches 127.0.0.1 under its own name, so its requests
// carry `Host: evil.example`. Until E2 only /api was judged, and only on
// Sec-Fetch-Site: a GET of /trades (HTML + RSC carry the journal) and a
// server-action POST (a POST to the PAGE route) were never seen.

const at = (url: string, method: string, host: string | null, extra: Record<string, string> = {}) =>
  new Request(url, {
    method,
    headers: { ...(host === null ? {} : { Host: host }), ...extra },
    ...(method === "GET" || method === "HEAD" ? {} : { body: "[]" }),
  });

const PATHS = ["/", "/trades", "/api/trades/page", "/api/import/remove-broker", "/_next/static/chunks/x.js"];
const METHODS = ["GET", "POST"];
const FOREIGN = ["evil.example", "evil.example:3000", "127.0.0.1.evil.example:3000", "localhost.evil.example", "evil@127.0.0.1:3000", "127.0.0.1:3000/x", "tauri.localhost", "0.0.0.0:3000", "", "  "];
const LOOPBACK = ["localhost", "localhost:3000", "LOCALHOST:3100", "127.0.0.1:3000", "127.0.0.1:3011", "127.0.0.1:3214", "[::1]:3000", "[::1]"];

describe("proxy — host × path × method", () => {
  it.each(FOREIGN.flatMap((h) => PATHS.flatMap((p) => METHODS.map((m) => [h, p, m] as const))))(
    "foreign Host %j on %s %s → 403",
    async (host, path, method) => {
      const res = proxy(at(`http://127.0.0.1:3000${path}`, method, host));
      expect(res, `${method} ${path} Host ${host}`).toBeDefined();
      expect(res!.status).toBe(403);
      if (path.startsWith("/api/")) expect(await res!.json()).toMatchObject({ ok: false, code: "FOREIGN_HOST" });
      else expect(res!.headers.get("content-type")).toMatch(/^text\/plain/);
      expect(res!.headers.get("location")).toBeNull();
    },
  );

  it.each(PATHS.flatMap((p) => METHODS.map((m) => [p, m] as const)))("absent Host on %s %s → 403", (path, method) => {
    const res = proxy(at(`http://127.0.0.1:3000${path}`, method, null));
    expect(res?.status).toBe(403);
  });

  it.each(LOOPBACK.flatMap((h) => PATHS.flatMap((p) => METHODS.map((m) => [h, p, m] as const))))(
    "loopback Host %j on %s %s passes (any port)",
    (host, path, method) => {
      expect(proxy(at(`http://127.0.0.1:3000${path}`, method, host, { "Sec-Fetch-Site": "same-origin" }))).toBeUndefined();
    },
  );

  it("pages and GETs are judged on Host only — the shell's cross-site first navigation still loads", () => {
    expect(proxy(at("http://127.0.0.1:3000/", "GET", "127.0.0.1:3000", { "Sec-Fetch-Site": "cross-site" }))).toBeUndefined();
  });

  it("the cross-site write check still runs after the Host check, on pages (server actions) too", async () => {
    const res = proxy(at("http://127.0.0.1:3000/trades", "POST", "127.0.0.1:3000", { "Sec-Fetch-Site": "cross-site" }));
    expect(res?.status).toBe(403);
    expect(await res!.json()).toMatchObject({ code: "CROSS_SITE" });
  });

  it("reads Host only — a loopback X-Forwarded-Host does not rescue a foreign Host", () => {
    const res = proxy(at("http://127.0.0.1:3000/trades", "GET", "evil.example", { "X-Forwarded-Host": "127.0.0.1:3000" }));
    expect(res?.status).toBe(403);
  });
});

describe("lib/security/same-origin — the two lists", () => {
  it("HOST: loopback names on any port, exact match, case-insensitive; tauri.localhost is never a Host", () => {
    for (const h of LOOPBACK) expect(isAllowedHost(h), h).toBe(true);
    for (const h of FOREIGN) expect(isAllowedHost(h), h).toBe(false);
    expect(isAllowedHost(null)).toBe(false);
    expect(isAllowedHost(undefined)).toBe(false);
  });

  it("ORIGIN: the HOST list plus tauri.localhost; a foreign origin or one with userinfo is refused", () => {
    for (const o of ["http://localhost:3000", "http://127.0.0.1:3100", "http://[::1]:3000", "http://tauri.localhost", "https://tauri.localhost"]) {
      expect(isAllowedOrigin(o), o).toBe(true);
    }
    for (const o of ["https://evil.example", "http://127.0.0.1.evil.example", "http://evil@127.0.0.1:3000", "null", "garbage"]) {
      expect(isAllowedOrigin(o), o).toBe(false);
    }
  });

  it("routes do NOT require a Host, and the old 'Origin equals Host' branch is gone", () => {
    const r = (h: Record<string, string>) => new Request("http://127.0.0.1:3000/api/live/stream", { headers: h });
    expect(isSameOrigin(r({}))).toBe(true);
    expect(isSameOrigin(r({ "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(isSameOrigin(r({ "sec-fetch-site": "cross-site" }))).toBe(false);
    // A rebinding page: its Origin and the Host it sends name the SAME foreign site.
    expect(isSameOrigin(r({ host: "evil.example:3000", origin: "http://evil.example:3000" }))).toBe(false);
    expect(isSameOrigin(r({ origin: "http://tauri.localhost" }))).toBe(true);
  });

  it("app/api/atlas/origin.ts is the same function, re-exported", () => {
    expect(atlasIsSameOrigin).toBe(isSameOrigin);
    expect(CROSS_ORIGIN_MESSAGE).toBe("Cross-origin request refused.");
  });
});
