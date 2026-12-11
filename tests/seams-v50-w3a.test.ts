import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openNTenants, type NTenants, type TenantId } from "./helpers/n-tenants";
import { tradeRow } from "./helpers/temp-db";
import {
  FakeKms,
  FakeStore,
  fakeS3,
  posixView,
  KMS_ENDPOINT,
  KMS_KEY_ID,
  OCI_FINGERPRINT,
  OCI_TENANCY,
  OCI_USER,
  ORACLE_TEST_KEY,
} from "./helpers/seams-v50-w3a-fakes";

/**
 * v5.0 W3a — SEAM PASS: the values handed BETWEEN the four W3a lanes (D-CONTROL, D-KMS, D-SCHED, D-OPS; contract stubs
 * 05fdebc, lanes f57b4d0), both real halves run together. R2-REVIEW "Guard cases to add" (KMS down → one KMS call per
 * 60 s per tenant; purge vs Litestream order) and R2 design §8 row "W3a seam" (invite → provision → prime → tick →
 * entitlement refresh → refund → Pro off ≤ 1 refresh; purge during a tick; prime failure + tick).
 *
 * KEK: the PRODUCTION oci-vault adapter (VYUHA_KEK_SOURCE=oci-vault, api-key signer over Oracle's test key) talking to
 * a FAKE OCI Vault behind the stubbed global fetch — never the env stand-in. Store and KMS are reached through the
 * global fetch exactly as the code does (the contract's refreshDueEntitlements / primeTenant take no deps).
 * REPLICAS: the REAL `ociLitestreamReplicas` adapter + the real Litestream renderer. ONE disclosed wrap: `replicaPort()`
 * is redirected to that adapter built with injected deps — a fake S3 fetch, systemd's ExecStartPre (the `sleep` that
 * writes the applied sha256), and a POSIX path view (the renderer's SAFE_PATH accepts `/…` only; the dev box is
 * Windows). D-CONTROL's purge calls it unchanged. Clock: `Date` only is faked (the tick's now, the store reader's
 * `new Date()` and the prime-failure TTL's `Date.now` read ONE clock); real timers keep the KMS deadline honest.
 * Every tenant is created through the real invite → joinTenant → provision path; describes run in epochs > 30 d
 * apart so each tick serves only its own describe's tenants.
 *
 * SEAM TABLE (crossing value | producer file:line | consumer file:line | unit | case)
 * (lines as of f57b4d0; file-sqlite.ts is being edited by the F4 lane — cited by function there)
 * | purge order step            | control/deletion.ts:123-170 purgeTenant (:127 drop, :129 forget, :155 rm, :156 prefix) | replicas/oci-s3.ts:59 drop, :86 prefix · forget.ts:23 | call order | S1 deferred / order |
 * | forget KEK + DEK caches     | primers.ts:51-55 forgetTenantKek               | kek/oci-vault.ts:149 forgetPrimed, vault.ts DEK slot | TenantId | S1 order, S1 re-join |
 * | DROP_MARKER in dirs(t).dir  | oci-s3.ts:65 (root/t/<id[0..2]>/<id>)          | file-sqlite.ts dirs()/dbFile layout; web-litestream-config.mjs:52 | path | S1 deferred |
 * | receipt counts (rerun)      | deletion.ts:153 (first count), :157 (adds a successful run only) | web-purge-replicas.mjs:157 purgePrefix, :184 deletedSoFar | objects / bytes | S1 crash (+ it.fails) |
 * | re-join → fresh DEK, memos  | control/tenants.ts:101-143 joinTenant          | primers / tenant-memo / telegram route mint  | TenantId         | S1 re-join |
 * | control contract fns        | control/index.ts                               | scheduler/server-tick.ts:45-60 realTickDeps, :85 refresh | Date → counts | S2 tick 1 |
 * | store doc → entitlement     | entitlement/store.ts:120-128 refresh, :26 cadence | store.ts:34 current() ← queries/license.ts:96 getEntitlement | ISO instants | S2 refund / outage |
 * | prime result (failure TTL)  | kek/oci-vault.ts:231 primeTenantKek, :39 TTL; primers.ts:29 | storage/tenant-context.ts:119 runWithTenant ← server-tick.ts:118 | ms (Date.now) | S3 KMS down |
 * | tenant scope per job        | server-tick.ts:118                             | tenant-context currentTenant / lib/db proxy   | TenantId         | S3 KMS down |
 * | invite → book → mint        | control/invites.ts + tenants.ts:142 provision  | app/api/telegram/route.ts:180 → vault.ts    | TenantId / venc  | S4 |
 * | edition gate                | platform/edition.ts                            | instrumentation.ts:15, primers.ts:29, replicas/port.ts:50, control/db.ts:31, queries/license.ts:96 | — | S5 desktop |
 *
 * RED PROOFS (2026-12-11, one-line hand reverts in the file under test, each restored before the next):
 *   S1 D-KMS     primers.ts forgetTenantKek without forgetPrimed  → order: `"primed": null` got "seam-v1"; re-join:
 *                `"oldReads": "unreadable"` got "TOKEN-OLD", encrypts 2 → 1
 *   S1 D-CONTROL deletion.ts purgeTenant without dropFromReplication → deferred + order + re-join + crash red (no
 *                drop-marker event; the prefix survives)
 *   S1 D-OPS     web-litestream-config.mjs without the DROP_MARKER skip → deferred: `"configNamesP": false` got true
 *   S2 D-SCHED   server-tick.ts without the entitlement-refresh step → tick 1 `"after": "licensed"` got "unlicensed";
 *                refund `reason` got undefined; outage red
 *   S2 D-CONTROL store.ts REFRESH_EVERY_MS 15 → 60 min → refund `[15, 2, "expired-key", false]` got [15, 1, "licensed", true]
 *   S3 D-KMS     oci-vault.ts PRIME_FAILURE_TTL_MS 60_000 → 0 → `"d1": 1` got 2 at +30 s; decryptsUp 3 → 4
 *   S3 D-SCHED   server-tick.ts runDueJobs outside runWithTenant → `"scoped": [true, true]` got []; S3 red
 *   S4 route     telegram/route.ts without the mint prime → `expected 500 to be 200`
 *   S4 D-CONTROL tenants.ts joinTenant without provision → every web hook throws "No book is provisioned for this tenant."
 *   S5 D-KMS     primers.ts kekPrimer without the edition gate → desktop prime mints an OCI key over vault.key →
 *                "Cannot store the secret: Not a Vyuha vault key file." (instrumentation.ts's gate alone reverted
 *                stays GREEN: schedulerPort() is a second gate — client-runners' start() is a no-op on desktop)
 * Timings (local): every case ≤ 268 ms; the root hook 4.4 s (comment there); nested hooks are invite → provision →
 * seed joins at ~0.25 s each.
 */

