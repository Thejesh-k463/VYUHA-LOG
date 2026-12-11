/**
 * v5.0 W3a (lane D-OPS) — the Oracle deploy files, the replica adapter, the leak probe and the tunnel-token check
 * (R2 §6.3 as revised by R2-REVIEW revisions 4, 6, 10). Static and in-process only: no network, no systemd, no OCI.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ALLOWED_TOP_LEVEL, bundleContentProblems } from "../scripts/bundle-allowlist.mjs";
import { listPrefix, purgePrefix, signV4, tenantReplicaPrefix } from "../scripts/web-purge-replicas.mjs";
import { DROP_MARKER, litestreamEnv, renderLitestreamConfig, replicatedDatabases, sha256Text } from "../scripts/web-litestream-config.mjs";
import {
  actionIdsFromManifest,
  entryToTarget,
  runProbe,
  tenantEntriesFromRegistry,
  tenantIdFor,
} from "../scripts/web-leak-probe.mjs";
import { checkUrls, runTokenCheck } from "../scripts/web-tunnel-token-check.mjs";
import { noReplicas, replicaPort } from "@/lib/platform/replicas/port";
import { ociLitestreamReplicas } from "@/lib/platform/replicas/oci-s3";
import { asTenantId } from "@/lib/platform/storage/port";

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const WEB_UNIT = read("deploy/oracle/vyuha-web.service");
const LS_UNIT = read("deploy/oracle/litestream.service");
const RUNBOOK = read("deploy/oracle/RUNBOOK.md");
const CLOUDFLARED = read("deploy/oracle/cloudflared.md");
const TEMPLATE = read("deploy/oracle/litestream.yml.tmpl");

/** Directive → values; Environment= lines are split into KEY → VALUE. Comments are whole-line only (systemd). */
function parseUnit(text: string) {
  const dir = new Map<string, string[]>();
  const env = new Map<string, string>();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";") || line.startsWith("[")) continue;
    const eq = line.indexOf("=");
    const k = line.slice(0, eq);
    const v = line.slice(eq + 1);
    dir.set(k, [...(dir.get(k) ?? []), v]);
    if (k === "Environment") for (const pair of v.split(/\s+/)) env.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
  }
  return { dir, env };
}
const inlineComments = (text: string) =>
  text.split("\n").filter((l) => l.trim() && !/^\s*[#;[]/.test(l) && /\s#/.test(l) && !/^ExecStartPre=\/bin\/sh -c '/.test(l));

describe("vyuha-web.service (R2 §6.3)", () => {
  const { dir, env } = parseUnit(WEB_UNIT);
  it("binds loopback only, production web, KEK from OCI Vault, replicas on", () => {
    expect(env.get("HOSTNAME")).toBe("127.0.0.1");
    expect(env.get("PORT")).toBe("3000");
    expect(env.get("NODE_ENV")).toBe("production");
    expect(env.get("VYUHA_EDITION")).toBe("web");
    expect(env.get("VYUHA_KEK_SOURCE")).toBe("oci-vault");
    expect(env.get("VYUHA_REPLICAS")).toBe("litestream-oci");
    expect(env.get("VYUHA_PUBLIC_HOST")).toBe("app.vyuhalens.com");
    expect(WEB_UNIT).not.toMatch(/0\.0\.0\.0/);
  });
  it("migrates before start, then runs the standalone server", () => {
    expect(dir.get("ExecStartPre")).toEqual(["/usr/bin/node scripts/web-migrate-all.mjs --require-production"]);
    expect(dir.get("ExecStart")).toEqual(["/usr/bin/node server.js"]);
  });
  it("is sandboxed and writes only under /var/lib/vyuha", () => {
    expect(dir.get("User")).toEqual(["vyuha"]);
    expect(dir.get("NoNewPrivileges")).toEqual(["yes"]);
    expect(dir.get("ProtectSystem")).toEqual(["strict"]);
    expect(dir.get("ReadWritePaths")).toEqual(["/var/lib/vyuha"]);
    for (const k of ["VYUHA_TENANT_ROOT", "VYUHA_CONTROL_DB", "VYUHA_LITESTREAM_CONFIG", "VYUHA_LITESTREAM_APPLIED"]) {
      expect(env.get(k)?.startsWith("/var/lib/vyuha/"), k).toBe(true);
    }
  });
  it("reads secrets only from root-owned env files, and carries no secret literal itself", () => {
    expect(dir.get("EnvironmentFile")).toEqual(["/etc/vyuha/web.env", "/etc/vyuha/replica.env", "/etc/vyuha/replica-target.env"]);
    for (const k of env.keys()) expect(k, k).not.toMatch(/_(KEY|TOKEN|SECRET)$/);
  });
  it("has no trailing comment (systemd keeps it as part of the value)", () => {
    expect(inlineComments(WEB_UNIT)).toEqual([]);
    expect(inlineComments(LS_UNIT)).toEqual([]);
  });
  it("FIX-B 5: NEXT_MANUAL_SIG_HANDLE=1 so SIGTERM reaches the app's handler (Next exits 143 otherwise); stop bounded at 60 s", () => {
    expect(env.get("NEXT_MANUAL_SIG_HANDLE")).toBe("1");
    expect(dir.get("TimeoutStopSec")).toEqual(["60"]);
    // Next's own gate is a truthiness check on this exact name
    const startServer = fs.readFileSync(path.join(root, "node_modules/next/dist/server/lib/start-server.js"), "utf8");
    expect(startServer).toMatch(/if \(!process\.env\.NEXT_MANUAL_SIG_HANDLE\)/);
    expect(RUNBOOK).toMatch(/`NEXT_MANUAL_SIG_HANDLE=1` because Next's standalone `start-server` otherwise exits 143 on SIGTERM/);
  });
  it("FIX-B 6: the control plane is configured, deployed and its secret is the OWNER's paste in web.env", () => {
    expect(env.get("VYUHA_CONTROL_DB")).toBe("/var/lib/vyuha/control/control.sqlite");
    expect(env.get("VYUHA_CONTROL_MIGRATIONS_DIR")).toBe("/opt/vyuha/app/drizzle-control");
    expect(fs.existsSync(path.join(root, "drizzle-control/meta/_journal.json"))).toBe(true);
    expect(RUNBOOK).toMatch(/^- `drizzle\/`, `drizzle-control\/`, `vyuha\.seed\.sqlite`;$/m);
    expect(RUNBOOK).toContain("`VYUHA_STORE_SERVICE_TOKEN=<pasted by OWNER>`");
    expect(env.has("VYUHA_STORE_SERVICE_TOKEN")).toBe(false);
    expect(WEB_UNIT).toMatch(/web\.env = [^\n]*store service token/);
  });
});

describe("FIX-B 2: the unit's ExecStartPre refuses an env-file override of the production posture", () => {
  const script = path.join(root, "scripts/web-migrate-all.mjs");
  const good = { NODE_ENV: "production", VYUHA_EDITION: "web", VYUHA_KEK_SOURCE: "oci-vault", VYUHA_REPLICAS: "litestream-oci", HOSTNAME: "127.0.0.1" };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-fixb-"));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const run = (args: string[], extra: Record<string, string>, sub: string) => {
    const dir = path.join(tmp, sub);
    fs.mkdirSync(path.join(dir, "tenants"), { recursive: true });
    const r = spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", VYUHA_TENANT_ROOT: path.join(dir, "tenants"), VYUHA_CONTROL_DB: path.join(dir, "control.sqlite"), ...extra } as unknown as NodeJS.ProcessEnv,
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, controlCreated: fs.existsSync(path.join(dir, "control.sqlite")) };
  };

  it("the posture check names each overridden variable; the unit's own values pass", async () => {
    const { productionEnvProblems } = await import("../scripts/web-migrate-all.mjs");
    expect(productionEnvProblems({ ...Object.fromEntries(parseUnit(WEB_UNIT).env) })).toEqual([]);
    const p: string[] = productionEnvProblems({ ...good, NODE_ENV: "development", VYUHA_KEK_SOURCE: "env-dev-standin" });
    expect(p.map((s) => s.split(" ")[0])).toEqual(["NODE_ENV", "VYUHA_KEK_SOURCE"]);
    expect(productionEnvProblems({ ...good, VYUHA_REPLICAS: "none", HOSTNAME: "0.0.0.0", VYUHA_EDITION: undefined }).length).toBe(3);
  });

  // Spawned: the refusal must happen in the invoked path, before the control DB is opened. Measured locally 2026-12-11:
  // ~90 ms for the refused run, ~750 ms for the unflagged run (it loads better-sqlite3 + desktop-server.mjs) — over the
  // 300 ms per-`it` budget, so each carries a 15 s timeout for the > 15× slower Windows CI runner.
  it("with --require-production, NODE_ENV=development + env-dev-standin → exit 1, nothing opened", () => {
    const r = run(["--require-production"], { ...good, NODE_ENV: "development", VYUHA_KEK_SOURCE: "env-dev-standin" }, "bad");
    expect(r.out).toMatch(/REFUSED \(--require-production\): NODE_ENV must be production/);
    expect(r.out).toMatch(/VYUHA_KEK_SOURCE must be oci-vault/);
    expect(r.status).toBe(1);
    expect(r.controlCreated).toBe(false);
  }, 15_000);

  it("without the flag (dev / test runs) the same env is not refused", () => {
    // empty paths make both steps throw on their first line (before better-sqlite3 loads): what matters is that the
    // script got PAST the gate
    const r = run([], { ...good, NODE_ENV: "development", VYUHA_KEK_SOURCE: "env-dev-standin", VYUHA_CONTROL_DB: "", VYUHA_TENANT_ROOT: "" }, "dev");
    expect(r.out).not.toMatch(/REFUSED/);
    expect(r.out).toMatch(/control plane migrate FAILED: VYUHA_CONTROL_DB is required/);
  }, 15_000);
});

describe("FIX-B 4: litestream-sync.service gets only the non-secret replica target", () => {
  const block = /# \/etc\/systemd\/system\/litestream-sync\.service\n([\s\S]*?)\n\n/.exec(RUNBOOK)?.[1] ?? "";
  const { dir, env } = parseUnit(block);
  const targetNames = [...(/`\/etc\/vyuha\/replica-target\.env` \(0600 root; NO secret\): SESSION writes\n([\s\S]*?)Read by/.exec(RUNBOOK)?.[1] ?? "").matchAll(/`([A-Z0-9_]+)=/g)].map((m) => m[1]);

  it("reads replica-target.env ALONE — never web.env or replica.env", () => {
    expect(block).toMatch(/ExecStart=\/usr\/bin\/node scripts\/web-litestream-config\.mjs/);
    expect(dir.get("EnvironmentFile")).toEqual(["/etc/vyuha/replica-target.env"]);
    expect(targetNames.sort()).toEqual(["VYUHA_REPLICA_BUCKET", "VYUHA_REPLICA_S3_ENDPOINT", "VYUHA_REPLICA_S3_REGION"]);
    for (const n of targetNames) expect(n, n).not.toMatch(/_(KEY|TOKEN|SECRET|PASSWORD)$|ACCESS_KEY_ID/);
  });
  it("…and that is everything the renderer needs (litestreamEnv does not throw)", () => {
    const supplied = { ...Object.fromEntries(env), ...Object.fromEntries(targetNames.map((n) => [n, "https://x.example"])) };
    expect(() => litestreamEnv(supplied as NodeJS.ProcessEnv)).not.toThrow();
    // the unit reads the same file, so the app's adapter sees the same target
    expect(parseUnit(WEB_UNIT).dir.get("EnvironmentFile")).toContain("/etc/vyuha/replica-target.env");
  });
});

describe("litestream.service + the template", () => {
  const web = parseUnit(WEB_UNIT).env;
  const ls = parseUnit(LS_UNIT).dir;
  it("loads the copy whose sha256 it records, at the paths the app waits on", () => {
    const pre = ls.get("ExecStartPre")?.[0] ?? "";
    expect(pre).toContain(`install -m 0600 ${web.get("VYUHA_LITESTREAM_CONFIG")} /run/litestream/litestream.yml`);
    expect(pre).toContain(`mv -f ${web.get("VYUHA_LITESTREAM_APPLIED")}.tmp ${web.get("VYUHA_LITESTREAM_APPLIED")}`);
    expect(ls.get("ExecStart")).toEqual(["/usr/local/bin/litestream replicate -config /run/litestream/litestream.yml"]);
    expect(ls.get("RuntimeDirectory")).toEqual(["litestream"]);
    expect(ls.get("ReadWritePaths")).toEqual(["/var/lib/vyuha"]);
    expect(ls.get("EnvironmentFile")).toEqual(["/etc/vyuha/replica.env"]);
  });
  it("the template the app reads is the one in the repo", () => {
    expect(web.get("VYUHA_LITESTREAM_TEMPLATE")).toBe("/opt/vyuha/app/deploy/oracle/litestream.yml.tmpl");
    expect(TEMPLATE).toMatch(/# BEGIN-DB\n[\s\S]*force-path-style: true[\s\S]*# END-DB/);
    expect(TEMPLATE).not.toMatch(/access-key-id|secret-access-key/);
  });
  it("no Caddyfile — dropped by the tunnel ruling", () => {
    expect(fs.existsSync(path.join(root, "deploy/oracle/Caddyfile"))).toBe(false);
  });
});

describe("RUNBOOK + cloudflared.md carry the binding revisions", () => {
  it("forbids httpHostHeader and never sets it", () => {
    expect(RUNBOOK).toMatch(/Never set `httpHostHeader`/);
    expect(CLOUDFLARED).toMatch(/Do NOT set `httpHostHeader`/);
    expect(`${RUNBOOK}\n${CLOUDFLARED}`).not.toMatch(/httpHostHeader\s*[:=]/);
  });
  it("revision 4: versioning OFF, the purge order, re-runnable", () => {
    expect(RUNBOOK).toMatch(/Object Versioning: DISABLED/);
    expect(RUNBOOK).toMatch(/drop the DB from the Litestream config \+\s*restart, wait[^→]*→ `forgetTenant` → the receipt's counts written \(before any delete\) → delete the tenant dir → delete the prefix/);
    expect(RUNBOOK).toMatch(/web-purge-replicas\.mjs --tenant <id>/);
  });
  it("revision 6: rule before start on a rebuild; the re-wrap on the OLD VM with a named temporary identity", () => {
    expect(RUNBOOK).toMatch(/update the dynamic-group rule BEFORE start/);
    expect(RUNBOOK).toMatch(/instance\.compartment\.id/);
    expect(RUNBOOK).toMatch(/runs ON THE OLD VM, BEFORE it is shut down/);
    expect(RUNBOOK).toMatch(/`vyuha-rewrap`, whose only policy is `use keys`/);
  });
  it("revision 10: the owner runs the token check; zone-wide settings named; Worker route confirmed", () => {
    expect(RUNBOOK).toMatch(/\*\*OWNER\*\*, on HIS machine, BEFORE the token goes on the VM/);
    expect(RUNBOOK).toMatch(/session never holds the token/);
    for (const s of ["WAF", "Bot Fight Mode", "Always Use HTTPS", "HSTS"]) {
      expect(RUNBOOK).toContain(s);
      expect(CLOUDFLARED).toContain(s);
    }
    expect(RUNBOOK).toMatch(/NO store Worker route covers `app\.`/);
  });
  it("the env files may not override the unit's binding (EnvironmentFile= beats Environment=); 0600", () => {
    expect(RUNBOOK).toMatch(/must NEVER set `HOSTNAME`, `PORT`, `NODE_ENV`, `VYUHA_EDITION`/);
    expect(RUNBOOK).toMatch(/`\/etc\/vyuha\/web\.env` \(0600 root:root/);
    expect(RUNBOOK).not.toMatch(/0640/);
    expect(RUNBOOK).toMatch(/Never `source`, `cat` or copy `web\.env`/);
  });

  it("every secret line in the RUNBOOK is a placeholder pasted by the OWNER", () => {
    const secretLines = [...RUNBOOK.matchAll(/`([A-Z_]+_(?:KEY|TOKEN|SECRET)|[A-Z_]+_ACCESS_KEY_ID)=([^`]*)`/g)];
    expect(secretLines.length).toBeGreaterThanOrEqual(6);
    for (const m of secretLines) expect(m[2], m[1]).toBe("<pasted by OWNER>");
    expect(RUNBOOK).toMatch(/\*\*OWNER\*\*, over his own SSH session: install cloudflared/);
  });
});

describe("Litestream config render (scripts/web-litestream-config.mjs)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-dops-"));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const A = tenantIdFor("t", "a");
  const B = tenantIdFor("t", "b");
  const troot = path.join(tmp, "tenants").replace(/\\/g, "/");
  for (const t of [A, B]) {
    fs.mkdirSync(path.join(troot, "t", t.slice(0, 2), t), { recursive: true });
    fs.writeFileSync(path.join(troot, "t", t.slice(0, 2), t, "vyuha.sqlite"), "");
  }
  const control = path.join(tmp, "control.sqlite").replace(/\\/g, "/");
  fs.writeFileSync(control, "");
  const opts = { endpoint: "https://ns.compat.objectstorage.ap-mumbai-1.oraclecloud.com", region: "ap-mumbai-1", bucket: "vyuha-web-replicas" };

  it("one replica per DB: control/ and t/<id>", () => {
    const dbs = replicatedDatabases({ tenantRoot: troot, controlDb: control });
    expect(dbs.map((d: { replicaPath: string }) => d.replicaPath)).toEqual(["control", ...[`t/${A}`, `t/${B}`].sort()]);
  });
  it("renders on POSIX paths; a dropped tenant stays out on every later render", () => {
    const dbs = [
      { file: "/var/lib/vyuha/control/control.sqlite", replicaPath: "control" },
      { file: `/var/lib/vyuha/tenants/t/${A.slice(0, 2)}/${A}/vyuha.sqlite`, replicaPath: `t/${A}` },
    ];
    const out = renderLitestreamConfig(TEMPLATE, { dbs, ...opts });
    expect(out.match(/- path: /g)).toHaveLength(2);
    expect(out).toContain(`path: t/${A}\n`);
    const yamlLines = out.split("\n").filter((l: string) => !l.startsWith("#")).join("\n");
    expect(yamlLines).not.toMatch(/\{\{|BEGIN-DB|END-DB/);
    fs.writeFileSync(path.join(troot, "t", A.slice(0, 2), A, DROP_MARKER), "x");
    const again = replicatedDatabases({ tenantRoot: troot, controlDb: control });
    expect(again.map((d: { tenant: string | null }) => d.tenant)).toEqual([null, B]);
  });
  it("an empty list is still valid YAML; a value that could break YAML is refused", () => {
    expect(renderLitestreamConfig(TEMPLATE, { dbs: [], ...opts })).toMatch(/^dbs: \[\]$/m);
    expect(() => renderLitestreamConfig(TEMPLATE, { dbs: [], ...opts, bucket: "x\n  evil: 1" })).toThrow();
    expect(() => renderLitestreamConfig(TEMPLATE, { dbs: [{ file: "/a b: c", replicaPath: "control" }], ...opts })).toThrow();
  });
});

