/**
 * v5.0 W3a (lane D-OPS) — PLATFORM D99's "a gate scan blocks secrets in the tree" (R2-REVIEW revision 7).
 *
 * D99 (verbatim): "Confirm": per-tenant KEK from the host's KMS (OCI Vault first, re-pointed on a host move), DPAPI on
 * Windows desktop, a gate scan blocks secrets in the tree. Rejected: app-level master key.
 *
 * Scope = every TRACKED file (`git ls-files`), so another lane's untracked work-in-progress is not judged before it is
 * committed, and a committed secret anywhere (not just deploy/) reddens the gate. Shapes:
 *   pem-private-key   a PEM PRIVATE KEY block with a real body (>= 100 base64 chars); Oracle's PUBLISHED request-signing
 *                     TEST key is allowlisted by the sha256 of its whitespace-normalised body (CRLF-proof)
 *   tunnel-token      a Cloudflare tunnel run token: base64 of {"a":"… (prefix eyJhIjoi; a JWT header starts eyJhbGci)
 *   access-key-id     an AWS-style access key id (AKIA / ASIA + 16)
 *   s3-secret         a secret-access-key / customer-secret-key assignment with a 40+ char base64 value (S3 / OCI)
 *   env-literal       NAME_KEY / _TOKEN / _SECRET / _PASSWORD / _PASSWD / _PRIVATE_KEY, an optional closing quote, then
 *                     `=` or `:` (env, shell, TS, JSON, YAML) with a literal, high-entropy value (placeholders such as
 *                     $VAR, ${{ secrets.X }}, <pasted by OWNER>, "" are exempt by VALUE shape, never by path)
 *   telegram-bot-token  `<bot id>:AA<30+ base64url>` as BotFather issues it — the one secret the web edition stores
 * Spreadsheets and databases are scanned by CONTENT (xlsx members inflated; xls / sqlite as raw bytes); only formats
 * that carry no typed text, or need a decoder this test lacks (images, fonts, media, pdf, archives), are skipped by type.
 * A finding carries path, line and rule ONLY — never the matched text, so a red run cannot print the secret.
 * Every planted fixture below is assembled at runtime, so this file's own bytes match no rule.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";

export type SecretRule = "pem-private-key" | "tunnel-token" | "access-key-id" | "s3-secret" | "env-literal" | "telegram-bot-token";
export interface SecretFinding {
  path: string;
  line: number;
  rule: SecretRule;
}

/**
 * Oracle's published API request-signing TEST key (docs.oracle.com, "Request Signatures" — the example key the page
 * itself prints, used by tests/kek-oci-vault.test.ts, lane D-KMS). sha256 of the base64 body with every non-base64
 * character removed (`pemBodySha256`). Computed 2026-12-11 from lane D-KMS's `ORACLE_TEST_KEY` (816 base64 chars,
 * body begins `MIICXgIBAAKBgQDCFENGw33yGihy…`, the 1024-bit key Oracle's page prints). Only ever a PUBLISHED test key —
 * never a key this repo generated.
 */
const ALLOWED_PEM_BODY_SHA256: ReadonlySet<string> = new Set<string>([
  "2c755f953edb908b2612595cf33a816dd9003726baa8f226cad64c75b535553e", // Oracle API request-signing test key
]);

// Skipped outright: formats that carry no user-typed text in their bytes (images, fonts, media, executables) or need a
// decoder this test does not carry (pdf streams, generic archives). Spreadsheets and databases CAN carry a pasted
// token, so they are DATA files, scanned by content (`scanData`) — measured 2026-12-11: 46 tracked xls/xlsx (~8.5 MB),
// 0 tracked .sqlite/.db.
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|icns|pdf|zip|tgz|gz|7z|woff2?|ttf|otf|eot|mp4|webm|wasm|exe|dll|node|bin)$/i;
const DATA_EXT = /\.(xlsx|xlsm|xls|sqlite3?|db)$/i;

export function pemBodySha256(body: string): string {
  return crypto.createHash("sha256").update(body.replace(/\\[nr]/g, "").replace(/[^A-Za-z0-9+/=]/g, "")).digest("hex");
}

