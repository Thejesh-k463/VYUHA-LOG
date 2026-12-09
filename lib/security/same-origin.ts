/**
 * The ONE same-origin module (v4.9.0 W0 SE-01, owner ruling E2). Pure: no DB,
 * no Next import — `proxy.ts` and every route that checks an origin read it.
 *
 * Two lists, two questions:
 *
 *   HOST   — which server name a request may be ADDRESSED to. The app only
 *            ever listens on loopback, and the desktop shell navigates to
 *            `http://127.0.0.1:{PORT}` on every OS (src-tauri/src/lib.rs), so
 *            the webview sends `Host: 127.0.0.1:<port>`. A DNS-rebinding page
 *            reaches the same socket under ITS name (`Host: evil.example`),
 *            which is what this list refuses. ANY port passes: pinning the
 *            port adds nothing against rebinding and would couple this to the
 *            port choice (3000 sidecar + dev, 3100 Playwright, 3214 demo,
 *            3011 tests).
 *   ORIGIN — which page may WRITE. The HOST list plus `tauri.localhost`, the
 *            Tauri asset origin; that one is never a valid Host.
 *
 * Matching is an EXACT hostname compare after URL parsing — never a suffix or
 * a regex — and a value carrying userinfo / path / query / fragment / space is
 * refused before parsing (`evil@127.0.0.1` parses to hostname `127.0.0.1`).
 */

const HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const ORIGINS = new Set([...HOSTS, "tauri.localhost"]);

/** Characters a bare `host[:port]` never contains. */
const NOT_A_HOST = /[@/?#\\\s]/;

/** The lower-cased hostname of `host[:port]`, or null when it is not one. */
function hostnameOf(host: string): string | null {
  if (!host || NOT_A_HOST.test(host)) return null;
  try {
    const url = new URL(`http://${host}`);
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Is this `Host` header value one the app answers to? Absent/empty → false. */
export function isAllowedHost(host: string | null | undefined): boolean {
  if (host == null) return false;
  const name = hostnameOf(host.trim());
  return name !== null && HOSTS.has(name);
}

/** Is this `Origin` header value one of the app's own pages? */
export function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.username || url.password) return false;
    return ORIGINS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Route-level same-origin check. A DENY of the known-cross-origin case, not an
 * allow-list of one fixed origin: a same-origin `fetch` / `EventSource` from the
 * page sends no `Origin` at all, so requiring one would refuse the app itself.
 * It does NOT require a Host — the proxy owns that question (and unit tests
 * build Requests without one). The old "Origin host equals the Host header"
 * branch is gone: it trusted two attacker-controlled values at once.
 */
export function isSameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  return isAllowedOrigin(origin);
}

export const CROSS_ORIGIN_MESSAGE = "Cross-origin request refused.";