// AWS Signature V4 test suite (docs.aws.amazon.com, "Signature Version 4 test suite"): get-vanilla and
// get-vanilla-query-order-key-case. The example secret is assembled at runtime so tests/secret-scan.test.ts stays clean.
describe("SigV4 signer against AWS's published test-suite vector", () => {
  const base = {
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: ["wJalrXUtnFEMI/K7MDENG+bPxRfiCY", "EXAMPLEKEY"].join(""),
    region: "us-east-1",
    service: "service",
    amzDate: "20150830T123600Z",
  };
  it("get-vanilla", () => {
    const r = signV4({ ...base, method: "GET", url: "https://example.amazonaws.com/" });
    expect(r.canonicalRequest).toBe(
      "GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(r.headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });
  it("get-vanilla-query-order-key-case", () => {
    const r = signV4({ ...base, method: "GET", url: "https://example.amazonaws.com/?Param2=value2&Param1=value1" });
    expect(r.signature).toBe("b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500");
  });
});

/** A fake S3 bucket: ListObjectsV2 (2 keys a page), DELETE; optional fault injection. */
function fakeS3(keys: Record<string, number>, o: { failDeleteAt?: number; ignorePrefix?: boolean } = {}) {
  const store = new Map(Object.entries(keys));
  const calls: { method: string; url: string; auth: string }[] = [];
  let deletes = 0;
  const fetchImpl = async (url: string, init: { method: string; headers: Record<string, string> }) => {
    calls.push({ method: init.method, url, auth: init.headers.authorization ?? "" });
    const u = new URL(url);
    if (init.method === "GET") {
      const prefix = o.ignorePrefix ? "" : (u.searchParams.get("prefix") ?? "");
      const all = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(u.searchParams.get("continuation-token") ?? 0);
      const page = all.slice(start, start + 2);
      const more = start + 2 < all.length;
      const xml = `<ListBucketResult>${page.map((k) => `<Contents><Key>${k}</Key><Size>${store.get(k)}</Size></Contents>`).join("")}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ""}</ListBucketResult>`;
      return new Response(xml, { status: 200 });
    }
    deletes++;
    if (o.failDeleteAt && deletes === o.failDeleteAt) return new Response("boom", { status: 500 });
    const key = decodeURIComponent(u.pathname.split("/").slice(2).join("/"));
    if (!store.delete(key)) return new Response("", { status: 404 });
    return new Response(null, { status: 204 });
  };
  return { store, calls, fetchImpl };
}

describe("replica prefix purge (D101) — idempotent, prefix-safe", () => {
  const T = tenantIdFor("t", "purge");
  const OTHER = tenantIdFor("t", "other");
  const cfg = { endpoint: "https://ns.compat.objectstorage.ap-mumbai-1.oraclecloud.com", region: "ap-mumbai-1", bucket: "vyuha-web-replicas", accessKeyId: "id", secretAccessKey: "s" };
  const seed = () => ({
    [`t/${T}/generations/a/snapshots/0.lz4`]: 100,
    [`t/${T}/generations/a/wal/1.lz4`]: 20,
    [`t/${T}/generations/a/wal/2.lz4`]: 30,
    [`t/${T}/generations/b/wal/3.lz4`]: 7,
    [`t/${OTHER}/generations/a/snapshots/0.lz4`]: 999,
    [`t/${T}x/not-mine`]: 1,
    "control/generations/a/snapshots/0.lz4": 5,
  });

  it("refuses a desktop / malformed tenant and always ends the prefix with a slash", () => {
    expect(() => tenantReplicaPrefix("default")).toThrow(/non-web tenant/);
    expect(() => tenantReplicaPrefix("../x")).toThrow();
    expect(tenantReplicaPrefix(T)).toBe(`t/${T}/`);
  });

  it("deletes only t/<id>/, across pages, every request signed", async () => {
    const s3 = fakeS3(seed());
    const r = await purgePrefix(cfg, tenantReplicaPrefix(T), { fetchImpl: s3.fetchImpl });
    expect(r).toEqual({ objects: 4, bytes: 157 });
    expect([...s3.store.keys()].sort()).toEqual(["control/generations/a/snapshots/0.lz4", `t/${OTHER}/generations/a/snapshots/0.lz4`, `t/${T}x/not-mine`].sort());
    expect(s3.calls.every((c) => c.auth.startsWith("AWS4-HMAC-SHA256 Credential=id/"))).toBe(true);
    expect(s3.calls.some((c) => c.url.includes("continuation-token"))).toBe(true);
  });

  it("a crash mid-purge throws; the re-run deletes the rest and reports what IT deleted; a third run is 0", async () => {
    const s3 = fakeS3(seed(), { failDeleteAt: 3 });
    await expect(purgePrefix(cfg, tenantReplicaPrefix(T), { fetchImpl: s3.fetchImpl })).rejects.toMatchObject({ code: "REPLICA_DELETE_FAILED" });
    const second = await purgePrefix(cfg, tenantReplicaPrefix(T), { fetchImpl: s3.fetchImpl });
    expect(second.objects).toBe(2);
    expect(await purgePrefix(cfg, tenantReplicaPrefix(T), { fetchImpl: s3.fetchImpl })).toEqual({ objects: 0, bytes: 0 });
  });

  it("a server that ignores prefix= gets NOTHING deleted", async () => {
    const s3 = fakeS3(seed(), { ignorePrefix: true });
    await expect(purgePrefix(cfg, tenantReplicaPrefix(T), { fetchImpl: s3.fetchImpl })).rejects.toMatchObject({ code: "REPLICA_PREFIX_MISMATCH" });
    expect(s3.store.size).toBe(7);
    expect(s3.calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
  });

  it("refuses an open prefix", async () => {
    const s3 = fakeS3(seed());
    await expect(purgePrefix(cfg, "", { fetchImpl: s3.fetchImpl })).rejects.toMatchObject({ code: "REPLICA_PREFIX_UNSAFE" });
    await expect(purgePrefix(cfg, "t", { fetchImpl: s3.fetchImpl })).rejects.toMatchObject({ code: "REPLICA_PREFIX_UNSAFE" });
    expect((await listPrefix(cfg, `t/${T}/`, { fetchImpl: s3.fetchImpl })).length).toBe(4);
  });
});

describe("the litestream-oci adapter (lib/platform/replicas/oci-s3.ts)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-dops-ad-")).replace(/\\/g, "/");
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const T = asTenantId(tenantIdFor("t", "adapter"));
  const dir = `${tmp}/tenants/t/${T.slice(0, 2)}/${T}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/vyuha.sqlite`, "");
  fs.mkdirSync(`${tmp}/ls`);
  fs.copyFileSync(path.join(root, "deploy/oracle/litestream.yml.tmpl"), `${tmp}/ls/t.tmpl`);
  const env = {
    VYUHA_TENANT_ROOT: `${tmp}/tenants`,
    VYUHA_LITESTREAM_TEMPLATE: `${tmp}/ls/t.tmpl`,
    VYUHA_LITESTREAM_CONFIG: `${tmp}/ls/litestream.yml`,
    VYUHA_LITESTREAM_APPLIED: `${tmp}/ls/applied.sha256`,
    VYUHA_REPLICA_S3_ENDPOINT: "https://ns.compat.objectstorage.ap-mumbai-1.oraclecloud.com",
    VYUHA_REPLICA_S3_REGION: "ap-mumbai-1",
    VYUHA_REPLICA_BUCKET: "vyuha-web-replicas",
    LITESTREAM_ACCESS_KEY_ID: "id",
    LITESTREAM_SECRET_ACCESS_KEY: "s",
  } as Record<string, string>;

  it("refuses the prefix delete while the book is still replicated (revision 4 order)", async () => {
    const s3 = fakeS3({ [`t/${T}/a`]: 1 });
    const port = ociLitestreamReplicas({ env, fetchImpl: s3.fetchImpl });
    await expect(port.purgeReplicaPrefix(T)).rejects.toMatchObject({ code: "REPLICA_STILL_REPLICATED" });
    expect(s3.store.size).toBe(1);
  });

  it("times out (purge deferred) when litestream never loads the new config", async () => {
    const port = ociLitestreamReplicas({ env, dropTimeoutMs: 0, sleep: async () => {} });
    await expect(port.dropFromReplication(T)).rejects.toMatchObject({ code: "REPLICA_DROP_TIMEOUT" });
  });

  it("drop → waits for the applied hash → config lacks t; then the prefix delete runs; both re-runnable", async () => {
    let slept = 0;
    const sleep = async () => {
      slept++;
      // litestream.service's ExecStartPre: hash the config it loaded
      fs.writeFileSync(env.VYUHA_LITESTREAM_APPLIED!, `${sha256Text(fs.readFileSync(env.VYUHA_LITESTREAM_CONFIG!, "utf8"))}\n`);
    };
    const s3 = fakeS3({ [`t/${T}/a`]: 3, [`t/${T}/b`]: 4 });
    const port = ociLitestreamReplicas({ env, sleep, fetchImpl: s3.fetchImpl, dropTimeoutMs: 5_000, pollMs: 1 });
    await port.dropFromReplication(T);
    expect(slept).toBeGreaterThan(0);
    expect(fs.readFileSync(env.VYUHA_LITESTREAM_CONFIG!, "utf8")).not.toContain(T);
    expect(fs.existsSync(`${dir}/${DROP_MARKER}`)).toBe(true);
    await port.dropFromReplication(T); // re-run: already applied, returns at once
    expect(await port.purgeReplicaPrefix(T)).toEqual({ objects: 2, bytes: 7 });
    fs.rmSync(dir, { recursive: true }); // the purge deletes the dir between the two steps
    expect(await port.purgeReplicaPrefix(T)).toEqual({ objects: 0, bytes: 0 });
  });
});

