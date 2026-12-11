import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Egress guard — makes the privacy claim enforceable.
 *
 * lib/domain/help-content.ts ("WHAT LEAVES THE MACHINE") and
 * lib/domain/pricing.ts promise: no telemetry, and the only self-initiated
 * outbound call is the launch-time update / revocation check; everything else
 * is user-triggered. Nothing enforced that — a stray analytics `fetch()` in a
 * component would have shipped without a test going red.
 *
 * This is a SOURCE scan (the capital-fallback-guard style): it walks lib/,
 * app/, components/ and src-tauri/, extracts every outbound call site
 * (`fetch`, `new WebSocket`, `node:https`) plus every absolute-URL literal in
 * Rust and the Tauri config, and asserts each destination host — or, for
 * dynamic-URL call sites, each call-site FILE — is on the allowlist below,
 * with the reason it is allowed written next to it. Adding a fetch to a new
 * host, a WebSocket, an http-client dependency, or a `node:https` import in a
 * new file fails this test until the entry (and its WHY) is added here.
 *
 * Relative `fetch("/api/…")` is same-origin (the app's own route handlers),
 * not egress, and is deliberately not flagged.
 */

const root = process.cwd();

// ---------------------------------------------------------------------------
// The allowlist. Every entry carries its WHY — an entry without a reason is a
// review comment waiting to happen.
// ---------------------------------------------------------------------------

/** Literal destination hosts that may appear at an egress call site or in the
 *  Tauri layer. host → why it is allowed. (The web-only hosts are WEB_SCOPED_HOSTS
 *  below, merged into HOST_ALLOWED for the scan.) */
const ALLOWED_HOSTS: Record<string, string> = {
  "tauri.localhost":
    "NOT network egress — the Tauri 2 webview's own local origin on Windows (src-tauri/src/lib.rs:358-361 `local_page`, v4.9.0 W1 B-START): the shell navigates to its bundled loading/ pages, which Tauri serves in-process; no DNS lookup or socket leaves the machine.",
  "api.dhan.co":
    "Dhan v2 tradebook pull (lib/import/api/dhan.ts) — user-triggered broker import, sends only the user's own token.",
  "auth.dhan.co":
    "Dhan PIN+TOTP token mint (lib/import/api/dhan.ts, v3.6.0 decision #2) — user-triggered; sends only the user's own client ID, PIN and a freshly computed TOTP code to Dhan's own auth host.",
  "api.kite.trade":
    "Zerodha Kite trades pull (lib/import/api/kite.ts) — user-triggered broker import.",
  "api.upstox.com":
    "Upstox trades pull (lib/import/api/upstox.ts) — user-triggered; goes over node:https family:4 for the Static-IP gate.",
  "apiconnect.angelone.in":
    "Angel One SmartAPI login + tradebook (lib/import/api/angelone.ts) — user-triggered broker import.",
  "api-t1.fyers.in":
    "Fyers API v3 auth-code exchange, profile and trade book (lib/import/api/fyers.ts, v4.7.0 C6) — user-triggered only (no auto-pull: a browser login per pull day), read-only by surface, sends only the user's own App ID, the sha256 appIdHash and the day's token; consent-gated by BROKER_PULL_DISCLOSURES.fyers. The browser login URL (fyersLoginUrl → /generate-authcode) is on this SAME host and is opened in the user's browser, never fetched by the app.",
  "mis.kotaksecurities.com":
    "Kotak Neo Trade API login (tradeApiLogin + tradeApiValidate, lib/import/api/kotakneo.ts, v4.7.0 C6) and the SDK's fallback trade-book base (K-A8) — user-triggered or the opt-in once-a-day launch auto-pull, read-only by surface, consent-gated by BROKER_PULL_DISCLOSURES.kotakneo. The trade book goes to the session's baseUrl, which is RUNTIME data: assertKotakBaseUrl refuses anything but https on kotaksecurities.com or a subdomain, at login and again before the fetch (pinned below and in tests/kotakneo-api.test.ts).",
  "nc.nuvamawealth.com":
    "Nuvama APIConnect login (loginvendor + logindata) and trade book (lib/import/api/nuvama.ts, v4.7.0 C6) — user-triggered only, read-only by surface, consent-gated by BROKER_PULL_DISCLOSURES.nuvama; sends no X-Forwarded-For (Vyuha never looks up the public IP — no IP-echo host) and no AppIdKey of its own.",
  "www.nuvamawealth.com":
    "Nuvama's BROWSER login page (nuvamaLoginUrl in lib/import/api/nuvama.ts) — shown as a link and opened in the user's browser; no request is ever made TO this host by the app (the www.nseindia.com precedent: listed only because nuvama.ts is a dynamic-URL site, whose every URL literal is checked).",
  "api.telegram.org":
    "Telegram EOD digest + test alert (lib/telegram/send.ts, v3.6.0 decision #6) AND, since v4.7.0 C5, the Pro stop/target alerts (lib/jobs/telegram-alerts.ts → the same sendTelegram, behind POST /api/telegram/alerts) — consent-gated: off by default, sends only behind telegramGate (enabled AND current disclosure ack, enforced server-side in app/api/telegram/*, lib/telegram/digest-gate.ts and lib/telegram/alert-gate.ts; the alerts also need Pro, their own toggle, a live feed and an open market), and carries only the user's own recorded numbers and levels. ONE file names this host — pinned below.",
  "nsearchives.nseindia.com":
    "NSE bhavcopy CSV for EOD auto-MTM (lib/jobs/auto-mtm.ts) — opt-in, disabled by default. Since v4.9.0 W2 the SAME host also serves, each behind its own opt-in switch (OFF by default) and the NSE data disclosure ack, the F&O bhavcopy and the F&O securities-in-ban file (lib/jobs/fo-bhavcopy.ts, lib/jobs/fo-ban.ts).",
  "www.nseindia.com":
    "Referer HEADER VALUE on the bhavcopy request (NSE 403s without it) — no request is ever made TO this host.",
  "github.com":
    "The one self-initiated launch call: Tauri updater manifest + licence revocation list (src-tauri/src/lib.rs, tauri.conf.json).",
  "schema.tauri.app":
    "JSON $schema editor hint inside the Tauri config files — tooling metadata, never fetched at runtime.",
};

/**
 * v5.0 W3a (lane D-CONTROL is this file's ONE owner for every W3a lane; R2 §3.5) — hosts only the WEB edition
 * dials, server-to-server, from the files named. Merged into the host check above; the staleness check
 * treats an entry as earned when a listed file names it, and SKIPS it (with a note) while none of its files
 * exists yet — a lane that has not landed its adapter must not redden this guard. The desktop case below
 * pins that none of these hosts is named outside its own files, the Tauri layer or a client component.
 */
const WEB_SCOPED_HOSTS: Record<string, { why: string; files: string[] }> = {
  "vyuhalens.com": {
    why: "v5.0 W3a D-CONTROL — the store's GET /api/entitlements/<sub> (server-to-server, Bearer VYUHA_STORE_SERVICE_TOKEN, every 15 min from the web tick; sign-in ruling \"A store refund turns web Pro off.\"). W3b's OIDC token + JWKS calls reuse this host (D-AUTH). Web only: refreshEntitlement throws CONTROL_WEB_ONLY on desktop before any fetch.",
    files: ["lib/platform/entitlement/store.ts"],
  },
  "169.254.169.254": {
    why: "v5.0 W3a D-KMS (PLATFORM D99, R2 §3.3) — the OCI instance metadata service (IMDS v2), link-local to the VM: the instance-principal certificate for signing KMS calls, so no credential file sits on the VM. Web only (VYUHA_KEK_SOURCE=oci-vault).",
    files: ["lib/platform/kek/oci-sign.ts"],
  },
};

/** Loopback is the app talking to itself (sidecar server, local OpenAlgo). */
const LOOPBACK = /^(?:127\.0\.0\.1|localhost|\[?::1\]?|0\.0\.0\.0)$/;

/** Files allowed to call fetch() with a NON-literal URL (a variable, or a
 *  template starting with an interpolation). The host cannot be read off the
 *  call, so the SITE is allowlisted — and every absolute-URL literal in these
 *  files is still checked against ALLOWED_HOSTS, so the constants that feed
 *  the call stay pinned. file → why. */
const DYNAMIC_URL_CALL_SITES: Record<string, string> = {
  "components/risk/spot-mark-editor.tsx":
    "v4.3 spot-mark chip on /risk posts to SPOT_MARK_ENDPOINT, the literal SAME-ORIGIN path /api/risk/spot pinned by tests/spot-mark.test.ts; no host, no egress.",
  "components/system/command-palette.tsx":
    "Search v1 (v3.8) fetches searchUrl(q, cats) from use-search-session.ts — a SAME-ORIGIN relative path pinned to the literal /api/search prefix by tests/search-palette.test.ts; no host, no egress.",
  "components/system/search-panel.tsx":
    "Search v2 (v3.9) — the floating panel is the palette's second surface over the SAME engine and fetches the same searchUrl(q, cats) from use-search-session.ts: a SAME-ORIGIN relative path pinned to the literal /api/search prefix by tests/search-panel.test.ts; no host, no egress.",
  "lib/jobs/auto-mtm.ts":
    "builds the bhavcopy URL from the NSE_ARCHIVE constant (nsearchives.nseindia.com) — the literal is checked below.",
  "lib/jobs/fo-bhavcopy.ts":
    "v4.9.0 W2 FE-02/FE-03 — `getNseArchive` fetches URLs built from NSE_FO_ARCHIVE (nsearchives.nseindia.com/content/fo) and, for the ban job, NSE_FO_BAN_ARCHIVE (nsearchives.nseindia.com/archives/fo/sec_ban) — the literals are checked below. Opt-in, OFF by default, gated on the NSE data disclosure ack; www.nseindia.com only as the Referer value.",
  "lib/import/api/angelone.ts":
    "prefixes paths with the BASE constant (apiconnect.angelone.in) — the literal is checked below.",
  "lib/quotes/angelone.ts":
    "v4.2 Angel One quote poll — imports the SAME BASE constant from lib/import/api/angelone.ts (one host string in the tree; the literal is checked below) and adds no host (06-ANSWERS ruling 4.2-3).",
  "lib/quotes/angelone-tokens.ts":
    "v4.2 Angel One searchScrip token look-up — same BASE constant, same host, cached locally (06-ANSWERS ruling 4.2-7); never the scrip-master host.",
  "lib/import/api/openalgo.ts":
    "the OpenAlgo host is USER-CONFIGURED by design (self-hosted instance, default 127.0.0.1) — no fixed host exists to pin.",
  "lib/quotes/openalgo-stream.ts":
    "v4.7.0 C7 — the OpenAlgo live feed's WebSocket (design D1/D13, review R6). Its ONE `new WebSocket(url)` takes a url bound only from openAlgoStreamUrl() (lib/import/api/openalgo.ts): the saved bridge host's own hostname on OPENALGO_WS_PORT, or the user's saved streaming address, which the save route refuses unless its hostname equals the bridge's. Same machine as the REST poll, no new host. Pinned below by an AST check (R6 a–c).",
  "lib/import/api/dhan.ts":
    "the token-mint URL is built by dhanAuthUrl (auth.dhan.co) so tests can pin its shape — every URL literal in the file is still checked below.",
  "lib/import/api/fyers.ts":
    "v4.7.0 C6 — prefixes paths with the FYERS_API constant (api-t1.fyers.in) — the literal is checked below.",
  "lib/import/api/kotakneo.ts":
    "v4.7.0 C6 — login URLs are built from KOTAK_LOGIN_BASE (mis.kotaksecurities.com; the literal is checked below), and the trade book from the session's baseUrl, which Kotak names at RUNTIME. The guard cannot read a runtime host, so the RUNTIME assert pins it: assertKotakBaseUrl (https only, kotaksecurities.com or a subdomain) runs at login and again inside the trade-book fetch — asserted below and unit-tested in tests/kotakneo-api.test.ts (review R10).",
  "lib/import/api/nuvama.ts":
    "v4.7.0 C6 — prefixes paths with NUVAMA_LOGIN_BASE / NUVAMA_EQ_BASE (nc.nuvamawealth.com) — the literals, and the browser-only login link's host, are checked below.",
  // v5.0 W3a — WEB-ONLY server-to-server sites (R2 §3.5). A listed file that does not exist yet is simply unused here.
  "lib/platform/entitlement/store.ts":
    "v5.0 W3a D-CONTROL — fetches `${STORE_ORIGIN}/api/entitlements/<sub>`; STORE_ORIGIN is the literal https://vyuhalens.com (checked below, WEB_SCOPED_HOSTS). Web only.",
  "lib/platform/kek/oci-vault.ts":
    "v5.0 W3a D-KMS (PLATFORM D99) — signed REST to the OCI Vault crypto endpoint, whose host comes from env VYUHA_OCI_KMS_CRYPTO_ENDPOINT (per vault, per region: no fixed host to pin). Web only (VYUHA_KEK_SOURCE=oci-vault).",
  "lib/platform/kek/oci-sign.ts":
    "v5.0 W3a D-KMS (PLATFORM D99) — the instance-principal exchange: IMDS http://169.254.169.254/opc/v2 (literal, WEB_SCOPED_HOSTS) and https://auth.<region>.oraclecloud.com/v1/x509 (region from env — a dynamic host). Web only.",
  "lib/platform/replicas/oci-s3.ts":
    "v5.0 W3a D-OPS (D101 purge) — the S3-compatible prefix delete; the WHOLE host comes from env VYUHA_REPLICA_S3_ENDPOINT (https://<host>, no path — scripts/web-purge-replicas.mjs replicaEnvConfig; on OCI <namespace>.compat.objectstorage.<region>.oraclecloud.com), a dynamic host. Web only (replicaPort() kind litestream-oci).",
};

/** Files allowed to import node:https / node:http. Their literal `host:`
 *  options are checked against ALLOWED_HOSTS. file → why. */
const NODE_HTTPS_CALL_SITES: Record<string, string> = {
  "lib/import/api/upstox.ts":
    "api.upstox.com is dual-stack and the Static-IP gate matches IPv4 only; node:https with family:4 is the fix (2026-08-28).",
};

/** Http-client packages that would create egress this scan cannot see. None
 *  are allowed; the allowlist exists so an exception must be written down. */
const HTTP_CLIENT_PACKAGES = /^(?:axios|node-fetch|undici|got|ky|superagent|request|needle|phin)$/;

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

// Strip block and line comments while preserving "://" inside string URLs —
// the tests/capital-fallback-guard.test.ts pattern, hardened: a block strip
// must not start inside an Accept-header MIME wildcard ("text/csv,star-slash-
// star" contains the two characters that open a block comment, and the naive
// strip ate from there to the next close, swallowing real code — found live in
// lib/jobs/auto-mtm.ts). A comment opener is never preceded by a word char,
// comma or star; those three are exactly the MIME-wildcard shapes.
function stripComments(src: string): string {
  return src.replace(/(?<![\w,*])\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Every `fetch(` call's FIRST argument, as written (up to its top-level `,` or `)`), so a
 *  property access, a call, a concatenation or a template is seen — not just a bare name. */
function kotakFetchFirstArgs(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\bfetch\(/g)) {
    let depth = 0;
    let i = m.index! + m[0].length;
    const start = i;
    let inTpl = false;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "`") inTpl = !inTpl;
      else if (inTpl) continue;
      else if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) break;
    }
    out.push(src.slice(start, i).trim());
  }
  return out;
}