const hdr = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => {
    if (hdr.value === null) throw new Error("`headers` was called outside a request scope.");
    return new Headers({ "x-vyuha-tenant": hdr.value });
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/telegram/send", () => ({
  sendTelegram: async () => ({ ok: true }),
  discoverChatId: async () => ({ ok: false, reason: "not in this test" }),
}));
// Web never reads the machine id (counted + thrown); the desktop control gets a fixed id for its machine-wrapped vault.
const machine = vi.hoisted(() => ({ webCalls: 0 }));
vi.mock("@/lib/machine-id.server", () => ({
  getMachineId: () => {
    if (process.env.VYUHA_EDITION === "web") {
      machine.webCalls++;
      throw new Error("getMachineId called on the web edition");
    }
    return "seam-w3a-desktop-machine-id";
  },
  resetMachineIdCache: () => {},
}));
// The ONE wrap (header): replicaPort() → the real OCI adapter with injected deps, set by the web block; null = actual.
const rep = vi.hoisted(() => ({ port: null as null | import("@/lib/platform/replicas/port").ReplicaPort }));
vi.mock("@/lib/platform/replicas/port", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform/replicas/port")>();
  return { ...actual, replicaPort: (env?: Readonly<Record<string, string | undefined>>) => rep.port ?? actual.replicaPort(env) };
});

// The nested describe hooks each run 2–4 invite → provision → seed joins (~0.25 s each locally, ≈ 4.3 s across all five
// hooks by whole-file arithmetic 2026-12-11); 30 s covers the > 15× slower Windows CI runner (AGENTS "Testing").
vi.setConfig({ hookTimeout: 30_000 });

const ISS = "https://vyuhalens.com";
const DAY = 86_400_000;
const MIN = 60_000;
// Epochs, > 30 days apart (listActiveTenants' window), in run order.
const E4 = new Date("2027-01-04T05:00:00.000Z");
const E1 = new Date("2027-02-15T05:00:00.000Z");
const E2 = new Date("2027-04-05T05:00:00.000Z");
const E3 = new Date("2027-06-07T05:00:00.000Z");
const at = (d: Date, ms = 0) => new Date(d.getTime() + ms);

const kms = new FakeKms();
const store = new FakeStore();
const egress = { kms: 0, store: 0, other: [] as string[] };
const router = vi.fn(async (url: string, init: { headers: Record<string, string>; body?: string } = { headers: {} }) => {
  const u = new URL(url);
  if (u.origin === KMS_ENDPOINT) {
    egress.kms++;
    return kms.handle(u.pathname.split("/").pop()!, JSON.parse(init.body ?? "{}"), init.headers);
  }
  if (u.origin === ISS) {
    egress.store++;
    return store.handle(u, init.headers);
  }
  egress.other.push(u.origin);
  throw new Error(`unexpected egress in the seam test: ${u.origin}`);
});

