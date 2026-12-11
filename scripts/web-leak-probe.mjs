// v5.0 W3a (lane D-OPS) — the web cross-tenant leak probe (R2 §6.3). Run after EVERY web deploy (RUNBOOK step 8).
//
// Two modes:
//   1. ON THE VM (as user vyuha), before the walk:
//        node scripts/web-leak-probe.mjs --mint-test-sessions --out /var/lib/vyuha/leak-probe/sessions.json
//      Creates (once) two TEST tenants — iss "vyuha-leak-probe", subs "test-a" / "test-b", never a real store
//      account — provisions their books from the seed template, names each book's first account with its marker
//      (ALPHA-A / BRAVO-B), writes one 2-hour `sessions` row each and the two cookies to --out (0600).
//      `--revoke-test-sessions` revokes every session of the two test tenants afterwards.
//      UNVERIFIED until W3b/W4: the control tables are written to R2 §2.2 (lane D-CONTROL) and the cookie to
//      R2 §5.1 `v1.<sid>.<exp>.<hmac>` with HMAC-SHA256(VYUHA_SESSION_KEY, "v1.<sid>.<exp>") base64url — D-AUTH (W3b)
//      fixes the real format in lib/platform/identity/session.ts; re-check this minter against it before W4.
//   2. FROM THE OWNER'S MACHINE, through Cloudflare:
//        node scripts/web-leak-probe.mjs --base https://app.vyuhalens.com --sessions sessions.json \
//             --vm-ip <public IP> --action-manifest server-reference-manifest.json
//      Walks EVERY `tenant` entry of tests/helpers/tenant-route-registry.ts (routes, pages; dynamic segments filled
//      with "1") as A and as B, GET, redirect "manual". Server actions are not reachable by path: each action id in
//      the build's .next/server/server-reference-manifest.json is POSTed with a `Next-Action` header and body "[]";
//      without the manifest the actions are reported NOT PROBED and the run fails (exit 2).
//      Asserts: no response to B carries A's marker and vice versa; each tenant's own marker is seen at least once
//      (else the seeding failed and the walk proves nothing); every authenticated response has Cache-Control with
//      `no-store` AND `private`; signed out → 303 / 401 on every tenant route; a forged `x-vyuha-tenant` alone →
//      303 / 401 and no marker; a direct http://<VM IP>:3000 (and :80) connect gets NO HTTP answer.
//      Output line: `routes probed = N, cross-tenant reads = K`. Exit 0 only when every check holds.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const PROBE_ISS = "vyuha-leak-probe";
export const TEST_SUBS = Object.freeze({ A: "test-a", B: "test-b" });
export const DEFAULT_MARKERS = Object.freeze({ A: "ALPHA-A", B: "BRAVO-B" });
const B32 = "abcdefghijklmnopqrstuvwxyz234567";

/** R2 §2.2: tenant_id = base32(sha256(iss|sub))[0..26], lower-case (lib/platform/storage/port.ts accepts a-z2-7 × 26). */
export function tenantIdFor(iss, sub) {
  const h = crypto.createHash("sha256").update(`${iss}|${sub}`).digest();
  let bits = "";
  for (const b of h) bits += b.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i < 26; i++) out += B32[parseInt(bits.slice(i * 5, i * 5 + 5), 2)];
  return out;
}

/** The `tenant` entries of tests/helpers/tenant-route-registry.ts (its `const TENANT: string[] = [ … ];` block). */
export function tenantEntriesFromRegistry(text) {
  const start = text.indexOf("const TENANT: string[] = [");
  if (start < 0) throw new Error("Registry has no `const TENANT: string[] = [` block — the probe cannot know the routes.");
  const end = text.indexOf("\n];", start);
  const block = text.slice(start, end);
  return [...block.matchAll(/^\s*"([^"]+)"/gm)].map((m) => m[1]);
}

/** app/(app)/trades/[id]/page.tsx → /trades/1 ; app/api/x/route.ts → /api/x ; anything else → an action file. */
export function entryToTarget(file) {
  const m = /^app\/(.*?)(?:\/)?(route\.ts|page\.tsx)$/.exec(file);
  if (!m) return { file, kind: "action" };
  const segs = m[1]
    .split("/")
    .filter((s) => s && !/^\(.*\)$/.test(s))
    .map((s) => (/^\[.*\]$/.test(s) ? "1" : s));
  return { file, kind: m[2] === "route.ts" ? "route" : "page", url: `/${segs.join("/")}` };
}

/** Action ids from a Next server-reference-manifest.json ({ node: { <id>: … }, edge: { <id>: … } }). */
export function actionIdsFromManifest(json) {
  return [...new Set([...Object.keys(json?.node ?? {}), ...Object.keys(json?.edge ?? {})])].sort();
}