const PEM = /-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY-----([\s\S]{0,12000}?)-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const TUNNEL = /\beyJhIjoi[A-Za-z0-9+/_-]{80,}={0,2}/;
const ACCESS_KEY_ID = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/;
const S3_SECRET = /(?:secret[_-]?access[_-]?key|customer[_-]?secret[_-]?key|aws[_-]?secret)["']?\s*[:=]\s*["']?([A-Za-z0-9/+]{40,}={0,2})(?![A-Za-z0-9/+=])/i;
// NAME then an optional closing quote, then `=` (env / shell / TS) or `:` (JSON / YAML / an object literal).
const ENV_LITERAL = /\b[A-Z][A-Z0-9_]*_(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE_KEY)["'`]?\s*(?:=(?!=)|:(?!:))\s*(["'`]?)([^\s"'`#;,)]*)/g;
// A Telegram bot token, the one secret the web edition stores (lib/vault, settings.telegramTokenEnc): `<bot id>:AA<base64url>`
// as BotFather issues it. The app validates no shape (app/api/telegram/route.ts:24 is `min(1)`), so this is BotFather's.
const TELEGRAM_BOT_TOKEN = /(?<![A-Za-z0-9_-])\d{6,12}:AA[A-Za-z0-9_-]{30,}/;

/** A value that is a placeholder or a reference, not a secret. */
function isPlaceholder(v: string): boolean {
  if (v.length < 20) return true;
  if (/^[$<{%(\[]/.test(v)) return true;
  if (/\.\.\.|…|process\.env|import\.meta/.test(v)) return true;
  // the vault's own CIPHERTEXT envelope (lib/vault-format.ts:20 `venc:1:<iv>:<ciphertext>:<tag>`): encrypted, not a credential
  if (/^venc:\d+:/.test(v)) return true;
  if (!/[0-9]/.test(v) || !/[A-Za-z]/.test(v)) return true;
  if (!/^[A-Za-z0-9+/=_.:-]+$/.test(v)) return true;
  // a UUID-shaped value is a credential shape (API tokens), not a kebab name
  if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v)) return false;
  // kebab / snake identifiers ("vyuha-sidebar-v2", "rate_card_2026") are names, not keys
  if (/^[a-z0-9]+(?:[-_.:][a-z0-9]+)+$/.test(v)) return true;
  return false;
}

export function scanText(file: string, text: string, allowPem: ReadonlySet<string> = ALLOWED_PEM_BODY_SHA256): SecretFinding[] {
  const out: SecretFinding[] = [];
  const lineAt = (idx: number) => text.slice(0, idx).split("\n").length;
  for (const m of text.matchAll(PEM)) {
    const body = m[2].replace(/\\[nr]/g, "").replace(/[^A-Za-z0-9+/=]/g, "");
    if (body.length < 100) continue; // a labelled stand-in such as "not-a-real-key"
    if (allowPem.has(pemBodySha256(m[2]))) continue;
    out.push({ path: file, line: lineAt(m.index ?? 0), rule: "pem-private-key" });
  }
  const lines = text.split("\n");
  lines.forEach((ln, i) => {
    const line = i + 1;
    if (TUNNEL.test(ln)) out.push({ path: file, line, rule: "tunnel-token" });
    if (ACCESS_KEY_ID.test(ln)) out.push({ path: file, line, rule: "access-key-id" });
    if (S3_SECRET.test(ln)) out.push({ path: file, line, rule: "s3-secret" });
    if (TELEGRAM_BOT_TOKEN.test(ln)) out.push({ path: file, line, rule: "telegram-bot-token" });
    for (const m of ln.matchAll(ENV_LITERAL)) {
      if (!isPlaceholder(m[2])) {
        out.push({ path: file, line, rule: "env-literal" });
        break;
      }
    }
  });
  return out;
}

const root = process.cwd();

function trackedFiles(): string[] {
  const raw = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return raw.split("\0").filter((f) => f && !BINARY_EXT.test(f));
}

/** Every member of a zip container (xlsx), inflated with node:zlib; null when the bytes are not a readable zip. */
export function zipMembers(buf: Buffer): { name: string; data: Buffer }[] | null {
  try {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return null;
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    const out: { name: string; data: Buffer }[] = [];
    for (let n = 0; n < count; n++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return null;
      const method = buf.readUInt16LE(p + 10);
      const csize = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
      const local = buf.readUInt32LE(p + 42);
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const body = buf.subarray(start, start + csize);
      if (method === 0) out.push({ name, data: body });
      else if (method === 8) out.push({ name, data: inflateRawSync(body) });
      else return null;
      p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * A DATA file (spreadsheet / database) is scanned by its CONTENT: an xlsx's members are inflated and scanned as text;
 * anything else (BIFF .xls, SQLite) is scanned as raw bytes in both 8-bit and UTF-16LE (both byte alignments), because
 * BIFF8 and SQLite store strings either way. A finding's path names the member (`book.xlsx!xl/sharedStrings.xml`).
 */
const isZip = (buf: Buffer) => buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50;
export function scanData(rel: string, buf: Buffer, members = isZip(buf) ? zipMembers(buf) : null): SecretFinding[] {
  if (members) return members.flatMap((m) => scanText(`${rel}!${m.name}`, m.data.toString("utf8")));
  const seen = new Set<string>();
  return [buf.toString("latin1"), buf.toString("utf16le"), buf.subarray(1).toString("utf16le")]
    // a string in a binary page ends at a control byte, not at a newline: split there so a NUL never joins the value
    .flatMap((t) => scanText(rel, t.replace(/[^\x20-\x7e\t]/g, "\n")))
    .filter((f) => !seen.has(f.rule) && !!seen.add(f.rule));
}

export function scanFiles(files: string[]): { findings: SecretFinding[]; scanned: number; data: number; zipUnread: number } {
  const findings: SecretFinding[] = [];
  let scanned = 0;
  let data = 0;
  let zipUnread = 0; // a zip container whose members could not be read falls back to its (compressed) bytes
  for (const rel of files) {
    let buf: Buffer;
    try {
      buf = fs.readFileSync(path.join(root, rel));
    } catch {
      continue; // tracked but deleted in the working tree
    }
    if (DATA_EXT.test(rel) && buf.length >= 4) {
      data++;
      const members = isZip(buf) ? zipMembers(buf) : null;
      if (isZip(buf) && !members) zipUnread++;
      findings.push(...scanData(rel, buf, members));
      continue;
    }
    if (buf.subarray(0, 8000).includes(0)) continue; // binary
    scanned++;
    findings.push(...scanText(rel, buf.toString("utf8")));
  }
  return { findings, scanned, data, zipUnread };
}

// ---- planted fixtures, assembled at runtime (never a literal secret in this file) ----
const b64 = (n: number) => crypto.randomBytes(n).toString("base64");
const dash5 = "-".repeat(5);
const plantedPem = () =>
  `${dash5}BEGIN ${"PRIVATE"} KEY${dash5}\n${(b64(600).match(/.{1,64}/g) ?? []).join("\n")}\n${dash5}END ${"PRIVATE"} KEY${dash5}\n`;
const plantedTunnel = () => Buffer.from(JSON.stringify({ a: crypto.randomUUID().replace(/-/g, ""), t: crypto.randomUUID(), s: b64(32) })).toString("base64");
const plantedAkid = () => ["AK", "IA", crypto.randomBytes(10).toString("hex").toUpperCase().slice(0, 16)].join("");
const plantedS3 = () => `${["secret", "access", "key"].join("_")} = ${b64(30)}`;
const plantedEnv = () => `${["VYUHA", "SESSION", "KEY"].join("_")}=${crypto.randomBytes(24).toString("hex")}Q`;
const val = () => `Zk3p${crypto.randomBytes(24).toString("base64url")}7`;
const plantedJson = () => `  "${["VYUHA", "STORE", "SERVICE", "TOKEN"].join("_")}": "${val()}",`;
const plantedYaml = () => `${["VYUHA", "SESSION", "KEY"].join("_")}: ${val()}`;
const plantedPassword = () => `${["DB", "PASSWORD"].join("_")}=${val()}`;
const plantedTelegram = () => `chat ${8_000_000_000 + crypto.randomInt(1_000_000)}${":"}${"AA"}${crypto.randomBytes(25).toString("base64url").slice(0, 33)}`;
/** A one-member stored-or-deflated zip, the container an xlsx is. */
function plantedZip(member: string, text: string): Buffer {
  const name = Buffer.from(member);
  const body = deflateRawSync(Buffer.from(text));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(text.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(text.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  const cdOffset = local.length + name.length + body.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + name.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, name, body, central, name, eocd]);
}

describe("secret scan — each shape is caught (planted fixture strings)", () => {
  it("tunnel-token prefix is {\"a\":\" in base64, distinct from a JWT header", () => {
    expect(Buffer.from('{"a":"').toString("base64")).toBe("eyJhIjoi");
    expect(Buffer.from('{"alg"').toString("base64").startsWith("eyJhbGci")).toBe(true);
    expect(plantedTunnel().startsWith("eyJhIjoi")).toBe(true);
  });

  it.each([
    ["pem-private-key", () => `const k = \`${plantedPem()}\`;`],
    ["pem-private-key", () => `"${plantedPem().replace(/\n/g, "\\n")}"`],
    ["tunnel-token", () => `cloudflared service install ${plantedTunnel()}`],
    ["access-key-id", () => `aws_access_key_id = ${plantedAkid()}`],
    ["s3-secret", () => plantedS3()],
    ["env-literal", () => plantedEnv()],
    ["env-literal", () => `${["API", "TOKEN"].join("_")}=${crypto.randomUUID()}`],
    ["env-literal", () => `export const STORE_SERVICE_TOKEN = "${crypto.randomBytes(20).toString("base64url")}9";`],
    ["env-literal", () => plantedJson()],
    ["env-literal", () => plantedYaml()],
    ["env-literal", () => plantedPassword()],
    ["env-literal", () => `export ${["SMTP", "PASSWD"].join("_")}='${val()}'`],
    ["telegram-bot-token", () => plantedTelegram()],
  ] as const)("%s is a finding", (rule, make) => {
    const found = scanText("fixture.txt", `line one\n${make()}\nline three\n`);
    expect(found.map((f) => f.rule)).toContain(rule);
    expect(found.find((f) => f.rule === rule)?.line).toBe(2);
  });

  it("a finding never carries the matched text", () => {
    const f = scanText("x", plantedEnv())[0];
    expect(Object.keys(f).sort()).toEqual(["line", "path", "rule"]);
  });

  it.each([
    "LITESTREAM_SECRET_ACCESS_KEY=<pasted by the OWNER over his own SSH session>",
    "VYUHA_SESSION_KEY=${{ secrets.VYUHA_SESSION_KEY }}",
    "TAURI_SIGNING_PRIVATE_KEY=$TAURI_KEY",
    "VYUHA_TENANT_HEADER_KEY=",
    'const STORAGE_KEY = "vyuha-sidebar-collapsed-v2";',
    "if (X_TOKEN === y) {}",
    "-----BEGIN PRIVATE KEY-----\\nnot-a-real-key\\n-----END PRIVATE KEY-----",
    "const header = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9';",
    'const FROZEN_SECRET = "venc:1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBBBB1:CCCCCCCCCCCC";',
  ])("no finding for the placeholder / stand-in %s", (text) => {
    expect(scanText("fixture.txt", text)).toEqual([]);
  });

  it("an allowlisted PEM body (by normalised sha256) passes, CRLF or LF", () => {
    const pem = plantedPem();
    const body = pem.split("\n").slice(1, -2).join("\n");
    const allow = new Set([pemBodySha256(body)]);
    expect(scanText("k.pem", pem, allow)).toEqual([]);
    expect(scanText("k.pem", pem.replace(/\n/g, "\r\n"), allow)).toEqual([]);
    expect(scanText("k.pem", pem).map((f) => f.rule)).toEqual(["pem-private-key"]);
  });

  it("data files are scanned by content: a token inside an xlsx member, and in a sqlite / xls byte stream (8-bit or UTF-16LE)", () => {
    const zip = plantedZip("xl/sharedStrings.xml", `<sst><si><t>${plantedTelegram()}</t></si></sst>`);
    expect(scanData("book.xlsx", zip)).toEqual([{ path: "book.xlsx!xl/sharedStrings.xml", line: 1, rule: "telegram-bot-token" }]);
    const nul = Buffer.alloc(64);
    for (const enc of ["latin1", "utf16le"] as const) {
      const raw = Buffer.concat([Buffer.from("SQLite format 3\0"), nul, Buffer.from(plantedPassword(), enc), nul]);
      expect(scanData("vyuha.sqlite", raw).map((f) => f.rule), enc).toEqual(["env-literal"]);
      expect(scanData("vyuha.sqlite", Buffer.concat([Buffer.from([1]), raw])).map((f) => f.rule), `${enc} odd`).toEqual(["env-literal"]);
    }
    expect(scanData("clean.xlsx", plantedZip("xl/sharedStrings.xml", "<sst><si><t>RELIANCE</t></si></sst>"))).toEqual([]);
  });
});