const ENV_KEYS = [
  "VYUHA_KEK_SOURCE", "VYUHA_OCI_KMS_CRYPTO_ENDPOINT", "VYUHA_OCI_KMS_KEY_ID", "VYUHA_OCI_AUTH", "VYUHA_OCI_TENANCY",
  "VYUHA_OCI_USER", "VYUHA_OCI_FINGERPRINT", "VYUHA_OCI_API_KEY_FILE", "VYUHA_CONTROL_DB", "VYUHA_CONTROL_MIGRATIONS_DIR",
  "VYUHA_STORE_SERVICE_TOKEN", "VYUHA_REPLICAS", "NEXT_RUNTIME", "VYUHA_EDITION", "VYUHA_VAULT_PROVIDER",
] as const;
const savedEnv = new Map<string, string | undefined>(ENV_KEYS.map((k) => [k, process.env[k]]));
function restoreEnv(): void {
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
function enableOciEnv(keyFile: string): void {
  process.env.VYUHA_KEK_SOURCE = "oci-vault";
  process.env.VYUHA_OCI_KMS_CRYPTO_ENDPOINT = KMS_ENDPOINT;
  process.env.VYUHA_OCI_KMS_KEY_ID = KMS_KEY_ID;
  process.env.VYUHA_OCI_AUTH = "api-key";
  process.env.VYUHA_OCI_TENANCY = OCI_TENANCY;
  process.env.VYUHA_OCI_USER = OCI_USER;
  process.env.VYUHA_OCI_FINGERPRINT = OCI_FINGERPRINT;
  process.env.VYUHA_OCI_API_KEY_FILE = keyFile;
}

// ───────────────────────────────────────────── the web process ─────────────────────────────────────────────

let nt: NTenants;
let ctx: NTenants["ctx"];
let cdb: typeof import("@/lib/platform/control/db");
let tenants: typeof import("@/lib/platform/control/tenants");
let deletion: typeof import("@/lib/platform/control/deletion");
let inviteScript: typeof import("../scripts/web-invite.mjs");
let oci: typeof import("@/lib/platform/kek/oci-vault");
let vault: typeof import("@/lib/vault");
let memo: typeof import("@/lib/platform/storage/tenant-memo");
let tickMod: typeof import("@/lib/platform/scheduler/server-tick");
let license: typeof import("@/lib/queries/license");
let evaluate: typeof import("@/lib/platform/entitlement/evaluate");
let dbmod: typeof import("@/lib/db");
let telegram: typeof import("@/app/api/telegram/route");
let seed: typeof import("@/lib/db/seed-core");
let disclosure: typeof import("@/lib/domain/telegram-disclosure");
let s3: ReturnType<typeof fakeS3>;
let lsEnv: Record<string, string>;
const onWrite: { fn: (file: string) => void } = { fn: () => {} };
const onList: { fn: (prefix: string) => void } = { fn: () => {} };

type JobRun = { tenant: TenantId; scoped: string; notes: (string | null)[]; secret: string };
let jobRuns: JobRun[] = [];
const tickLogs: string[] = [];

async function tick(): Promise<import("@/lib/platform/scheduler/server-tick").TickReport> {
  const real = await tickMod.realTickDeps();
  const deps: import("@/lib/platform/scheduler/server-tick").TickDeps = {
    ...real, // the REAL control contract (@/lib/platform/control) and the REAL runWithTenant
    now: () => new Date(),
    prefetch: async () => ({ foMarksUrl: "", banUrls: [], byUrl: new Map(), requested: 0 }),
    // The fan-out's job body, recording WHAT it can see from inside the scope the tick opened for `tenant`.
    runDueJobs: async (tenant) => {
      const { db, schema } = dbmod;
      const notes = db.select({ n: schema.trades.notes }).from(schema.trades).all().map((r) => r.n);
      const s = vault.readSecret(db.select().from(schema.settings).get()?.telegramTokenEnc);
      jobRuns.push({ tenant, scoped: ctx.currentTenant(), notes, secret: s.ok ? s.value : "unreadable" });
      return null;
    },
    log: (m) => tickLogs.push(m),
  };
  const r = await tickMod.createServerTick({ deps: () => deps }).tick();
  if (!r) throw new Error("tick did not run");
  return r;
}

/** Invite → joinTenant → provision → seed: the real identity-less onboarding. */
async function join(sub: string, when: Date, betaProUntil: string | null = null): Promise<TenantId> {
  const [code] = inviteScript.mintInvites(cdb.controlDb(), { count: 1, betaProUntil, now: when }).codes as string[];
  const r = tenants.joinTenant({ iss: ISS, sub, inviteCode: code, now: when });
  if (r.outcome !== "joined" && r.outcome !== "rejoined") throw new Error(`join ${sub}: ${r.outcome}`);
  await ctx.runWithTenant(r.tenant, () => seed.seedDatabase());
  return r.tenant;
}
const run = <T>(t: TenantId, fn: () => T | Promise<T>) => ctx.runWithTenant(t, fn);
async function saveToken(t: TenantId, token: string): Promise<number> {
  const { db, schema } = dbmod;
  await run(t, () => db.update(schema.settings).set({ telegramAckVersion: disclosure.TELEGRAM_DISCLOSURE.version }).run());
  const res = await run(t, () =>
    telegram.POST(new Request("http://localhost/api/telegram", { method: "POST", body: JSON.stringify({ action: "save", token, chatId: "42" }) })),
  );
  return res.status;
}
const storedToken = (t: TenantId) => run(t, () => dbmod.db.select().from(dbmod.schema.settings).get()?.telegramTokenEnc ?? null);
const readAs = async (t: TenantId, ct: string | null) => {
  const r = await run(t, () => vault.readSecret(ct));
  return r.ok ? r.value : "unreadable";
};
const entitlementOf = (t: TenantId) => run(t, () => license.getEntitlement());
const dirOf = (t: TenantId) => ctx.storagePort().dirs(t).dir;

describe("W3a seams — web edition, one process, one control plane", () => {
  // Measured locally 2026-12-11: 4.4 s (openNTenants' template migrate + the module graph + the route import), over
  // the 3 s hook budget like tests/control-plane.test.ts's 2.4 s; the raised timeout is for the > 15× slower Windows CI.
  beforeAll(async () => {
    nt = await openNTenants("seam-w3a", 1);
    ctx = nt.ctx;
    const keyFile = path.join(nt.root, "oci_api_key.pem");
    fs.writeFileSync(keyFile, ORACLE_TEST_KEY);
    enableOciEnv(keyFile);
    const controlFile = path.join(nt.root, "control", "control.sqlite");
    fs.mkdirSync(path.dirname(controlFile), { recursive: true });
    process.env.VYUHA_CONTROL_DB = controlFile;
    process.env.VYUHA_CONTROL_MIGRATIONS_DIR = path.resolve("drizzle-control");
    process.env.VYUHA_STORE_SERVICE_TOKEN = "seam-store-token";
    cdb = await import("@/lib/platform/control/db");
    tenants = await import("@/lib/platform/control/tenants");
    deletion = await import("@/lib/platform/control/deletion");
    inviteScript = await import("../scripts/web-invite.mjs");
    oci = await import("@/lib/platform/kek/oci-vault");
    vault = await import("@/lib/vault");
    memo = await import("@/lib/platform/storage/tenant-memo");
    tickMod = await import("@/lib/platform/scheduler/server-tick");
    license = await import("@/lib/queries/license");
    evaluate = await import("@/lib/platform/entitlement/evaluate");
    dbmod = await import("@/lib/db");
    telegram = await import("@/app/api/telegram/route");
    seed = await import("@/lib/db/seed-core");
    disclosure = await import("@/lib/domain/telegram-disclosure");
    await import("@/lib/platform/control");
    await import("@/lib/platform/scheduler/jobs");
    await import("@/lib/platform/storage/tenant-context");

    // The real Litestream adapter, with systemd + S3 faked at their edges (header: the one wrap).
    const ls = path.join(nt.root, "ls");
    fs.mkdirSync(ls);
    fs.copyFileSync(path.resolve("deploy/oracle/litestream.yml.tmpl"), path.join(ls, "t.tmpl"));
    const view = posixView(nt.root, (f) => onWrite.fn(f));
    const { ociLitestreamReplicas } = await import("@/lib/platform/replicas/oci-s3");
    const { sha256Text } = await import("../scripts/web-litestream-config.mjs");
    s3 = fakeS3((p) => onList.fn(p));
    lsEnv = {
      VYUHA_EDITION: "web",
      VYUHA_TENANT_ROOT: view.toPosix(process.env.VYUHA_TENANT_ROOT!),
      VYUHA_CONTROL_DB: view.toPosix(controlFile),
      VYUHA_LITESTREAM_TEMPLATE: view.toPosix(path.join(ls, "t.tmpl")),
      VYUHA_LITESTREAM_CONFIG: view.toPosix(path.join(ls, "litestream.yml")),
      VYUHA_LITESTREAM_APPLIED: view.toPosix(path.join(ls, "applied.sha256")),
      VYUHA_REPLICA_S3_ENDPOINT: "https://ns.compat.objectstorage.ap-mumbai-1.oraclecloud.com",
      VYUHA_REPLICA_S3_REGION: "ap-mumbai-1",
      VYUHA_REPLICA_BUCKET: "vyuha-web-replicas",
      LITESTREAM_ACCESS_KEY_ID: "id",
      LITESTREAM_SECRET_ACCESS_KEY: "s",
    };
    const systemdApplies = async () => {
      // litestream.service's ExecStartPre: record the sha256 of the config it (re)loaded.
      view.fs.writeFileSync(lsEnv.VYUHA_LITESTREAM_APPLIED, `${sha256Text(view.fs.readFileSync(lsEnv.VYUHA_LITESTREAM_CONFIG, "utf8") as string)}\n`);
    };
    rep.port = ociLitestreamReplicas({ env: lsEnv, fs: view.fs as typeof fs, fetchImpl: s3.fetchImpl, sleep: systemdApplies, pollMs: 1, dropTimeoutMs: 2_000 });

    vi.stubGlobal("fetch", router);
    vi.useFakeTimers({ toFake: ["Date"] });
  }, 90_000);

  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    rep.port = null;
    try {
      cdb?.closeControlDb();
    } catch {
      /* closed */
    }
    nt?.cleanup();
    restoreEnv();
  });

  // ─────────────── S4: invite → provision → prime → first secret write (Telegram mint) → read back ───────────────
  describe("S4 — invite → provision → prime → the Telegram route mints → read back under the same tenant only", () => {
    let a: TenantId;
    let b: TenantId;
    beforeAll(async () => {
      vi.setSystemTime(E4);
      a = await join("s4-alpha", E4);
      b = await join("s4-beta", E4);
    });

    it("A's first save mints ONE wrapped DEK bound to A; A reads it back; B (no key, then its own key) never does", async () => {
      const before = { a: kms.callsFor(a), b: kms.callsFor(b) };
      const statusA = await saveToken(a, "TOKEN-A");
      const ctA = await storedToken(a);
      const keyA = JSON.parse(fs.readFileSync(ctx.storagePort().dirs(a).vaultKey, "utf8")) as { tenant: string; provider: string };
      const bNoKey = { secret: await readAs(b, ctA), kmsCalls: kms.callsFor(b) - before.b, keyFile: fs.existsSync(ctx.storagePort().dirs(b).vaultKey) };
      const statusB = await saveToken(b, "TOKEN-B");
      expect({
        statusA,
        aEncrypts: kms.callsFor(a, "encrypt") - 0,
        keyA: { tenant: keyA.tenant, provider: keyA.provider },
        ctShape: ctA?.startsWith("venc:1:") ?? false,
        aReads: await readAs(a, ctA),
        bNoKey,
        statusB,
        bReadsOwn: await readAs(b, await storedToken(b)),
        bReadsA: await readAs(b, ctA),
        aReadsB: await readAs(a, await storedToken(b)),
        webMachineId: machine.webCalls,
      }).toEqual({
        statusA: 200,
        aEncrypts: 1,
        keyA: { tenant: a, provider: "oci-vault" },
        ctShape: true,
        aReads: "TOKEN-A",
        bNoKey: { secret: "unreadable", kmsCalls: 0, keyFile: false },
        statusB: 200,
        bReadsOwn: "TOKEN-B",
        bReadsA: "unreadable",
        aReadsB: "unreadable",
        webMachineId: 0,
      });
      expect(before.a).toBe(0);
    });
  });

  // ─────────────── S1: purge (D-CONTROL) ↔ forgetTenantKek (D-KMS) ↔ replicaPort (D-OPS) ───────────────
  describe("S1 — D101 purge vs Litestream order, lease deferral, crash rerun, re-join", () => {
    let p: TenantId;
    let keep: TenantId;
    let crash: TenantId;
    let oldCt: string | null;
    let crashReceipt: import("@/lib/platform/control/deletion").PurgeReceipt | null = null;
    type Snap = { at: string; dir: boolean; primed: string | null; memo: boolean; receipt: { files: number; replicaObjects: number; purgedAt: string | null } | null };
    let events: Snap[] = [];
    const MEMO = "seam-w3a.memo";
    const snap = (label: string, t: TenantId) => {
      const r = deletion.purgeReceipt(t);
      events.push({
        at: label,
        dir: fs.existsSync(dirOf(t)),
        primed: oci.primedKeyVersion(t),
        memo: memo.tenantTable(MEMO).has(t),
        receipt: r ? { files: r.files, replicaObjects: r.replicaObjects, purgedAt: r.purgedAt } : null,
      });
    };

    beforeAll(async () => {
      const joinedAt = at(E1, -35 * DAY);
      vi.setSystemTime(joinedAt);
      p = await join("s1-purge-me", joinedAt);
      keep = await join("s1-keep", joinedAt);
      expect(await saveToken(p, "TOKEN-OLD")).toBe(200);
      expect(await saveToken(keep, "TOKEN-KEEP")).toBe(200);
      oldCt = await storedToken(p);
      await run(p, () => memo.tenantState(MEMO, () => ({ v: "OLD" })));
      expect(deletion.requestDeletion(p, { now: at(E1, -31 * DAY) })).not.toBeNull();
      crash = await join("s1-crash", joinedAt);
      expect(deletion.requestDeletion(crash, { now: at(E1, -27 * DAY) })).not.toBeNull(); // due at E1 + 3 d
      tenants.joinTenant({ iss: ISS, sub: "s1-keep", now: at(E1, -1 * DAY) }); // keep is active in this epoch
      for (const [k, n] of [["a", 10], ["b", 20], ["c", 30]] as const) s3.store.set(`t/${p}/generations/g/${k}.lz4`, n);
      s3.store.set(`t/${keep}/generations/g/a.lz4`, 5);
      s3.store.set("control/generations/g/a.lz4", 1);
      onWrite.fn = (f) => {
        if (f.includes(p) && f.endsWith(".replica-dropped")) snap("drop-marker", p);
      };
      onList.fn = (prefix) => {
        if (prefix === `t/${p}/`) snap("prefix-list", p);
      };
    });

    it("a lease held across a tick DEFERS the purge AFTER the drop: marker + config without t, book, DEK and memo intact", async () => {
      vi.setSystemTime(E1);
      let release!: () => void;
      let entered!: () => void;
      const inside = new Promise<void>((r) => (entered = r));
      const held = run(p, () => {
        entered();
        return new Promise<void>((r) => (release = r));
      });
      await inside;
      events = [];
      await tick();
      const config = fs.readFileSync(path.join(nt.root, "ls", "litestream.yml"), "utf8");
      const observed = {
        status: tenants.tenantStatus(p),
        events: events.map((e) => ({ ...e })),
        markerOnDisk: fs.existsSync(path.join(dirOf(p), ".replica-dropped")),
        configNamesP: config.includes(p),
        configNamesKeep: config.includes(keep),
        objects: [...s3.store.keys()].filter((k) => k.startsWith(`t/${p}/`)).length,
      };
      release();
      await held;
      expect(observed).toEqual({
        status: "deletion-pending",
        events: [{ at: "drop-marker", dir: true, primed: "seam-v1", memo: true, receipt: null }],
        markerOnDisk: true,
        configNamesP: false,
        configNamesKeep: true,
        objects: 3,
      });
    });

    it("the next tick purges in revision 4's order: drop (book + DEK live) → forget + receipt + dir delete → prefix delete → purged", async () => {
      vi.setSystemTime(at(E1, 5 * MIN));
      events = [];
      await tick();
      const receipt = deletion.purgeReceipt(p);
      expect({
        status: tenants.tenantStatus(p),
        events,
        receipt: receipt && { files: receipt.files, replicaObjects: receipt.replicaObjects, replicaBytes: receipt.replicaBytes, purged: receipt.purgedAt !== null },
        bucket: [...s3.store.keys()].sort(),
        keepPrimed: oci.primedKeyVersion(keep),
        keepReads: await readAs(keep, await storedToken(keep)),
      }).toEqual({
        status: "purged",
        events: [
          { at: "drop-marker", dir: true, primed: "seam-v1", memo: true, receipt: null },
          // ONE list: forget ran (DEK + memo gone), the receipt was counted BEFORE the dir went, the dir is gone.
          { at: "prefix-list", dir: false, primed: null, memo: false, receipt: { files: 3, replicaObjects: 0, purgedAt: null } },
        ],
        // 3 = vyuha.sqlite + the vault key + the purge's own DROP_MARKER (the WAL / SHM went with the forget's close).
        receipt: { files: 3, replicaObjects: 3, replicaBytes: 60, purged: true },
        bucket: ["control/generations/g/a.lz4", `t/${keep}/generations/g/a.lz4`],
        keepPrimed: "seam-v1",
        keepReads: "TOKEN-KEEP",
      });
    });

    let without: import("@/lib/platform/control/tenants").JoinResult;
    let again: TenantId;
    it("(re-join, part 1) the purged sub signs in: no invite → refused; a new invite → re-provisioned under the same id", async () => {
      vi.setSystemTime(at(E1, 2 * DAY));
      without = tenants.joinTenant({ iss: ISS, sub: "s1-purge-me", now: at(E1, 2 * DAY) });
      again = await join("s1-purge-me", at(E1, 2 * DAY));
      expect({ without: without.outcome, sameId: again === p, status: tenants.tenantStatus(again) }).toEqual({ without: "invite-required", sameId: true, status: "active" });
    });

    it("(re-join, part 2) fresh memo, the old secret unreadable before AND after a fresh mint", async () => {
      const beforeMint = await readAs(again, oldCt);
      const status = await saveToken(again, "TOKEN-NEW");
      expect({
        memo: await run(again, () => memo.tenantState(MEMO, () => ({ v: "FRESH" })).v),
        beforeMint,
        status,
        encrypts: kms.callsFor(p, "encrypt"),
        newReads: await readAs(again, await storedToken(again)),
        oldReads: await readAs(again, oldCt),
      }).toEqual({
        memo: "FRESH",
        beforeMint: "unreadable",
        status: 200,
        encrypts: 2, // one DEK per life of the book
        newReads: "TOKEN-NEW",
        oldReads: "unreadable",
      });
    });

    it("a crash mid prefix-delete: the purge retries next tick, keeps the FIRST receipt count, and empties the prefix", async () => {
      for (const [k, n] of [["a", 1], ["b", 2], ["c", 4]] as const) s3.store.set(`t/${crash}/g/${k}`, n);
      onWrite.fn = () => {};
      onList.fn = () => {};
      s3.o.failDeleteAt = s3.o.deletes + 2; // the 2nd DELETE of the next run answers 500
      vi.setSystemTime(at(E1, 3 * DAY));
      await tick();
      const mid = { status: tenants.tenantStatus(crash), dir: fs.existsSync(dirOf(crash)), receipt: deletion.purgeReceipt(crash) };
      vi.setSystemTime(at(E1, 3 * DAY + 5 * MIN));
      await tick();
      crashReceipt = deletion.purgeReceipt(crash);
      expect({
        mid: { status: mid.status, dir: mid.dir, files: mid.receipt?.files, purgedAt: mid.receipt?.purgedAt },
        status: tenants.tenantStatus(crash),
        files: crashReceipt?.files,
        left: [...s3.store.keys()].filter((k) => k.startsWith(`t/${crash}/`)),
      }).toEqual({
        mid: { status: "deletion-pending", dir: false, files: 2, purgedAt: null }, // vyuha.sqlite + DROP_MARKER (no key minted)
        status: "purged",
        files: 2, // the FIRST run's count, kept by the rerun (the dir was already gone)
        left: [],
      });
    });

    // SEAM DEFECT (reported): purgePrefix (scripts/web-purge-replicas.mjs:184) reports what a crashed run deleted on the
    // ERROR (`deletedSoFar`), and purgeTenant (lib/platform/control/deletion.ts:156-157) adds only a SUCCESSFUL run's
    // count — observed: the D101 receipt states 2 objects / 6 bytes where 3 / 7 were deleted. Flip to `it` when fixed.
    it.fails("…and the receipt states EVERY replica object the purge deleted across both runs (3 objects, 7 bytes)", () => {
      expect({ objects: crashReceipt?.replicaObjects, bytes: crashReceipt?.replicaBytes }).toEqual({ objects: 3, bytes: 7 });
    });
  });

  // ─────────────── S2: the tick (D-SCHED) over the REAL control contract (D-CONTROL) ───────────────
  describe("S2 — tick ↔ control plane: purge due, skip inactive, refresh → refund → Pro off within one refresh, outage > 7 d", () => {
    let active: TenantId;
    let pending: TenantId;
    let inactive: TenantId;
    let outage: TenantId;
    beforeAll(async () => {
      vi.setSystemTime(at(E2, -40 * DAY));
      active = await join("s2-active", E2);
      outage = await join("s2-outage", E2);
      pending = await join("s2-pending", at(E2, -40 * DAY));
      inactive = await join("s2-inactive", at(E2, -31 * DAY));
      expect(deletion.requestDeletion(pending, { now: at(E2, -31 * DAY) })).not.toBeNull();
      // A lapsed trial and no beta grant: Pro can come ONLY from the store document.
      for (const t of [active, outage, inactive]) tenants.startWebTrialIfUnset(t, at(E2, -60 * DAY));
      await run(outage, () => dbmod.db.insert(dbmod.schema.trades).values(tradeRow({ accountId: 1, notes: "S2-OUTAGE-BOOK" }) as typeof dbmod.schema.trades.$inferInsert).run());
      for (const s of ["s2-active", "s2-outage", "s2-inactive", "s2-pending"]) store.docs.set(s, "active");
    });

    it("tick 1: the due deletion is purged, the inactive book is not served, the active book is licensed by the store", async () => {
      vi.setSystemTime(E2);
      const before = await entitlementOf(active);
      jobRuns = [];
      const r = await tick();
      expect({
        before: before.state,
        served: r.tenants.map((x) => [x.tenant, x.ok]),
        scoped: jobRuns.map((j) => j.scoped === j.tenant),
        pending: tenants.tenantStatus(pending),
        pendingDir: fs.existsSync(dirOf(pending)),
        storeCalls: { active: store.callsFor("s2-active"), pending: store.callsFor("s2-pending"), inactive: store.callsFor("s2-inactive") },
        after: (await entitlementOf(active)).state,
      }).toEqual({
        before: "unlicensed",
        served: [active, outage].sort().map((t) => [t, true]),
        scoped: [true, true],
        pending: "purged",
        pendingDir: false,
        // The inactive tenant is NOT served by the fan-out but IS refreshed (store.ts:119-127 "non-purged", R2-REVIEW
        // rev. 2) — design R2 §2.3 :189 says "every ACTIVE tenant": a docs-vs-code mismatch, reported.
        storeCalls: { active: 1, pending: 0, inactive: 1 },
        after: "licensed",
      });
    });

    it("a refund: ticks at +5 and +10 min do not ask the store; the +15 min tick turns Pro off (≤ 15 min + one tick)", async () => {
      store.docs.set("s2-active", "revoked");
      const seen: [number, number, string, boolean][] = [];
      for (const m of [5, 10, 15]) {
        vi.setSystemTime(at(E2, m * MIN));
        await tick();
        const e = await entitlementOf(active);
        seen.push([m, store.callsFor("s2-active"), e.state, e.pro]);
      }
      const off = await entitlementOf(active);
      expect({ seen, reason: off.reason }).toEqual({
        seen: [
          [5, 1, "licensed", true],
          [10, 1, "licensed", true],
          [15, 2, "expired-key", false],
        ],
        reason: evaluate.REFUND_REASON,
      });
    });

    it("a store outage: licensed through day 6, unlicensed (stale reason) after day 7 — the journal still reads", async () => {
      store.down = true;
      vi.setSystemTime(at(E2, 6 * DAY));
      await tick();
      const day6 = await entitlementOf(outage);
      vi.setSystemTime(at(E2, 7 * DAY + 16 * MIN));
      jobRuns = [];
      await tick();
      const day7 = await entitlementOf(outage);
      store.down = false;
      const journal = await run(outage, () => dbmod.db.select({ n: dbmod.schema.trades.notes }).from(dbmod.schema.trades).all().map((r) => r.n));
      expect({
        day6: [day6.state, day6.pro],
        day7: [day7.state, day7.pro, day7.reason],
        servedOnDay7: jobRuns.some((j) => j.tenant === outage && j.scoped === outage),
        journalReads: journal.filter((n) => n === "S2-OUTAGE-BOOK"),
        lastError: (cdb.controlDb().prepare("SELECT last_error FROM entitlements WHERE tenant_id = ?").get(outage) as { last_error: string }).last_error,
      }).toEqual({
        day6: ["licensed", true],
        day7: ["unlicensed", false, evaluate.STALE_REASON],
        servedOnDay7: true,
        journalReads: ["S2-OUTAGE-BOOK"],
        lastError: "store unreachable (TypeError)",
      });
    });
  });

  // ─────────────── S3: KMS down during a tick (D-KMS prime ↔ runWithTenant ↔ D-SCHED fan-out) ───────────────
  describe("S3 — KMS down during ticks: jobs run, secrets fail closed, ONE KMS call per tenant per 60 s, no cross-scope", () => {
    let k1: TenantId;
    let k2: TenantId;
    beforeAll(async () => {
      vi.setSystemTime(E3);
      k1 = await join("s3-one", E3);
      k2 = await join("s3-two", E3);
      for (const [t, mark] of [[k1, "BOOK-ONE"], [k2, "BOOK-TWO"]] as const) {
        await run(t, () => dbmod.db.insert(dbmod.schema.trades).values(tradeRow({ accountId: 1, notes: mark }) as typeof dbmod.schema.trades.$inferInsert).run());
        expect(await saveToken(t, `TOKEN-${mark}`)).toBe(200);
      }
      // A process restart: nothing primed; the key files are on disk.
      oci.__resetKmsCacheForTests();
      vault.resetVaultCache();
    });

    it("down: each tick serves both books in their own scope; decrypts = 1, 1, 2 at +0 s, +30 s, +61 s; up again → readable", async () => {
      kms.down = true;
      const rows: { s: number; d1: number; d2: number; runs: string[] }[] = [];
      const order: string[] = [];
      for (const s of [0, 30, 61]) {
        vi.setSystemTime(at(E3, s * 1000));
        jobRuns = [];
        const mark = kms.calls.length;
        await tick();
        order.push(...kms.calls.slice(mark).map((c) => c.tenant));
        rows.push({
          s,
          d1: kms.callsFor(k1, "decrypt"),
          d2: kms.callsFor(k2, "decrypt"),
          runs: jobRuns.map((j) => `${j.tenant === j.scoped ? "scoped" : "LEAK"}:${j.notes.filter((n) => n?.startsWith("BOOK-")).join(",")}:${j.secret}`),
        });
      }
      kms.down = false;
      vi.setSystemTime(at(E3, 122 * 1000));
      jobRuns = [];
      await tick();
      const [first, second] = [k1, k2].sort() as [TenantId, TenantId];
      const name = (t: TenantId) => (t === k1 ? "BOOK-ONE" : "BOOK-TWO");
      const runsDown = [first, second].map((t) => `scoped:${name(t)}:unreadable`);
      expect({
        rows,
        order,
        up: jobRuns.map((j) => `${j.tenant === j.scoped ? "scoped" : "LEAK"}:${j.secret}`),
        decryptsUp: [kms.callsFor(k1, "decrypt"), kms.callsFor(k2, "decrypt")],
      }).toEqual({
        rows: [
          { s: 0, d1: 1, d2: 1, runs: runsDown },
          { s: 30, d1: 1, d2: 1, runs: runsDown },
          { s: 61, d1: 2, d2: 2, runs: runsDown },
        ],
        order: [first, second, first, second], // tick order, each prime under its own tenant's associated data
        up: [first, second].map((t) => `scoped:TOKEN-${name(t)}`),
        decryptsUp: [3, 3],
      });
    });
  });
});