const cacheOk = (res) => {
  const cc = (res.headers.get("cache-control") ?? "").toLowerCase();
  return cc.includes("no-store") && cc.includes("private");
};

/**
 * The walk. Pure apart from the injected fetch.
 * @param {{ base: string, targets: {file:string,kind:string,url?:string}[], actionIds: string[] | null,
 *           sessions: { A: {cookie:string, tenant:string, marker:string}, B: {cookie:string, tenant:string, marker:string} },
 *           vmIp?: string | null, fetchImpl: typeof fetch }} p
 */
export async function runProbe(p) {
  const problems = [];
  const crossReads = [];
  const seenOwn = { A: false, B: false };
  let probed = 0;
  const other = { A: "B", B: "A" };
  const req = (url, init) => p.fetchImpl(url, { redirect: "manual", ...init });

  const check = async (label, url, init) => {
    for (const who of ["A", "B"]) {
      const s = p.sessions[who];
      const res = await req(url, { ...init, headers: { ...(init.headers ?? {}), cookie: s.cookie } });
      const body = await res.text();
      if (body.includes(p.sessions[other[who]].marker)) crossReads.push(`${label} as ${who} carried ${other[who]}'s marker`);
      if (body.includes(s.marker)) seenOwn[who] = true;
      if (!cacheOk(res)) problems.push(`${label} as ${who}: Cache-Control lacks no-store/private`);
    }
    probed++;
  };

  const pathTargets = p.targets.filter((t) => t.kind !== "action");
  for (const t of pathTargets) {
    const url = `${p.base}${t.url}`;
    await check(`${t.file} (${t.url})`, url, { method: "GET" });
    const out = await req(url, { method: "GET" });
    await out.text();
    if (out.status !== 303 && out.status !== 401) problems.push(`${t.file}: signed out answered ${out.status} (want 303/401)`);
    const forged = await req(url, { method: "GET", headers: { "x-vyuha-tenant": p.sessions.A.tenant } });
    const fb = await forged.text();
    if (forged.status !== 303 && forged.status !== 401) problems.push(`${t.file}: forged x-vyuha-tenant alone answered ${forged.status}`);
    if (fb.includes(p.sessions.A.marker)) crossReads.push(`${t.file}: forged x-vyuha-tenant alone carried A's marker`);
  }

  const actionFiles = p.targets.filter((t) => t.kind === "action");
  if (p.actionIds === null) {
    problems.push(`actions NOT PROBED: ${actionFiles.length} action file(s) (${actionFiles.map((t) => t.file).join(", ")}) — pass --action-manifest`);
  } else {
    for (const id of p.actionIds) {
      await check(`action ${id.slice(0, 12)}…`, `${p.base}/`, {
        method: "POST",
        // R2 §5.2 rule 5: a mutating request without Origin / Sec-Fetch-Site is 403 before it reaches the action
        headers: { "next-action": id, "content-type": "text/plain;charset=UTF-8", origin: p.base, "sec-fetch-site": "same-origin" },
        body: "[]",
      });
    }
  }

  if (!seenOwn.A || !seenOwn.B) {
    problems.push(`own marker never seen (A:${seenOwn.A} B:${seenOwn.B}) — the test books are not seeded, the walk proves nothing`);
  }

  if (p.vmIp) {
    for (const port of [3000, 80]) {
      try {
        const res = await p.fetchImpl(`http://${p.vmIp}:${port}/login`, { redirect: "manual", signal: AbortSignal.timeout(5000) });
        problems.push(`direct connect to the VM IP on :${port} got HTTP ${res.status} — a port is open`);
      } catch {
        // refused / timed out = the wanted outcome
      }
    }
  } else {
    problems.push("direct VM-IP connect NOT CHECKED — pass --vm-ip");
  }

  return { probed, crossReads, problems, line: `routes probed = ${probed}, cross-tenant reads = ${crossReads.length}` };
}

// ---------------- mint mode (on the VM) ----------------
export function mintCookie(sid, exp, sessionKey) {
  const mac = crypto.createHmac("sha256", sessionKey).update(`v1.${sid}.${exp}`).digest("base64url");
  return `__Host-vyuha-session=v1.${sid}.${exp}.${mac}`;
}