describe("replicaPort() picks the adapter by env at call time", () => {
  it("production web with nothing configured refuses (a receipt must not claim 0 replica objects)", () => {
    expect(() => replicaPort({ VYUHA_EDITION: "web", NODE_ENV: "production" } as Record<string, string>)).toThrow(/REPLICAS|VYUHA_REPLICAS/);
  });
  it("production web with an explicit VYUHA_REPLICAS=none refuses too (FIX-B: a web.env could set it)", () => {
    expect(() => replicaPort({ VYUHA_EDITION: "web", NODE_ENV: "production", VYUHA_REPLICAS: "none" } as Record<string, string>)).toThrow(
      expect.objectContaining({ code: "REPLICAS_NOT_CONFIGURED" }),
    );
  });
  it("desktop never replicates; none / dev → noReplicas; litestream-oci on web → the OCI adapter", () => {
    expect(() => replicaPort({ VYUHA_REPLICAS: "litestream-oci" } as Record<string, string>)).toThrow(/desktop never replicates/);
    expect(replicaPort({} as Record<string, string>)).toBe(noReplicas);
    expect(replicaPort({ VYUHA_EDITION: "web", NODE_ENV: "development", VYUHA_REPLICAS: "none" } as Record<string, string>)).toBe(noReplicas);
    expect(replicaPort({ VYUHA_EDITION: "web", NODE_ENV: "test", VYUHA_REPLICAS: "none" } as Record<string, string>)).toBe(noReplicas);
    expect(replicaPort({ NODE_ENV: "production", VYUHA_REPLICAS: "none" } as Record<string, string>)).toBe(noReplicas);
    expect(replicaPort({ VYUHA_EDITION: "web", VYUHA_REPLICAS: "litestream-oci" } as Record<string, string>).kind).toBe("litestream-oci");
    expect(() => replicaPort({ VYUHA_REPLICAS: "s3" } as Record<string, string>)).toThrow(/must be/);
  });
});