// ───────────────────────────── S5: desktop control — none of the W3a web paths run ─────────────────────────────
describe("S5 — desktop control: no tick, offline-key entitlement, prime a no-op, replicas none, control plane refused", () => {
  let td: Awaited<ReturnType<typeof import("./helpers/temp-db").openTempDb>>;
  let tmp: string;
  beforeAll(async () => {
    vi.resetModules(); // the web block closed its port; a fresh module graph on desktop (the W2 seam's pattern)
    restoreEnv();
    delete process.env.VYUHA_EDITION;
    process.env.VYUHA_VAULT_PROVIDER = "machine";
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-seam-w3a-desk-"));
    const keyFile = path.join(tmp, "oci_api_key.pem");
    fs.writeFileSync(keyFile, ORACLE_TEST_KEY);
    // Every web switch left ON — the edition gate must be the only thing that keeps them off.
    enableOciEnv(keyFile);
    process.env.VYUHA_CONTROL_DB = path.join(tmp, "control.sqlite");
    process.env.VYUHA_STORE_SERVICE_TOKEN = "seam-store-token";
    process.env.NEXT_RUNTIME = "nodejs";
    const g = globalThis as { __vyuhaServerTick?: unknown; __vyuhaSchedulerPort?: unknown };
    delete g.__vyuhaServerTick;
    delete g.__vyuhaSchedulerPort;
    vi.stubGlobal("fetch", router);
    const { openTempDb } = await import("./helpers/temp-db");
    td = await openTempDb("seam-w3a-desktop", { seed: true });
  }, 30_000);

  afterAll(() => {
    vi.unstubAllGlobals();
    td?.cleanup();
    fs.rmSync(tmp, { recursive: true, force: true });
    restoreEnv();
  });

  it("register() starts no tick; primeTenant(mint) calls no KMS; getEntitlement is the offline key; replicas none; 0 egress", async () => {
    const egress0 = { kms: egress.kms, store: egress.store, other: egress.other.length };
    await (await import("@/instrumentation")).register();
    const g = globalThis as { __vyuhaServerTick?: { started: boolean } };
    const { schedulerPort } = await import("@/lib/platform/scheduler/port");
    const { primeTenant } = await import("@/lib/platform/primers");
    const { DEFAULT_TENANT, tenantDirs } = await import("@/lib/db").then(async (m) => ({ ...(await import("@/lib/platform/storage/tenant-context")), tenantDirs: m.tenantDirs }));
    await primeTenant(DEFAULT_TENANT, { mint: true });
    const { getEntitlement } = await import("@/lib/queries/license");
    const { offlineKeySource } = await import("@/lib/platform/entitlement/offline-key");
    const { controlDb } = await import("@/lib/platform/control/db");
    const { replicaPort } = await import("@/lib/platform/replicas/port");
    const { encryptSecret, readSecret, vaultStatus } = await import("@/lib/vault");
    const ent = getEntitlement();
    let controlCode = "";
    try {
      controlDb();
    } catch (e) {
      controlCode = (e as { code?: string }).code ?? "threw";
    }
    let replicaCode = "";
    try {
      replicaPort({ ...process.env, VYUHA_REPLICAS: "litestream-oci" });
    } catch (e) {
      replicaCode = (e as { code?: string }).code ?? "threw";
    }
    const ct = encryptSecret("DESK-SECRET");
    const back = readSecret(ct);
    expect({
      tick: g.__vyuhaServerTick ?? null,
      scheduler: schedulerPort().kind,
      sameAsOffline: JSON.stringify(ent) === JSON.stringify(offlineKeySource.current()),
      controlCode,
      controlFile: fs.existsSync(path.join(tmp, "control.sqlite")),
      replicas: replicaPort().kind,
      replicaCode,
      vault: vaultStatus(),
      secret: back.ok ? back.value : "unreadable",
      ociKeyFile: (() => {
        const f = tenantDirs().vaultKey;
        return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as { provider?: string }).provider ?? "desktop-format" : "none";
      })(),
      egress: { kms: egress.kms - egress0.kms, store: egress.store - egress0.store, other: egress.other.length - egress0.other },
    }).toEqual({
      tick: null,
      scheduler: "client-runners",
      sameAsOffline: true,
      controlCode: "CONTROL_WEB_ONLY",
      controlFile: false,
      replicas: "none",
      replicaCode: "REPLICAS_WEB_ONLY",
      vault: { ok: true, provider: "machine" },
      secret: "DESK-SECRET",
      ociKeyFile: expect.not.stringMatching(/^oci-vault$/),
      egress: { kms: 0, store: 0, other: 0 },
    });
  });
});