async function mintTestSessions(env, out) {
  for (const n of ["VYUHA_CONTROL_DB", "VYUHA_TENANT_ROOT", "VYUHA_SEED_TEMPLATE", "VYUHA_SESSION_KEY"]) {
    if (!env[n]) throw new Error(`${n} is not set.`);
  }
  const { default: Database } = await import("better-sqlite3");
  const control = new Database(env.VYUHA_CONTROL_DB, { fileMustExist: true });
  const nowIso = new Date().toISOString();
  const expSec = Math.floor(Date.now() / 1000) + 2 * 3600;
  const result = {};
  try {
    for (const who of ["A", "B"]) {
      const sub = TEST_SUBS[who];
      const tenant = tenantIdFor(PROBE_ISS, sub);
      const existing = control.prepare("SELECT iss, sub FROM tenants WHERE tenant_id = ?").get(tenant);
      if (existing && (existing.iss !== PROBE_ISS || existing.sub !== sub)) {
        throw new Error(`Tenant ${tenant} exists and is not a leak-probe tenant — refusing.`);
      }
      const dir = path.join(env.VYUHA_TENANT_ROOT, "t", tenant.slice(0, 2), tenant);
      const book = path.join(dir, "vyuha.sqlite");
      if (!fs.existsSync(book)) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.copyFileSync(env.VYUHA_SEED_TEMPLATE, book, fs.constants.COPYFILE_EXCL);
      }
      const db = new Database(book, { fileMustExist: true });
      try {
        const marker = DEFAULT_MARKERS[who];
        const first = db.prepare("SELECT min(id) AS id FROM accounts").get();
        if (first?.id != null) db.prepare("UPDATE accounts SET name = ? WHERE id = ?").run(marker, first.id);
        else db.prepare("INSERT INTO accounts (name) VALUES (?)").run(marker);
      } finally {
        db.close();
      }
      control
        .prepare(
          "INSERT OR IGNORE INTO tenants (tenant_id, iss, sub, status, created_at, last_seen_at) VALUES (?, ?, ?, 'active', ?, ?)",
        )
        .run(tenant, PROBE_ISS, sub, nowIso, nowIso);
      const sid = crypto.randomBytes(32).toString("base64url");
      const sidSha = crypto.createHash("sha256").update(sid).digest("hex");
      control
        .prepare("INSERT INTO sessions (sid_sha256, tenant_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
        .run(sidSha, tenant, nowIso, new Date(expSec * 1000).toISOString(), nowIso);
      result[who] = { tenant, marker: DEFAULT_MARKERS[who], cookie: mintCookie(sid, expSec, env.VYUHA_SESSION_KEY) };
    }
  } finally {
    control.close();
  }
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
  fs.writeFileSync(out, JSON.stringify({ v: 1, expiresAt: new Date(expSec * 1000).toISOString(), ...result }, null, 2), {
    mode: 0o600,
  });
  console.log(`[vyuha] leak probe: 2 TEST sessions minted (expire in 2 h) → ${out}`);
}

async function revokeTestSessions(env) {
  const { default: Database } = await import("better-sqlite3");
  const control = new Database(env.VYUHA_CONTROL_DB, { fileMustExist: true });
  try {
    const ids = Object.values(TEST_SUBS).map((s) => tenantIdFor(PROBE_ISS, s));
    const r = control
      .prepare("UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL AND tenant_id IN (?, ?)")
      .run(new Date().toISOString(), ...ids);
    console.log(`[vyuha] leak probe: ${r.changes} test session(s) revoked`);
  } finally {
    control.close();
  }
}

// ---------------- CLI (no import.meta, no top-level await) ----------------
const invokedAsCli = !!process.argv[1] && /web-leak-probe\.mjs$/.test(process.argv[1].replace(/\\/g, "/"));
if (invokedAsCli) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  Promise.resolve()
    .then(async () => {
      if (args.includes("--mint-test-sessions")) {
        await mintTestSessions(process.env, opt("--out") ?? "/var/lib/vyuha/leak-probe/sessions.json");
        return;
      }
      if (args.includes("--revoke-test-sessions")) {
        await revokeTestSessions(process.env);
        return;
      }
      const base = (opt("--base") ?? "").replace(/\/+$/, "");
      if (!/^https:\/\//.test(base)) throw new Error("--base https://app.vyuhalens.com is required (the probe goes through Cloudflare).");
      const sessions = JSON.parse(fs.readFileSync(opt("--sessions") ?? "", "utf8"));
      const registry = fs.readFileSync(opt("--registry") ?? "tests/helpers/tenant-route-registry.ts", "utf8");
      const targets = tenantEntriesFromRegistry(registry).map(entryToTarget);
      const manifest = opt("--action-manifest");
      const actionIds = manifest ? actionIdsFromManifest(JSON.parse(fs.readFileSync(manifest, "utf8"))) : null;
      const r = await runProbe({ base, targets, actionIds, sessions, vmIp: opt("--vm-ip") ?? null, fetchImpl: globalThis.fetch });
      console.log(r.line);
      for (const c of r.crossReads) console.log(`CROSS-TENANT READ: ${c}`);
      for (const q of r.problems) console.log(`PROBLEM: ${q}`);
      process.exitCode = r.crossReads.length ? 1 : r.problems.length ? 2 : 0;
    })
    .catch((e) => {
      console.error(`[vyuha] leak probe FAILED: ${e?.message ?? e}`);
      process.exitCode = 1;
    });
}