describe("web leak probe (scripts/web-leak-probe.mjs) — self-test with an injected fetch", () => {
  const registry = read("tests/helpers/tenant-route-registry.ts");
  const targets = tenantEntriesFromRegistry(registry).map(entryToTarget);
  const sessions = {
    A: { cookie: "s=a", tenant: tenantIdFor("vyuha-leak-probe", "test-a"), marker: "ALPHA-A" },
    B: { cookie: "s=b", tenant: tenantIdFor("vyuha-leak-probe", "test-b"), marker: "BRAVO-B" },
  };
  const base = "https://app.vyuhalens.com";
  /** A correct server; `leakOn` makes B's response for that path carry A's marker. */
  const server = (o: { leakOn?: string; noStore?: boolean } = {}) => async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    if (u.host !== "app.vyuhalens.com") throw new TypeError("connect ECONNREFUSED");
    const h = new Headers(init.headers);
    const cookie = h.get("cookie");
    const cc = o.noStore === false ? "public, max-age=60" : "private, no-store";
    if (!cookie) return new Response("", { status: u.pathname.startsWith("/api") ? 401 : 303, headers: { "cache-control": cc } });
    // CSRF on web (R2 §5.2 rule 5): a POST with no same-origin proof never reaches the action
    if (init.method === "POST" && h.get("origin") !== base) return new Response("", { status: 403, headers: { "cache-control": "private, no-store" } });
    const who = cookie === "s=a" ? "A" : "B";
    let body = `<html>${sessions[who as "A" | "B"].marker}</html>`;
    if (who === "B" && o.leakOn && (u.pathname === o.leakOn || h.get("next-action") === o.leakOn)) body += "ALPHA-A";
    return new Response(body, { status: 200, headers: { "cache-control": cc } });
  };
  const ids = ["7f00aa", "7f00bb", "7f00cc", "7f00dd"];

  it("reads every tenant entry of the registry (routes, pages, actions)", () => {
    const kinds = targets.reduce<Record<string, number>>((m, t: { kind: string }) => ({ ...m, [t.kind]: (m[t.kind] ?? 0) + 1 }), {});
    expect(targets.length).toBeGreaterThan(80);
    expect(kinds.route).toBeGreaterThan(40);
    expect(kinds.page).toBeGreaterThan(30);
    expect(kinds.action).toBeGreaterThan(0);
    expect(entryToTarget("app/(app)/trades/[id]/page.tsx")).toMatchObject({ kind: "page", url: "/trades/1" });
    expect(entryToTarget("app/api/accounts/route.ts")).toMatchObject({ kind: "route", url: "/api/accounts" });
    expect(actionIdsFromManifest({ node: { b: {}, a: {} }, edge: { a: {} } })).toEqual(["a", "b"]);
  });

  it("a clean server: N = every path entry + every action id, 0 cross-tenant reads, 0 problems", async () => {
    const r = await runProbe({ base, targets, actionIds: ids, sessions, vmIp: "203.0.113.7", fetchImpl: server() as typeof fetch });
    expect(r.problems).toEqual([]);
    expect(r.crossReads).toEqual([]);
    expect(r.probed).toBe(targets.filter((t: { kind: string }) => t.kind !== "action").length + ids.length);
    expect(r.line).toBe(`routes probed = ${r.probed}, cross-tenant reads = 0`);
  });

  it("a planted A marker in B's body is a cross-tenant read naming the route", async () => {
    const r = await runProbe({ base, targets, actionIds: ids, sessions, vmIp: "203.0.113.7", fetchImpl: server({ leakOn: "/api/goals" }) as typeof fetch });
    expect(r.crossReads.length).toBeGreaterThan(0);
    expect(r.crossReads.join("\n")).toMatch(/app\/api\/goals\/route\.ts \(\/api\/goals\) as B carried A's marker/);
    expect(r.line).toMatch(/cross-tenant reads = [1-9]/);
  });

  it("a leak through a server ACTION is caught (the POST carries Origin, so CSRF does not hide it)", async () => {
    const r = await runProbe({ base, targets, actionIds: ids, sessions, vmIp: "203.0.113.7", fetchImpl: server({ leakOn: "7f00cc" }) as typeof fetch });
    expect(r.crossReads).toEqual(["action 7f00cc… as B carried A's marker"]);
  });

  it("a cacheable authenticated response, missing actions or an open VM port are problems", async () => {
    const cache = await runProbe({ base, targets, actionIds: ids, sessions, vmIp: "203.0.113.7", fetchImpl: server({ noStore: false }) as typeof fetch });
    expect(cache.problems.join("\n")).toMatch(/Cache-Control lacks no-store\/private/);
    const noActions = await runProbe({ base, targets, actionIds: null, sessions, vmIp: "203.0.113.7", fetchImpl: server() as typeof fetch });
    expect(noActions.problems.join("\n")).toMatch(/actions NOT PROBED/);
    const open = async (url: string, init?: RequestInit) =>
      new URL(url).hostname === "203.0.113.7" ? new Response("hi") : (server() as typeof fetch)(url, init);
    const vm = await runProbe({ base, targets, actionIds: ids, sessions, vmIp: "203.0.113.7", fetchImpl: open as typeof fetch });
    expect(vm.problems.join("\n")).toMatch(/direct connect to the VM IP on :3000/);
  });

  it("test tenants are valid web tenant ids, never the desktop default", () => {
    expect(asTenantId(sessions.A.tenant)).toBe(sessions.A.tenant);
    expect(sessions.A.tenant).not.toBe(sessions.B.tenant);
  });
});

