import { NextResponse } from "next/server";
import { isAllowedHost } from "@/lib/security/same-origin";

/**
 * Request-boundary guard on EVERY path: the Host allow-list (v4.9.0 W0 SE-01,
 * below `proxy`), then this cross-site write guard (v3.8 fix wave, first
 * written for `/api` only — its story follows).
 *
 * ── The hole ────────────────────────────────────────────────────────────────
 *
 * The journal serves its API on localhost with no origin check anywhere, and
 * `Request.json()` does not care what `Content-Type` says. So a `text/plain`
 * POST is a CORS *simple* request — no preflight, no opt-in from us — and any
 * web page the user happens to have open can reach a destructive route while
 * the app is running:
 *
 *     fetch("http://localhost:3000/api/import/remove-broker", {
 *       method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain" },
 *       body: JSON.stringify({ accountId: 1, broker: "paytm", confirm: true }),
 *     })
 *
 * The attacker never reads the reply — the damage is that the route RUNS.
 *
 * ── The check ───────────────────────────────────────────────────────────────
 *
 * `Sec-Fetch-Site` is set by the browser, cannot be forged from page script
 * (it is a forbidden header name), and states the relationship between the
 * initiator and the target:
 *
 *   same-origin  the app's own fetch                → allow
 *   none         typed in the address bar, a tool   → allow
 *   same-site / cross-site  another page's fetch    → 403
 *
 * An ABSENT header is allowed on purpose. Node, curl, the test suite and the
 * Tauri shell's own non-browser requests send no such header, and every browser
 * that could mount the attack above has sent it since 2020 — so treating
 * "absent" as hostile would break the honest callers while stopping nobody.
 * The guard is a lock on the browser door, not an authentication scheme.
 *
 * Reads are left alone: a cross-site GET cannot change anything, and its reply
 * is unreadable to the attacker without CORS headers, which we never send.
 *
 * ── Convention note ─────────────────────────────────────────────────────────
 *
 * Next 16 renamed the `middleware` file convention to `proxy` and deprecated
 * the old name (node_modules/next/dist/docs/01-app/02-guides/upgrading/version-16.md
 * §"`middleware` to `proxy`"). This file is therefore `proxy.ts` with a `proxy`
 * export; it is the same request-boundary hook the fix asked for.
 */

/** Methods that can change the journal. */
const MUTATING = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/** Values of `Sec-Fetch-Site` that mean "not another site's page". */
const TRUSTED_SITE = new Set(["same-origin", "none"]);

/**
 * The whole decision, as a pure function of (method, header) so it can be
 * exercised without a server. `null` header means the request carried none.
 */
export function isCrossSiteWrite(method: string, secFetchSite: string | null): boolean {
  if (!MUTATING.has(method.toUpperCase())) return false;
  if (secFetchSite === null) return false;
  return !TRUSTED_SITE.has(secFetchSite.trim().toLowerCase());
}

/**
 * v4.9.0 W0 SE-01 (owner ruling E2) — the Host allow-list, judged FIRST and on
 * EVERY path. Until then only `/api/*` was seen here, so a DNS-rebinding page
 * (attacker's name, resolved to 127.0.0.1) could GET `/trades` — the HTML and
 * RSC payload carry the journal — and POST a server action, which is a POST to
 * the PAGE route (proxy.md: "Server Functions … are handled as POST requests to
 * the route where they are used"). A rebinding request carries the attacker's
 * name in `Host`; the browser cannot be made to send ours.
 *
 * Only `Host` is read — never `x-forwarded-host` or `nextUrl` (both derive from
 * or override it). An ABSENT Host is refused too: every HTTP/1.1 client sends
 * one. Pages and GETs are judged on Host ONLY — the desktop shell's first
 * navigation is cross-site (`./loading` → 127.0.0.1), so a Sec-Fetch-Site rule
 * on GETs would blank the app. The allow-list lives in lib/security/same-origin.ts.
 */
function foreignHost(request: Request): NextResponse {
  const { pathname } = new URL(request.url);
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return NextResponse.json(
      { ok: false, code: "FOREIGN_HOST", message: "Refused — this request was not addressed to the app on this machine." },
      { status: 403 },
    );
  }
  return new NextResponse("Refused — this request was not addressed to the app on this machine.", {
    status: 403,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export function proxy(request: Request): NextResponse | undefined {
  if (!isAllowedHost(request.headers.get("host"))) return foreignHost(request);
  if (!isCrossSiteWrite(request.method, request.headers.get("sec-fetch-site"))) return undefined;
  return NextResponse.json(
    {
      ok: false,
      code: "CROSS_SITE",
      message: "Refused — this request came from another site. Nothing was changed.",
    },
    { status: 403 },
  );
}

export default proxy;

// No `config.matcher` (v4.9.0 W0 SE-01): without one the proxy runs on EVERY
// request (proxy.md §matcher) — pages, server-action POSTs, `/api/*`, `_next/*`.
// A matcher that excluded a path would also skip its server actions (proxy.md
// "Good to know"), so there is deliberately nothing to keep in sync.
// Note: `next.config.ts` `headers()` and `redirects()` run BEFORE the proxy
// (proxy.md §Execution order), so a hub legacy path answers its 307 to any Host
// — it carries no journal data, and the destination is refused here.