/** The two first arguments a Kotak fetch may carry: `url` (built through `baseOf`, pinned
 *  separately) or a template on the KOTAK_LOGIN_BASE literal with no other interpolation. */
function kotakFetchArgAllowed(arg: string): boolean {
  if (arg === "url") return true;
  return /^`\$\{KOTAK_LOGIN_BASE\}\/[A-Za-z0-9/_-]*`$/.test(arg);
}

/** Host of an absolute URL string, or null if it is not absolute. Returns
 *  "${dynamic}" when the host itself is interpolated. */
function hostOf(url: string): string | null {
  const m = url.match(/^(?:https?|wss?):\/\/([^/:?#"'`\s]*)/i);
  if (!m) return null;
  return m[1].includes("${") ? "${dynamic}" : m[1].toLowerCase();
}

interface Violation {
  file: string;
  problem: string;
}

/** A host is allowed in `file` when it is on the general list, or web-scoped to THIS file (v5.0 W3a). */
function hostAllowed(host: string, file: string): boolean {
  return host in ALLOWED_HOSTS || (WEB_SCOPED_HOSTS[host]?.files.includes(file) ?? false);
}

/** Audit one JS/TS source for egress. Exported into the self-test below. */
function auditJsSource(file: string, raw: string): Violation[] {
  const out: Violation[] = [];
  const src = stripComments(raw);
  const allowedDynamic = file in DYNAMIC_URL_CALL_SITES;

  // fetch(...) and new WebSocket(...) call sites.
  const call = /\b(?:fetch|new\s+WebSocket)\s*\(\s*(["'`])?/g;
  for (let m = call.exec(src); m; m = call.exec(src)) {
    const quote = m[1];
    if (!quote) {
      // Variable URL — the host is unknowable statically.
      if (!allowedDynamic) {
        out.push({ file, problem: "calls fetch/WebSocket with a non-literal URL and is not in DYNAMIC_URL_CALL_SITES" });
      }
      continue;
    }
    const rest = src.slice(m.index + m[0].length);
    const url = rest.slice(0, rest.indexOf(quote) === -1 ? rest.length : rest.indexOf(quote));
    if (url.startsWith("/") || url.startsWith("./") || url.startsWith("../")) continue; // same-origin
    const host = hostOf(url);
    if (host === null || host === "${dynamic}") {
      // Template starting with `${…}` or a host that interpolates — dynamic.
      if (url.startsWith("${") || host === "${dynamic}") {
        if (!allowedDynamic) {
          out.push({ file, problem: `fetch/WebSocket URL "${url.slice(0, 60)}" has a dynamic host and the file is not in DYNAMIC_URL_CALL_SITES` });
        }
      }
      // Other non-absolute literals ("api/x", "data:…") are same-origin-ish; ignored.
      continue;
    }
    if (!LOOPBACK.test(host) && !hostAllowed(host, file)) {
      out.push({ file, problem: `fetches unlisted host "${host}"` });
    }
  }

  // Dynamic-site files: every absolute-URL literal anywhere in them must
  // still resolve to an allowlisted host, so the constant feeding the call
  // cannot drift.
  if (allowedDynamic) {
    for (const um of src.matchAll(/(?:https?|wss?):\/\/[^"'`\s)]+/gi)) {
      const host = hostOf(um[0]);
      if (host && host !== "${dynamic}" && !LOOPBACK.test(host) && !hostAllowed(host, file)) {
        out.push({ file, problem: `URL literal names unlisted host "${host}"` });
      }
    }
  }

  // node:https / node:http imports outside the allowlisted sites.
  if (/(?:from\s*|require\s*\(\s*)["'](?:node:)?https?["']/.test(src) && !(file in NODE_HTTPS_CALL_SITES)) {
    out.push({ file, problem: "imports node:https/node:http and is not in NODE_HTTPS_CALL_SITES" });
  }

  // Literal host options handed to node:https in allowlisted files.
  if (file in NODE_HTTPS_CALL_SITES) {
    for (const hm of src.matchAll(/\bhost(?:name)?\s*:\s*["'`]([^"'`]+)["'`]/g)) {
      const host = hm[1].toLowerCase();
      if (!LOOPBACK.test(host) && !hostAllowed(host, file)) {
        out.push({ file, problem: `node:https host option names unlisted host "${host}"` });
      }
    }
  }

  // Http-client packages this scan cannot see through.
  for (const im of src.matchAll(/(?:from\s*|require\s*\(\s*)["']([a-z0-9@/_.-]+)["']/gi)) {
    if (HTTP_CLIENT_PACKAGES.test(im[1])) {
      out.push({ file, problem: `imports http client "${im[1]}" — egress through it is invisible to this guard` });
    }
  }

  return out;
}

/** Audit Rust / Tauri-config text: every absolute URL host must be listed. */
function auditUrlLiterals(file: string, raw: string): { violations: Violation[]; hosts: string[] } {
  const src = stripComments(raw);
  const violations: Violation[] = [];
  const hosts: string[] = [];
  for (const um of src.matchAll(/(?:https?|wss?):\/\/[^"'`\s)\\]+/gi)) {
    const host = hostOf(um[0]);
    if (!host || host === "${dynamic}") continue;
    hosts.push(host);
    if (!LOOPBACK.test(host) && !(host in ALLOWED_HOSTS)) {
      violations.push({ file, problem: `URL literal names unlisted host "${host}"` });
    }
  }
  return { violations, hosts };
}

// ---------------------------------------------------------------------------
// File walk
// ---------------------------------------------------------------------------

function walk(dir: string, exts: string[], acc: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "target" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, acc);
    else if (exts.some((x) => e.name.endsWith(x))) acc.push(p);
  }
  return acc;
}

const rel = (p: string) => path.relative(root, p).replaceAll("\\", "/");

describe("egress guard — the zero-telemetry claim is enforced, not asserted", () => {
  it("every outbound call in lib/, app/, components/ goes to an allowlisted host (or an allowlisted dynamic site)", () => {
    const files = ["lib", "app", "components"].flatMap((d) =>
      walk(path.join(root, d), [".ts", ".tsx", ".js", ".mjs"]),
    );
    expect(files.length, "the walk found the web source tree").toBeGreaterThan(100);
    const violations = files.flatMap((f) => auditJsSource(rel(f), readFileSync(f, "utf8")));
    expect(
      violations,
      violations.map((v) => `${v.file}: ${v.problem}`).join("\n") +
        "\nNew egress must be added to the allowlist in tests/egress-guard.test.ts WITH its reason — see the privacy copy in lib/domain/help-content.ts.",
    ).toEqual([]);
  });

  it("the Tauri layer talks only to allowlisted hosts", () => {
    const files = [
      ...walk(path.join(root, "src-tauri", "src"), [".rs"]),
      path.join(root, "src-tauri", "tauri.conf.json"),
      path.join(root, "src-tauri", "tauri.signed.conf.json"),
    ];
    const violations: Violation[] = [];
    const seen = new Set<string>();
    for (const f of files) {
      const r = auditUrlLiterals(rel(f), readFileSync(f, "utf8"));
      violations.push(...r.violations);
      r.hosts.forEach((h) => seen.add(h));
    }
    expect(violations, violations.map((v) => `${v.file}: ${v.problem}`).join("\n")).toEqual([]);
    // The launch-time updater/revocation endpoint is the ONE self-initiated
    // call the copy admits to — it must still exist, or the copy now overstates.
    expect([...seen], "the updater/revocation endpoint went missing").toContain("github.com");
  });

  it("the known broker hosts are still where the map says they are (scan is not vacuous)", () => {
    // If a refactor moves or renames these call sites, this test forces the
    // map — and the allowlist WHYs pointing at file paths — to be re-verified.
    const expectHostIn: Array<[string, string]> = [
      ["lib/import/api/dhan.ts", "api.dhan.co"],
      ["lib/import/api/dhan.ts", "auth.dhan.co"],
      ["lib/import/api/kite.ts", "api.kite.trade"],
      ["lib/import/api/angelone.ts", "apiconnect.angelone.in"],
      ["lib/import/api/upstox.ts", "api.upstox.com"],
      ["lib/jobs/auto-mtm.ts", "nsearchives.nseindia.com"],
      ["lib/telegram/send.ts", "api.telegram.org"],
      ["lib/import/api/fyers.ts", "api-t1.fyers.in"],
      ["lib/import/api/kotakneo.ts", "mis.kotaksecurities.com"],
      ["lib/import/api/nuvama.ts", "nc.nuvamawealth.com"],
      ["lib/import/api/nuvama.ts", "www.nuvamawealth.com"],
    ];
    for (const [file, host] of expectHostIn) {
      const src = stripComments(readFileSync(path.join(root, file), "utf8"));
      expect(src, `${file} no longer names ${host} — update the egress map`).toContain(host);
    }
  });

  it("Kotak's runtime trade-book host goes through assertKotakBaseUrl before any fetch (v4.7.0 C6, review R10)", () => {
    // The trade book's host is the session's baseUrl — runtime data this scan
    // cannot read. What it CAN pin is that the runtime check exists and that
    // every non-literal fetch URL in the file is derived through it.
    const src = stripComments(readFileSync(path.join(root, "lib/import/api/kotakneo.ts"), "utf8").replace(/\r\n/g, "\n"));
    expect(src).toMatch(/export function assertKotakBaseUrl\(/);
    expect(src).toMatch(/host === "kotaksecurities\.com" \|\| host\.endsWith\("\.kotaksecurities\.com"\)/);
    expect(src).toMatch(/function baseOf\([^)]*\)[^{]*\{\s*const url = assertKotakBaseUrl\(/);
    // v4.9.0 W1 IN-08 T-A2: EVERY fetch's first argument is classified, not just a bare identifier —
    // the old `/\bfetch\(\s*([A-Za-z_]\w*)\s*,/` never saw `fetch(session.baseUrl, …)` or a template
    // built on anything but the login literal. Only `url` (derived through baseOf) and a template on
    // KOTAK_LOGIN_BASE may reach the network.
    const firstArgs = kotakFetchFirstArgs(src);
    expect(firstArgs.filter((a) => !kotakFetchArgAllowed(a))).toEqual([]);
    expect(firstArgs.filter((a) => a === "url")).toEqual(["url"]);
    expect(src).toMatch(/const url = `\$\{baseOf\(session\.baseUrl\)\}\/quick\/user\/trades`;/);
    expect(src).toMatch(/baseUrl: baseOf\(raw\)/);
  });

  it("the Kotak fetch-argument scan sees a property or template argument the old regex missed (IN-08 T-A2)", () => {
    const oldScan = (s: string) => [...s.matchAll(/\bfetch\(\s*([A-Za-z_]\w*)\s*,/g)].map((m) => m[1]);
    const escapes = [
      "await fetch(session.baseUrl, { method: 'GET' });",
      "await fetch(`${session.baseUrl}/quick/user/trades`, { headers });",
      "await fetch(`https://evil.example/x`, {});",
      "await fetch(baseOf(raw) + '/x', {});",
      "await fetch(session.baseUrl);",
    ];
    for (const e of escapes) {
      expect(oldScan(e), e).toEqual([]); // the old pin could not see it
      const args = kotakFetchFirstArgs(e);
      expect(args, e).toHaveLength(1);
      expect(kotakFetchArgAllowed(args[0]!), e).toBe(false); // the new one refuses it
    }
    expect(kotakFetchFirstArgs("await fetch(url, {});").map(kotakFetchArgAllowed)).toEqual([true]);
    expect(kotakFetchFirstArgs("await fetch(`${KOTAK_LOGIN_BASE}/tradeApiLogin`, {});").map(kotakFetchArgAllowed)).toEqual([true]);
  });

  it("exactly ONE source file names api.telegram.org — every Telegram path goes through lib/telegram/send.ts (v4.7.0 C5)", () => {
    // The digest, the test alert and the stop/target alerts all dial through
    // `sendTelegram` (never throws, the token never in a reason). A second file
    // naming the host is a second sender with its own error handling — exactly
    // where a caught message carrying the token-bearing URL would leak.
    const files = ["lib", "app", "components"].flatMap((d) => walk(path.join(root, d), [".ts", ".tsx", ".js", ".mjs"]));
    const naming = files.filter((f) => stripComments(readFileSync(f, "utf8")).includes("api.telegram.org")).map(rel);
    expect(naming).toEqual(["lib/telegram/send.ts"]);
  });

  /**
   * v4.7.0 C7, review R6. The regex above matches a literal (or shadowed)
   * `new WebSocket(` and nothing else — `new Ctor(url)`,
   * `new globalThis.WebSocket(url)` and `new (impl ?? WebSocket)(url)` all
   * walk past it. So the socket is pinned by the TypeScript AST instead:
   * (a) the IDENTIFIER `WebSocket` (any position — a type, a property access,
   *     a constructor) and the test seam's `webSocketImpl` appear in no file
   *     under lib/ app/ components/ but the stream module (+ the option type and
   *     its pass-through in lib/quotes/openalgo.ts); strings and comments are
   *     not identifiers, so copy may name the protocol;
   * (b) the stream module constructs exactly ONE socket, with ONE argument, an
   *     identifier whose only binding is `openAlgoStreamUrl(…)`, and constructs
   *     nothing else through a computed or unknown callee;
   * (c) the registry's `createOpenAlgoProvider(` call passes no `webSocketImpl`.
   */
  describe("the OpenAlgo socket can be constructed in ONE place, from ONE url source (v4.7.0 C7, R6)", () => {
    const STREAM = "lib/quotes/openalgo-stream.ts";
    const PROVIDER = "lib/quotes/openalgo.ts";

    function identifiersIn(src: string, file: string): Set<string> {
      const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const out = new Set<string>();
      const visit = (n: ts.Node) => {
        if (ts.isIdentifier(n)) out.add(n.text);
        ts.forEachChild(n, visit);
      };
      visit(sf);
      return out;
    }

    /** Files whose CODE names `name` — a text pre-filter, then the AST decides. */
    function filesNaming(name: string): string[] {
      return ["lib", "app", "components"]
        .flatMap((d) => walk(path.join(root, d), [".ts", ".tsx"]))
        .filter((f) => {
          const src = readFileSync(f, "utf8");
          return src.includes(name) && identifiersIn(src, f).has(name);
        })
        .map(rel)
        .sort();
    }

    it("(a) only the stream module names WebSocket; only it and the provider's option type name webSocketImpl", () => {
      expect(filesNaming("WebSocket"), "a second file can reach the socket class").toEqual([STREAM]);
      expect(filesNaming("webSocketImpl"), "the test seam leaked beyond the stream module and its option type").toEqual(
        [PROVIDER, STREAM].sort(),
      );
    });

    it("(b) ONE construction, ONE argument, bound only from openAlgoStreamUrl(", () => {
      const src = readFileSync(path.join(root, STREAM), "utf8");
      const sf = ts.createSourceFile(STREAM, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const news: ts.NewExpression[] = [];
      const bindings = new Map<string, ts.Expression[]>();
      const record = (name: string, init: ts.Expression | undefined) => {
        if (!init) return;
        bindings.set(name, [...(bindings.get(name) ?? []), init]);
      };
      const visit = (n: ts.Node) => {
        if (ts.isNewExpression(n)) news.push(n);
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) record(n.name.text, n.initializer);
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) {
          record(n.left.text, n.right);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);

      // Nothing is constructed through a computed or unknown callee.
      const SAFE = new Set(["WebSocket", "Map", "Set", "Date", "Error"]);
      const callees = news.map((n) => (ts.isIdentifier(n.expression) ? n.expression.text : `<${ts.SyntaxKind[n.expression.kind]}>`));
      expect(callees.filter((c) => !SAFE.has(c)), "a constructor the guard cannot name").toEqual([]);

      const sockets = news.filter((n) => ts.isIdentifier(n.expression) && n.expression.text === "WebSocket");
      expect(sockets, "the socket must be constructed in exactly one place").toHaveLength(1);
      const args = sockets[0].arguments ?? ts.factory.createNodeArray();
      expect(args, "the socket takes exactly one argument — its url").toHaveLength(1);
      expect(ts.isIdentifier(args[0]), "the url argument must be a plain identifier").toBe(true);
      const urlName = (args[0] as ts.Identifier).text;
      const inits = bindings.get(urlName) ?? [];
      expect(inits, `\`${urlName}\` must be bound exactly once`).toHaveLength(1);
      const init = inits[0];
      expect(
        ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === "openAlgoStreamUrl",
        `\`${urlName}\` is bound from something other than openAlgoStreamUrl(…)`,
      ).toBe(true);
      // The function itself is the shared one, not a local look-alike.
      expect(src).toMatch(/import \{[^}]*\bopenAlgoStreamUrl\b[^}]*\} from "@\/lib\/import\/api\/openalgo";/);
    });

    it("(c) the registry builds the OpenAlgo provider without the test seam", () => {
      const src = stripComments(readFileSync(path.join(root, "lib/quotes/registry.ts"), "utf8"));
      const calls = [...src.matchAll(/createOpenAlgoProvider\(([^)]*)\)/g)].map((m) => m[1]);
      expect(calls.length, "the registry no longer builds the OpenAlgo provider where this guard looks").toBeGreaterThan(0);
      for (const args of calls) expect(args).not.toMatch(/webSocketImpl|WebSocket/);
    });
  });

  it("the v4.3 strategy-shelf door is same-origin only — it names no host and opens no socket", () => {
    // The shelf write is a route handler + client `fetch` + `router.refresh()`
    // (AGENTS.md), and the whole point of that shape is that the write never
    // leaves the machine. The route file is asserted to exist AND to contain
    // no outbound call of any kind, so the day someone "enriches" the shelf
    // from a vendor catalogue, this reddens before the privacy copy in
    // lib/domain/help-content.ts becomes untrue.
    const file = "app/api/strategies/shelf/route.ts";
    const src = readFileSync(path.join(root, file), "utf8");
    expect(auditJsSource(file, src), "the shelf route must add no egress").toEqual([]);
    expect(stripComments(src), "the shelf route must name no absolute URL").not.toMatch(/https?:\/\//i);
  });

  // Measured 370 ms under full-suite load, alone (2026-09-22, vitest
  // --reporter=verbose): a whole-tree source scan (lib/ app/ components/ +
  // src-tauri/src) competing with every other worker; the timeout is raised,
  // not the scan loosened. Timed out at the 5 s default under a loaded gate
  // run (this case named specifically, 2026-09-22).
  it("every allowlist entry is still earned — no stale hosts linger", () => {
    // Both directions, the metric-help style: an entry nothing references any
    // more is an egress permission nobody is using, which is how scope creeps.
    const allSrc = ["lib", "app", "components"]
      .flatMap((d) => walk(path.join(root, d), [".ts", ".tsx", ".js", ".mjs"]))
      .concat(walk(path.join(root, "src-tauri", "src"), [".rs"]))
      .concat([path.join(root, "src-tauri", "tauri.conf.json"), path.join(root, "src-tauri", "tauri.signed.conf.json")])
      .map((f) => stripComments(readFileSync(f, "utf8")))
      .join("\n");
    const stale = Object.keys(ALLOWED_HOSTS).filter((h) => !allSrc.includes(h));
    expect(stale, `allowlisted hosts no source references: ${stale.join(", ")}`).toEqual([]);
  }, 20_000);

  it("v5.0 W3a: every web-scoped host is earned by its listed files — and every listed file EXISTS (W3a landed them all)", () => {
    const missing: string[] = [];
    const stale: string[] = [];
    for (const [host, { files }] of Object.entries(WEB_SCOPED_HOSTS)) {
      // W3a fix round: the "lane not landed yet → skip with a warning" branch is gone — every lane has landed, so a
      // missing listed file is a renamed / deleted adapter whose host would otherwise stay allowlisted unearned.
      for (const f of files) if (!existsSync(path.join(root, f))) missing.push(`${host} → ${f}`);
      const present = files.filter((f) => existsSync(path.join(root, f)));
      if (!present.some((f) => stripComments(readFileSync(path.join(root, f), "utf8")).includes(host))) stale.push(host);
    }
    expect(missing, `web-scoped hosts whose listed files do not exist: ${missing.join(", ")}`).toEqual([]);
    expect(stale, `web-scoped hosts their own files no longer name: ${stale.join(", ")}`).toEqual([]);
    // The store host is D-CONTROL's own and always present.
    expect(stripComments(readFileSync(path.join(root, "lib/platform/entitlement/store.ts"), "utf8"))).toContain(
      'STORE_ORIGIN = "https://vyuhalens.com"',
    );
  });

  it("v5.0 W3a (plan §7 C4): no web-only host is reachable from the desktop edition", () => {
    // (1) The desktop shell (Tauri layer) names none of them: its scan checks the GENERAL list only.
    for (const host of [...Object.keys(WEB_SCOPED_HOSTS), "oraclecloud.com"]) {
      const tauri = [...walk(path.join(root, "src-tauri", "src"), [".rs"]), path.join(root, "src-tauri", "tauri.conf.json")]
        .map((f) => stripComments(readFileSync(f, "utf8")))
        .join("\n");
      expect(tauri, `the Tauri layer names the web-only host ${host}`).not.toMatch(new RegExp(`://[^"'\\s]*${host.replace(/\./g, "\\.")}`));
    }
    // (2) No other source file carries a URL to a web-only host — a client component or a desktop module that did
    //     would be egress the web-only gates never see. (Copy such as "vyuhalens.com/products/vyuha" is not a URL.)
    const webFiles = new Set(Object.keys(DYNAMIC_URL_CALL_SITES).filter((f) => f.startsWith("lib/platform/")));
    const files = ["lib", "app", "components"].flatMap((d) => walk(path.join(root, d), [".ts", ".tsx", ".js", ".mjs"]));
    const offenders: string[] = [];
    for (const f of files) {
      const r = rel(f);
      if (webFiles.has(r)) continue;
      const src = stripComments(readFileSync(f, "utf8"));
      for (const um of src.matchAll(/(?:https?|wss?):\/\/[^"'`\s)]+/gi)) {
        const h = hostOf(um[0]);
        if (h && (h in WEB_SCOPED_HOSTS || h.endsWith("oraclecloud.com"))) offenders.push(`${r}: ${h}`);
      }
      if (/\bfrom\s+["']@\/lib\/platform\/(?:entitlement\/store|kek\/oci-(?:vault|sign)|replicas\/oci-s3)["']/.test(src) && /^\s*["']use client["']/.test(src)) {
        offenders.push(`${r}: a client component imports a web-only egress module`);
      }
    }
    expect(offenders).toEqual([]);
    // (3) The store call refuses on desktop BEFORE any fetch: the edition check is the function's first statement
    //     (behaviour pinned in tests/entitlement-web.test.ts: desktop → CONTROL_WEB_ONLY, fetch never called).
    const store = stripComments(readFileSync(path.join(root, "lib/platform/entitlement/store.ts"), "utf8"));
    const body = store.slice(store.indexOf("export async function refreshEntitlement("));
    expect(body.indexOf('if (edition() !== "web") throw')).toBeGreaterThan(-1);
    expect(body.indexOf('if (edition() !== "web") throw')).toBeLessThan(body.indexOf("fetch)(url"));
  });

  it("v5.0 W3a self-test: a web-scoped host named OUTSIDE its own files is flagged", () => {
    const v = auditJsSource("components/rogue-store.tsx", `await fetch("https://vyuhalens.com/api/entitlements/x");`);
    expect(v.map((x) => x.problem).join()).toContain('unlisted host "vyuhalens.com"');
    expect(auditJsSource("lib/platform/entitlement/store.ts", `const STORE_ORIGIN = "https://vyuhalens.com"; await fetch(url);`)).toEqual([]);
  });
});

describe("the guard itself catches what it claims to (fixture self-test)", () => {
  it("flags a fetch to an unlisted host", () => {
    const v = auditJsSource("scratch/rogue.ts", `await fetch("https://telemetry.evil.example/v1/track", { method: "POST" });`);
    expect(v.map((x) => x.problem).join()).toContain('unlisted host "telemetry.evil.example"');
  });

  it("flags a template-literal fetch whose host is literal but unlisted", () => {
    const v = auditJsSource("scratch/rogue2.ts", "await fetch(`https://collector.example.com/e?id=${id}`);");
    expect(v.map((x) => x.problem).join()).toContain('unlisted host "collector.example.com"');
  });

  it("flags a variable-URL fetch in a file not allowlisted as a dynamic site", () => {
    const v = auditJsSource("components/rogue3.tsx", "const r = await fetch(endpoint);");
    expect(v.map((x) => x.problem).join()).toContain("non-literal URL");
  });

  it("flags a WebSocket and an http-client import", () => {
    const ws = auditJsSource("scratch/ws.ts", `const s = new WebSocket("wss://stream.example.io/feed");`);
    expect(ws.map((x) => x.problem).join()).toContain('unlisted host "stream.example.io"');
    const ax = auditJsSource("scratch/ax.ts", `import axios from "axios";`);
    expect(ax.map((x) => x.problem).join()).toContain('http client "axios"');
  });

  it("flags a node:https import outside the allowlisted sites", () => {
    const v = auditJsSource("lib/rogue-https.ts", `import { request } from "node:https";`);
    expect(v.map((x) => x.problem).join()).toContain("NODE_HTTPS_CALL_SITES");
  });

  it("does NOT flag same-origin fetches, allowlisted hosts, loopback, or commented-out egress", () => {
    const clean = [
      `await fetch("/api/settings", { method: "POST" });`,
      "await fetch(`/api/trades/${id}`);",
      // v4.3 — the strategy shelf's door. Same-origin, so it is NOT egress and
      // needs no host entry above; pinned here so a later "tighten the guard"
      // that started flagging relative paths would fail loudly instead of
      // quietly demanding a host for one of the app's own route handlers.
      `await fetch("/api/strategies/shelf", { method: "POST" });`,
      "await fetch(`https://api.dhan.co/v2${p}`);",
      `await fetch("http://127.0.0.1:5000/api/v1/ping");`,
      `// await fetch("https://telemetry.evil.example/v1/track")`,
    ].join("\n");
    expect(auditJsSource("scratch/clean.ts", clean)).toEqual([]);
  });
});