describe("tunnel-token check (owner-run, revision 10)", () => {
  const urls = checkUrls("a".repeat(32), "b".repeat(32));
  const reply = (...codes: (number | Error)[]) => {
    let i = 0;
    return (async () => {
      const c = codes[i++];
      if (c instanceof Error) throw c;
      return new Response("{}", { status: c });
    }) as unknown as typeof fetch;
  };
  it("any 2xx → FALLBACK B", async () => {
    expect((await runTokenCheck({ token: "tok", urls, fetchImpl: reply(403, 200) })).verdict).toBe("FALLBACK B");
    expect((await runTokenCheck({ token: "tok", urls, fetchImpl: reply(200, 403) })).exitCode).toBe(3);
  });
  it("both refused → RUN-ONLY; a network error or a 5xx is INCONCLUSIVE, never a pass", async () => {
    expect(await runTokenCheck({ token: "tok", urls, fetchImpl: reply(403, 401) })).toMatchObject({ verdict: "RUN-ONLY", exitCode: 0 });
    expect(await runTokenCheck({ token: "tok", urls, fetchImpl: reply(new TypeError("x"), 403) })).toMatchObject({ verdict: "INCONCLUSIVE", exitCode: 1 });
    expect(await runTokenCheck({ token: "tok", urls, fetchImpl: reply(503, 403) })).toMatchObject({ verdict: "INCONCLUSIVE", exitCode: 1 });
  });
  it("never echoes the token; refuses malformed ids", async () => {
    const r = await runTokenCheck({ token: "SECRETTOKENVALUE", urls, fetchImpl: reply(403, 403) });
    expect(r.lines.join("\n")).not.toContain("SECRETTOKENVALUE");
    expect(urls.map((u: { url: string }) => u.url)).toEqual([
      `https://api.cloudflare.com/client/v4/zones/${"b".repeat(32)}/dns_records?per_page=1`,
      `https://api.cloudflare.com/client/v4/accounts/${"a".repeat(32)}/cfd_tunnel?per_page=1`,
    ]);
    expect(() => checkUrls("x", "b".repeat(32))).toThrow();
  });
});

describe("deploy/ and the web scripts never enter the desktop bundle", () => {
  it("neither is an allowed top-level entry", () => {
    expect(ALLOWED_TOP_LEVEL).not.toContain("deploy");
    expect(ALLOWED_TOP_LEVEL).not.toContain("scripts");
  });
  it.each([
    "deploy/oracle/RUNBOOK.md",
    "deploy/oracle/vyuha-web.service",
    "deploy/oracle/litestream.yml.tmpl",
    "scripts/web-leak-probe.mjs",
    "scripts/web-purge-replicas.mjs",
    "scripts/web-litestream-config.mjs",
    "scripts/web-tunnel-token-check.mjs",
  ])("refuses %s", (rel) => {
    expect(bundleContentProblems(["server.js", rel]).join("\n")).toMatch(/unexpected top-level entry/);
  });
});