describe("secret scan — the tracked tree (git ls-files)", () => {
  let result: { findings: SecretFinding[]; scanned: number; data: number; zipUnread: number };
  // Measured locally 2026-12-11: ~1.1 s for ~2,100 tracked files (20 MB); ~1.7 s once the 46 xls/xlsx (~8.5 MB) are
  // scanned by content (FIX-B). The Windows CI runner is > 15× slower on
  // file work (AGENTS "Testing"), so the hook gets 60 s instead of vitest's 10 s default.
  beforeAll(() => {
    result = scanFiles(trackedFiles());
  }, 60_000);

  it("scans the tracked tree, not a sample — text files and every tracked spreadsheet / database", () => {
    expect(result.scanned).toBeGreaterThan(1500);
    const dataTracked = trackedFiles().filter((f) => DATA_EXT.test(f)).length;
    expect(dataTracked).toBeGreaterThan(40);
    expect(result.data).toBe(dataTracked);
    expect(result.zipUnread).toBe(0); // every xlsx was read as a zip, none fell back to compressed bytes
    // a real xlsx is read as a zip (members inflated), not as compressed bytes no rule could match
    const names = zipMembers(fs.readFileSync(path.join(root, "tests/fixtures/groww-pnl.xlsx")))?.map((m) => m.name) ?? [];
    expect(names.some((n) => n.startsWith("xl/worksheets/"))).toBe(true);
  });

  it("finds no secret in any tracked file", () => {
    expect(result.findings).toEqual([]);
  });

  it("Oracle's published test key (lane D-KMS's vector file) passes by its allowlisted hash, once that file exists", () => {
    const rel = "tests/kek-oci-vault.test.ts";
    if (!fs.existsSync(path.join(root, rel))) return; // not committed yet in this tree
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    expect(scanText(rel, text, new Set()).map((f) => f.rule)).toContain("pem-private-key"); // it IS a private key…
    expect(scanText(rel, text)).toEqual([]); // …allowed only by its hash
  });

  it("finds none in lane D-OPS's own files either (read from disk, tracked or not)", () => {
    const own = [
      "deploy/oracle/RUNBOOK.md",
      "deploy/oracle/vyuha-web.service",
      "deploy/oracle/cloudflared.md",
      "deploy/oracle/litestream.yml.tmpl",
      "deploy/oracle/litestream.service",
      "lib/platform/replicas/port.ts",
      "lib/platform/replicas/oci-s3.ts",
      "scripts/web-leak-probe.mjs",
      "scripts/web-litestream-config.mjs",
      "scripts/web-purge-replicas.mjs",
      "scripts/web-tunnel-token-check.mjs",
      "tests/deploy-oracle.test.ts",
      "tests/secret-scan.test.ts",
    ];
    const r = scanFiles(own);
    expect(r.scanned).toBe(own.length);
    expect(r.findings).toEqual([]);
  });
});
