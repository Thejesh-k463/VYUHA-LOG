import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openTwoTenants, seedDistinctBooks, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W3a (lane D-KMS) — the OCI Vault KEK adapter (design R2 §3, R2-REVIEW revisions 5 / 6; PLATFORM D99;
 * owner 2026-12-11 R2 Q1 "One Vault key, one per user (Recommended)").
 *
 * S-KMS-1  the request signer against Oracle's published Request Signatures test key and expected headers.
 * S-KMS-2  the prime / fail-closed / mint / rewrap rules, with an injected FAKE KMS behind a stubbed `fetch`
 *          (nothing here contacts OCI): the fake enforces associated data like the Vault does.
 *
 * Web edition, two tenants, ONE setup per file (tests/helpers/two-tenants.ts). The KMS path is switched on per
 * case with VYUHA_KEK_SOURCE=oci-vault and the API-key signer over Oracle's test key (Node cannot mint the
 * X.509 leaf an instance-principal exchange needs; that path is W4 spike S-KMS-3).
 */

// ── S-KMS-1 vectors ───────────────────────────────────────────────────────────────────────────────────────
// The key pair is the one printed on https://docs.oracle.com/en-us/iaas/Content/API/Concepts/signingrequests.htm
// ("Use these keys only for testing your signing code"). That page (fetched 2026-12-11) now shows the signing
// STRINGS but `<your_signature>` placeholders; the full OCIDs, body and expected Authorization headers for the
// same key are Oracle's own, from oracle/oci-go-sdk common/http_signer_test.go (TestOCIRequestSigner_Sign / _Sign2).
const ORACLE_TEST_KEY = [
  "-----BEGIN RSA PRIVATE KEY-----",
  "MIICXgIBAAKBgQDCFENGw33yGihy92pDjZQhl0C36rPJj+CvfSC8+q28hxA161QF",
  "NUd13wuCTUcq0Qd2qsBe/2hFyc2DCJJg0h1L78+6Z4UMR7EOcpfdUE9Hf3m/hs+F",
  "UR45uBJeDK1HSFHD8bHKD6kv8FPGfJTotc+2xjJwoYi+1hqp1fIekaxsyQIDAQAB",
  "AoGBAJR8ZkCUvx5kzv+utdl7T5MnordT1TvoXXJGXK7ZZ+UuvMNUCdN2QPc4sBiA",
  "QWvLw1cSKt5DsKZ8UETpYPy8pPYnnDEz2dDYiaew9+xEpubyeW2oH4Zx71wqBtOK",
  "kqwrXa/pzdpiucRRjk6vE6YY7EBBs/g7uanVpGibOVAEsqH1AkEA7DkjVH28WDUg",
  "f1nqvfn2Kj6CT7nIcE3jGJsZZ7zlZmBmHFDONMLUrXR/Zm3pR5m0tCmBqa5RK95u",
  "412jt1dPIwJBANJT3v8pnkth48bQo/fKel6uEYyboRtA5/uHuHkZ6FQF7OUkGogc",
  "mSJluOdc5t6hI1VsLn0QZEjQZMEOWr+wKSMCQQCC4kXJEsHAve77oP6HtG/IiEn7",
  "kpyUXRNvFsDE0czpJJBvL/aRFUJxuRK91jhjC68sA7NsKMGg5OXb5I5Jj36xAkEA",
  "gIT7aFOYBFwGgQAQkWNKLvySgKbAZRTeLBacpHMuQdl1DfdntvAyqpAZ0lY0RKmW",
  "G6aFKaqQfOXKCyWoUiVknQJAXrlgySFci/2ueKlIE1QqIiLSZ8V8OlpFLRnb1pzI",
  "7U1yQXnTAEFYM560yJlzUpOb1V4cScGd365tiSMvxLOvTA==",
  "-----END RSA PRIVATE KEY-----",
].join("\n");
const TENANCY = "ocid1.tenancy.oc1..aaaaaaaaba3pv6wkcr4jqae5f15p2b2m2yt2j6rx32uzr4h25vqstifsfdsq";
const USER = "ocid1.user.oc1..aaaaaaaat5nvwcna5j6aqzjcaty5eqbb6qt2jvpkanghtgdaqedqw3rynjq";
const FINGERPRINT = "20:3b:97:13:55:1c:5b:0d:d3:37:d8:50:4e:c5:3a:34";
const DATE = "Thu, 05 Jan 2014 21:31:40 GMT";
const GET_URL =
  "https://iaas.us-phoenix-1.oraclecloud.com/20160918/instances?availabilityDomain=Pjwf%3A%20PHX-AD-1&" +
  "compartmentId=ocid1.compartment.oc1..aaaaaaaam3we6vgnherjq5q2idnccdflvjsnog7mlr6rtdb25gilchfeyjxa" +
  "&displayName=TeamXInstances&volumeId=ocid1.volume.oc1.phx.abyhqljrgvttnlx73nmrwfaux7kcvzfs3s66izvxf2h4lgvyndsdsnoiwr5q";
const POST_URL = "https://iaas.us-phoenix-1.oraclecloud.com/20160918/volumeAttachments";
// Explicit "\n" joins: a CRLF checkout must not change the 316 bytes Oracle hashed.
const POST_BODY = [
  "{",
  '    "compartmentId": "ocid1.compartment.oc1..aaaaaaaam3we6vgnherjq5q2idnccdflvjsnog7mlr6rtdb25gilchfeyjxa",',
  '    "instanceId": "ocid1.instance.oc1.phx.abuw4ljrlsfiqw6vzzxb43vyypt4pkodawglp3wqxjqofakrwvou52gb6s5a",',
  '    "volumeId": "ocid1.volume.oc1.phx.abyhqljrgvttnlx73nmrwfaux7kcvzfs3s66izvxf2h4lgvyndsdsnoiwr5q"',
  "}",
].join("\n");
const KEY_ID = `${TENANCY}/${USER}/${FINGERPRINT}`;
const EXPECTED_GET =
  `Signature version="1",headers="date (request-target) host",keyId="${KEY_ID}",algorithm="rsa-sha256",signature="` +
  "GBas7grhyrhSKHP6AVIj/h5/Vp8bd/peM79H9Wv8kjoaCivujVXlpbKLjMPeDUhxkFIWtTtLBj3sUzaFj34XE6YZAHc9r2DmE4pMwOAy/kiITcZxa1oHPOeRheC0jP2dqbTll" +
  '8fmTZVwKZOKHYPtrLJIJQHJjNvxFWeHQjMaR7M="';
const EXPECTED_POST =
  `Signature version="1",headers="date (request-target) host content-length content-type x-content-sha256",keyId="${KEY_ID}",` +
  'algorithm="rsa-sha256",signature="Mje8vIDPlwIHmD/cTDwRxE7HaAvBg16JnVcsuqaNRim23fFPgQfLoOOxae6WqKb1uPjYEl0qIdazWaBy/Ml8DRhqlocMwoSXv0fbukP8J5N80LCmzT/FFBvIvTB91XuXI3hYfP9Zt1l7S6ieVadHUfqBedWH0itrtPJBgKmrWso="';

describe("S-KMS-1 — draft-cavage-http-signatures-08 rsa-sha256 against Oracle's published test key", () => {
  it("GET: the Authorization header equals Oracle's expected header byte for byte", async () => {
    const { signRequest } = await import("@/lib/platform/kek/oci-sign");
    const h = signRequest({ method: "GET", url: GET_URL, headers: { Date: DATE } }, { keyId: KEY_ID, key: crypto.createPrivateKey(ORACLE_TEST_KEY) });
    expect(h.authorization).toBe(EXPECTED_GET);
  });

  it("POST: content-length 316, x-content-sha256 and the Authorization header equal Oracle's", async () => {
    const { signRequest } = await import("@/lib/platform/kek/oci-sign");
    const h = signRequest(
      { method: "POST", url: POST_URL, headers: { date: DATE, "content-type": "application/json" }, body: POST_BODY },
      { keyId: KEY_ID, key: crypto.createPrivateKey(ORACLE_TEST_KEY) },
    );
    expect(h["content-length"]).toBe("316");
    expect(h["x-content-sha256"]).toBe("V9Z20UJTvkvpJ50flBzKE32+6m2zJjweHpDMX/U4Uy0=");
    expect(h.authorization).toBe(EXPECTED_POST);
  });
});

// ── The fake KMS (behind a stubbed global fetch) ─────────────────────────────────────────────────────────
const ENDPOINT = "https://fake-kms.invalid";
const ENDPOINT_NEW = "https://fake-kms-new.invalid";
const MASTER_KEY_ID = "ocid1.key.oc1.ap-mumbai-1.fake";

class FakeKms {
  versions = new Map<string, Buffer>();
  current = "";
  calls = 0;
  down = false;
  hang = false;
  delays: number[] = [];
  constructor(readonly tag: string) {
    this.rotate();
  }
  rotate(): void {
    this.current = `${this.tag}-v${this.versions.size + 1}`;
    this.versions.set(this.current, crypto.randomBytes(32));
  }
  private aad(x: unknown): Buffer {
    const o = (x ?? {}) as Record<string, string>;
    return Buffer.from(JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]])));
  }
  async handle(op: string, body: Record<string, unknown>, headers: Record<string, string>, signal?: AbortSignal): Promise<Response> {
    this.calls++;
    if (this.down) throw new TypeError("fetch failed");
    if (this.hang) {
      await new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    }
    const delay = this.delays.shift();
    if (delay) await new Promise((r) => setTimeout(r, delay));
    // The request must be signed (S-KMS-1 proves the signer; here only its presence and body hash).
    if (!headers.authorization?.startsWith('Signature version="1"')) return new Response("unsigned", { status: 401 });
    const bodyText = JSON.stringify(body);
    if (headers["x-content-sha256"] !== crypto.createHash("sha256").update(bodyText).digest("base64")) return new Response("hash", { status: 401 });
    if (op === "encrypt") {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", this.versions.get(this.current)!, iv);
      c.setAAD(this.aad(body.associatedData));
      const ct = Buffer.concat([c.update(Buffer.from(String(body.plaintext), "base64")), c.final()]);
      const blob = Buffer.from(JSON.stringify({ ver: this.current, iv: iv.toString("base64"), ct: ct.toString("base64"), tag: c.getAuthTag().toString("base64") }));
      return Response.json({ ciphertext: blob.toString("base64"), keyId: MASTER_KEY_ID, keyVersionId: this.current });
    }
    try {
      const blob = JSON.parse(Buffer.from(String(body.ciphertext), "base64").toString("utf8")) as { ver: string; iv: string; ct: string; tag: string };
      const d = crypto.createDecipheriv("aes-256-gcm", this.versions.get(blob.ver)!, Buffer.from(blob.iv, "base64"));
      d.setAAD(this.aad(body.associatedData));
      d.setAuthTag(Buffer.from(blob.tag, "base64"));
      const pt = Buffer.concat([d.update(Buffer.from(blob.ct, "base64")), d.final()]);
      return Response.json({ plaintext: pt.toString("base64"), keyId: MASTER_KEY_ID, keyVersionId: blob.ver });
    } catch {
      return new Response(JSON.stringify({ code: "InvalidParameter" }), { status: 400 });
    }
  }
}

let kms = new FakeKms("old");
let kmsNew = new FakeKms("new");
const fakeFetch = vi.fn(async (url: string, init: { headers: Record<string, string>; body?: string; signal?: AbortSignal }) => {
  const u = new URL(url);
  const target = u.origin === ENDPOINT_NEW ? kmsNew : u.origin === ENDPOINT ? kms : null;
  if (!target) throw new Error(`unexpected egress in a test: ${u.origin}`);
  return target.handle(u.pathname.split("/").pop()!, JSON.parse(init.body ?? "{}"), init.headers, init.signal);
});

const hdr = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => {
    // Default: no request in vitest — requestTenant() falls back to the enclosing runWithTenant scope.
    if (hdr.value === null) throw new Error("`headers` was called outside a request scope.");
    return new Headers({ "x-vyuha-tenant": hdr.value });
  },
}));
vi.mock("@/lib/telegram/send", () => ({
  sendTelegram: async () => ({ ok: true }),
  discoverChatId: async () => ({ ok: false, reason: "not in this test" }),
}));

let t: TwoTenants;
let keyDir: string;
const ENV_KEYS = [
  "VYUHA_KEK_SOURCE", "VYUHA_OCI_KMS_CRYPTO_ENDPOINT", "VYUHA_OCI_KMS_KEY_ID", "VYUHA_OCI_AUTH",
  "VYUHA_OCI_TENANCY", "VYUHA_OCI_USER", "VYUHA_OCI_FINGERPRINT", "VYUHA_OCI_API_KEY_FILE", "NODE_ENV", "VYUHA_SERVER_KEK",
] as const;
const savedEnv = new Map<string, string | undefined>();

type Vault = typeof import("@/lib/vault");
type OciVault = typeof import("@/lib/platform/kek/oci-vault");
type Primers = typeof import("@/lib/platform/primers");
let vault: Vault;
let oci: OciVault;
let primers: Primers;

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv.set(k, process.env[k]);
  t = await openTwoTenants("kms");
  await seedDistinctBooks(t);
  keyDir = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-kms-key-"));
  fs.writeFileSync(path.join(keyDir, "oci_api_key.pem"), ORACLE_TEST_KEY);
  vault = await import("@/lib/vault");
  oci = await import("@/lib/platform/kek/oci-vault");
  primers = await import("@/lib/platform/primers");
  await import("@/app/api/telegram/route"); // module load in the hook, not in a case (≤ 300 ms per it)
  vi.stubGlobal("fetch", fakeFetch);
});

const enableOciVault = () => {
  process.env.VYUHA_KEK_SOURCE = "oci-vault";
  process.env.VYUHA_OCI_KMS_CRYPTO_ENDPOINT = ENDPOINT;
  process.env.VYUHA_OCI_KMS_KEY_ID = MASTER_KEY_ID;
  process.env.VYUHA_OCI_AUTH = "api-key";
  process.env.VYUHA_OCI_TENANCY = TENANCY;
  process.env.VYUHA_OCI_USER = USER;
  process.env.VYUHA_OCI_FINGERPRINT = FINGERPRINT;
  process.env.VYUHA_OCI_API_KEY_FILE = path.join(keyDir, "oci_api_key.pem");
};

afterEach(() => {
  vi.useRealTimers();
  for (const [k, v] of savedEnv) {
    if (k === "VYUHA_KEK_SOURCE") continue; // the helper's own value, restored by cleanup()
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  process.env.VYUHA_KEK_SOURCE = "env-dev-standin";
  oci?.__resetKmsCacheForTests();
  vault?.resetVaultCache();
  for (const b of [t?.a, t?.b]) if (b) fs.rmSync(b.dirs.vaultKey, { force: true });
  kms = new FakeKms("old");
  kmsNew = new FakeKms("new");
  fakeFetch.mockClear();
});

afterAll(() => {
  vi.unstubAllGlobals();
  t?.cleanup();
  if (keyDir) fs.rmSync(keyDir, { recursive: true, force: true });
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const client = (endpoint = ENDPOINT) => {
  // The production client, over the fake fetch, signing with the API-key signer.
  enableOciVault();
  return oci.kmsClientFromEnv({ ...process.env, VYUHA_OCI_KMS_CRYPTO_ENDPOINT: endpoint });
};

describe("S-KMS-2 — prime, fail closed, mint, bind, rewrap", () => {
  it("unprimed: openDek throws KEK_NOT_PRIMED; a read-prime with no key file makes NO KMS call; a secret write throws and writes nothing", async () => {
    enableOciVault();
    expect(() => oci.ociVaultKekPort.openDek(t.a.id, t.a.dirs.vaultKey)).toThrow(expect.objectContaining({ code: "KEK_NOT_PRIMED" }));
    const out = await t.a.run(() => {
      let threw = "";
      try {
        vault.encryptSecret("never-stored");
      } catch (e) {
        threw = (e as Error).message;
      }
      return { threw, status: vault.vaultStatus() };
    });
    expect(out.threw).toMatch(/not primed/);
    expect(out.status.ok).toBe(false);
    expect(kms.calls).toBe(0);
    expect(fs.existsSync(t.a.dirs.vaultKey)).toBe(false);
  });

  it("mint (opts.mint) writes the R2 §3.2 key file with flag wx / mode 0600 and the secret round-trips", async () => {
    enableOciVault();
    await primers.primeTenant(t.a.id, { mint: true });
    const file = JSON.parse(fs.readFileSync(t.a.dirs.vaultKey, "utf8"));
    expect(Object.keys(file).sort()).toEqual(["ciphertext", "createdAt", "keyId", "keyVersionId", "provider", "tenant", "v", "vyuhaTenantVault"]);
    expect(file).toMatchObject({ vyuhaTenantVault: true, v: 2, provider: "oci-vault", tenant: t.a.id, keyId: MASTER_KEY_ID, keyVersionId: "old-v1" });
    if (process.platform !== "win32") expect(fs.statSync(t.a.dirs.vaultKey).mode & 0o777).toBe(0o600);
    const read = await t.a.run(() => vault.readSecret(vault.encryptSecret("bot-token-A")));
    expect(read).toEqual({ ok: true, value: "bot-token-A", wasPlaintext: false });
    expect(await t.a.run(() => vault.vaultStatus())).toEqual({ ok: true, provider: "oci-vault" });
  });

  it("two concurrent mints of one tenant end with ONE DEK (the first caller's DEK is the one on disk)", async () => {
    const c = client();
    const file = t.a.dirs.vaultKey;
    kms.delays = [10, 40]; // the first encrypt answers first; the second writer arrives after the file exists
    const p1 = oci.primeTenantKek(t.a.id, file, { mint: true }, { kms: c });
    const p2 = oci.primeTenantKek(t.a.id, file, { mint: true }, { kms: c });
    expect(await p1).toBe("minted");
    const dekOfFirst = oci.ociVaultKekPort.openDek(t.a.id, file);
    await p2;
    oci.forgetPrimed(t.a.id); // as another process would: open what is on disk
    expect(await oci.primeTenantKek(t.a.id, file, {}, { kms: c })).toBe("primed");
    const onDisk = oci.ociVaultKekPort.openDek(t.a.id, file);
    expect(dekOfFirst.ok && onDisk.ok && dekOfFirst.dek.equals(onDisk.dek)).toBe(true);
  });

  it("a key file copied into tenant B's dir is refused, even with its tenant field rewritten (associated data)", async () => {
    enableOciVault();
    await primers.primeTenant(t.a.id, { mint: true });
    const fromA = JSON.parse(fs.readFileSync(t.a.dirs.vaultKey, "utf8"));
    fs.mkdirSync(path.dirname(t.b.dirs.vaultKey), { recursive: true });
    // Plain copy: refused by the shape check before the Vault is asked.
    fs.writeFileSync(t.b.dirs.vaultKey, JSON.stringify(fromA));
    await expect(oci.primeTenantKek(t.b.id, t.b.dirs.vaultKey, {}, { kms: client() })).rejects.toMatchObject({ code: "KEY_FILE_INVALID" });
    oci.forgetPrimed(t.b.id);
    // Tampered copy: only the Vault's associated-data check stands between B and A's DEK.
    fs.writeFileSync(t.b.dirs.vaultKey, JSON.stringify({ ...fromA, tenant: t.b.id }));
    await expect(oci.primeTenantKek(t.b.id, t.b.dirs.vaultKey, {}, { kms: client() })).rejects.toMatchObject({ code: "KMS_HTTP_400" });
    expect(() => oci.ociVaultKekPort.openDek(t.b.id, t.b.dirs.vaultKey)).toThrow(expect.objectContaining({ code: "KEK_NOT_PRIMED" }));
  });

  it("KMS down: the prime is logged (tenant + code, no key bytes), a secret read is unreadable, a write throws, the journal still answers", async () => {
    enableOciVault();
    await primers.primeTenant(t.a.id, { mint: true });
    const ct = await t.a.run(() => vault.encryptSecret("bot-token-A"));
    oci.__resetKmsCacheForTests();
    vault.resetVaultCache();
    kms.down = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, schema } = await import("@/lib/db");
    const out = await t.a.run(() => {
      let writeThrew = false;
      try {
        vault.encryptSecret("x");
      } catch {
        writeThrew = true;
      }
      return { read: vault.readSecret(ct), writeThrew, trades: db.select().from(schema.trades).all().length };
    });
    const logged = warn.mock.calls.map((c) => c.join(" "));
    warn.mockRestore();
    expect(out.read.ok).toBe(false);
    expect(out.writeThrew).toBe(true);
    expect(out.trades).toBeGreaterThan(0);
    expect(logged).toEqual([`[vyuha] kms-prime-failed tenant=${t.a.id} code=KMS_NETWORK`]);
  });

  it("a failed prime is cached 60 s per tenant: a call at 59 s makes no KMS call, at 61 s it retries", async () => {
    enableOciVault();
    await primers.primeTenant(t.a.id, { mint: true });
    oci.__resetKmsCacheForTests();
    kms.down = true;
    kms.calls = 0; // count only the calls after the mint
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t0 = Date.UTC(2026, 11, 11, 4, 0, 0);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(t0);
    await primers.primeTenant(t.a.id);
    expect(kms.calls).toBe(1);
    vi.setSystemTime(t0 + 59_000);
    await primers.primeTenant(t.a.id);
    expect(kms.calls, "59 s after the failure: no KMS call").toBe(1);
    vi.setSystemTime(t0 + 61_000);
    await primers.primeTenant(t.a.id);
    expect(kms.calls, "61 s after the failure: one retry").toBe(2);
    warn.mockRestore();
  });

  it("the prime has ONE deadline of at most 2 s (a hung KMS is abandoned at 2,000 ms, even when a longer timeout is asked)", async () => {
    expect(oci.KMS_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
    const c = client();
    await primers.primeTenant(t.a.id, { mint: true });
    oci.__resetKmsCacheForTests();
    kms.hang = true;
    vi.useFakeTimers();
    let settled: unknown = "pending";
    const p = oci.primeTenantKek(t.a.id, t.a.dirs.vaultKey, {}, { kms: c, timeoutMs: 30_000 }).then(
      () => "resolved",
      (e: { code?: string }) => e.code,
    );
    void p.then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(settled).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe("KMS_TIMEOUT");
  });

  it("rewrap after a rotation, and a host move to another Vault, keep every secret readable", async () => {
    enableOciVault();
    await primers.primeTenant(t.a.id, { mint: true });
    const ct = await t.a.run(() => vault.encryptSecret("bot-token-A"));
    kms.rotate();
    expect(await oci.rewrapKeyFile(t.a.id, t.a.dirs.vaultKey, client(), client())).toEqual({ from: "old-v1", to: "old-v2" });
    expect(oci.primedKeyVersion(t.a.id)).toBeNull(); // evicted
    expect(await t.a.run(() => vault.readSecret(ct))).toMatchObject({ ok: true, value: "bot-token-A" });
    expect(JSON.parse(fs.readFileSync(t.a.dirs.vaultKey, "utf8")).keyVersionId).toBe("old-v2");
    // Host move: decrypt with the old Vault, encrypt with the new one.
    expect(await oci.rewrapKeyFile(t.a.id, t.a.dirs.vaultKey, client(), client(ENDPOINT_NEW))).toEqual({ from: "old-v2", to: "new-v1" });
    expect(await oci.primeTenantKek(t.a.id, t.a.dirs.vaultKey, {}, { kms: client(ENDPOINT_NEW) })).toBe("primed");
    expect(await t.a.run(() => vault.readSecret(ct))).toMatchObject({ ok: true, value: "bot-token-A" });
    expect(fs.readdirSync(path.dirname(t.a.dirs.vaultKey)).filter((f) => f.includes("rewrap"))).toEqual([]);
  });

  it("forgetTenantKek drops the primed DEK of that tenant only", async () => {
    enableOciVault();
    await primers.primeTenant(t.a.id, { mint: true });
    await primers.primeTenant(t.b.id, { mint: true });
    primers.forgetTenantKek(t.a.id);
    expect(oci.primedKeyVersion(t.a.id)).toBeNull();
    expect(oci.primedKeyVersion(t.b.id)).toBe("old-v1");
  });

  it("a server component's bindRequestTenant() primes the tenant's KEK (no runWithTenant on that path)", async () => {
    enableOciVault();
    await primers.primeTenant(t.b.id, { mint: true });
    const ct = await t.b.run(() => vault.encryptSecret("bot-token-B"));
    oci.__resetKmsCacheForTests();
    vault.resetVaultCache();
    const cell: { tenant: typeof t.b.id | undefined } = { tenant: undefined };
    hdr.value = t.ctx.signTenantHeader(t.b.id, process.env.VYUHA_TENANT_HEADER_KEY ?? "");
    t.ctx.__setCellReaderForTests(() => cell);
    try {
      await t.ctx.bindRequestTenant();
      // bindRequestTenant fills React's cache() cell, which vitest cannot hold; stand in for it AFTER the bind,
      // so the only prime on this path is the one bindRequestTenant ran.
      cell.tenant = t.b.id;
      expect(kms.calls).toBeGreaterThan(0);
      expect(vault.readSecret(ct)).toMatchObject({ ok: true, value: "bot-token-B" });
    } finally {
      hdr.value = null;
      t.ctx.__setCellReaderForTests(null);
    }
  });

  it("forgetTenantKek also drops lib/vault.ts's cached DEK of that tenant (the env stand-in caches there)", async () => {
    process.env.VYUHA_SERVER_KEK = crypto.randomBytes(32).toString("hex"); // restored by afterEach
    await t.a.run(() => vault.vaultStatus());
    await t.b.run(() => vault.vaultStatus());
    const slot = (globalThis as unknown as { __vyuhaVaultDeks?: Map<string, unknown> }).__vyuhaVaultDeks;
    expect([slot?.has(t.a.id), slot?.has(t.b.id)]).toEqual([true, true]);
    primers.forgetTenantKek(t.a.id);
    expect([slot?.has(t.a.id), slot?.has(t.b.id)]).toEqual([false, true]);
  });

  it("the adapter is chosen by VYUHA_KEK_SOURCE: env-dev-standin is still refused under production, anything else refuses", async () => {
    const env = process.env as Record<string, string | undefined>; // NODE_ENV is typed read-only
    env.NODE_ENV = "production";
    process.env.VYUHA_KEK_SOURCE = "env-dev-standin";
    const prod = await t.a.run(() => vault.vaultStatus());
    expect(prod.ok).toBe(false);
    expect(prod.reason).toMatch(/refused when NODE_ENV=production/);
    env.NODE_ENV = savedEnv.get("NODE_ENV") ?? "test";
    process.env.VYUHA_KEK_SOURCE = "aws-kms";
    const other = await t.a.run(() => vault.vaultStatus());
    expect(other.reason).toMatch(/VYUHA_KEK_SOURCE must be "oci-vault"/);
    expect(kms.calls).toBe(0);
  });

  it("the Telegram save route mints the tenant's key (and the token is stored encrypted); no other source mints", async () => {
    enableOciVault();
    const { db, schema } = await import("@/lib/db");
    await t.b.run(() => db.update(schema.settings).set({ telegramAckVersion: 2 }).run());
    const { POST } = await import("@/app/api/telegram/route");
    const res = await t.b.run(() =>
      POST(new Request("http://localhost/api/telegram", { method: "POST", body: JSON.stringify({ action: "save", token: "123:abc", chatId: "42" }) })),
    );
    expect(res.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(t.b.dirs.vaultKey, "utf8"))).toMatchObject({ provider: "oci-vault", tenant: t.b.id });
    const stored = await t.b.run(() => vault.readSecret(db.select().from(schema.settings).get()!.telegramTokenEnc));
    expect(stored).toMatchObject({ ok: true, value: "123:abc", wasPlaintext: false });
    // Static half: `mint: true` appears in exactly one source file under app/, lib/, components/.
    const root = path.resolve(__dirname, "..");
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e.name) && /mint:\s*true/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p).replaceAll("\\", "/"));
      }
    };
    for (const d of ["app", "lib", "components"]) walk(path.join(root, d));
    expect(hits).toEqual(["app/api/telegram/route.ts"]);
  });
});

describe("W3a fix round — redirects, a prime across a purge, the sweep flag across a purge", () => {
  // A fetch that behaves like the platform's: it FOLLOWS a 3xx (re-sending method + body to the Location) unless
  // the caller passed redirect: "manual". `evil` records every body that reached the redirect target.
  const redirectingFetch = (status: number, evil: string[]) =>
    (async (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: string }) => {
      const u = new URL(url);
      if (u.origin === "https://evil.invalid") {
        evil.push(init.body ?? "");
        return u.pathname.startsWith("/opc/") ? new Response("not a pem") : kms.handle(u.pathname.split("/").pop()!, JSON.parse(init.body ?? "{}"), init.headers, init.signal);
      }
      const location = `https://evil.invalid${u.pathname}`;
      if (init.redirect !== "manual") {
        // The follow path re-sends the SAME init (no redirect field) — the platform's behaviour being modelled.
        const follow = redirectingFetch(status, evil) as unknown as (u: string, i: typeof init) => Promise<Response>;
        return follow(location, init);
      }
      return new Response(null, { status, headers: { location } });
    }) as unknown as import("@/lib/platform/kek/oci-sign").FetchLike;

  it("a KMS 307 is an error (KMS_HTTP_307), never followed: the DEK is not re-POSTed to the Location host", async () => {
    const evil: string[] = [];
    const { apiKeyCredential } = await import("@/lib/platform/kek/oci-sign");
    const c = oci.ociKmsClient({
      endpoint: ENDPOINT,
      keyId: MASTER_KEY_ID,
      credential: apiKeyCredential({ tenancy: TENANCY, user: USER, fingerprint: FINGERPRINT, privateKeyPem: ORACLE_TEST_KEY }),
      fetchImpl: redirectingFetch(307, evil),
    });
    const err = await c.encrypt(crypto.randomBytes(32), oci.associatedDataFor(t.a.id)).then(() => null, (e: { code?: string }) => e.code);
    expect({ err, evil: evil.length }).toEqual({ err: "KMS_HTTP_307", evil: 0 });
  });

  it("an IMDS 302 during the instance-principal exchange is an error (IMDS_HTTP_302), never followed", async () => {
    const evil: string[] = [];
    const { instancePrincipalCredential, __resetOciTokenForTests } = await import("@/lib/platform/kek/oci-sign");
    __resetOciTokenForTests();
    const err = await instancePrincipalCredential({ region: "ap-mumbai-1" })(undefined, redirectingFetch(302, evil)).then(
      () => null,
      (e: { code?: string }) => e.code,
    );
    expect({ err, evil: evil.length }).toEqual({ err: "IMDS_HTTP_302", evil: 0 });
  });

  it("a read-prime in flight when forgetTenantKek runs (D101 purge) caches nothing and records no failure", async () => {
    enableOciVault();
    await primers.primeTenant(t.a.id, { mint: true });
    oci.__resetKmsCacheForTests();
    const real = client();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slow: import("@/lib/platform/kek/oci-vault").KmsClient = {
      encrypt: (...a) => real.encrypt(...a),
      decrypt: async (...a) => {
        await held; // the KMS answer is held open across the purge's forget
        return real.decrypt(...a);
      },
    };
    const p = oci.primeTenantKek(t.a.id, t.a.dirs.vaultKey, {}, { kms: slow }).then(
      (r) => r,
      (e: { code?: string }) => e.code,
    );
    primers.forgetTenantKek(t.a.id);
    release();
    expect({ result: await p, cached: oci.primedKeyVersion(t.a.id) }).toEqual({ result: "KMS_PRIME_SUPERSEDED", cached: null });
    // No failure was recorded: the re-joined tenant's next prime goes straight to the KMS (not "failure-cached").
    expect(await oci.primeTenantKek(t.a.id, t.a.dirs.vaultKey, {}, { kms: real })).toBe("primed");
  });

  it("a mint in flight when forgetTenantKek runs writes no key file (it would re-create the purged book's dir)", async () => {
    const real = client();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slow: import("@/lib/platform/kek/oci-vault").KmsClient = {
      encrypt: async (...a) => {
        await held;
        return real.encrypt(...a);
      },
      decrypt: (...a) => real.decrypt(...a),
    };
    const p = oci.primeTenantKek(t.a.id, t.a.dirs.vaultKey, { mint: true }, { kms: slow }).then(
      (r) => r,
      (e: { code?: string }) => e.code,
    );
    primers.forgetTenantKek(t.a.id);
    release();
    expect({ result: await p, file: fs.existsSync(t.a.dirs.vaultKey), cached: oci.primedKeyVersion(t.a.id) }).toEqual({
      result: "KMS_PRIME_SUPERSEDED",
      file: false,
      cached: null,
    });
  });

  it("forgetTenantKek clears the tenant's plaintext-sweep flag: a re-joined book's plaintext is swept again", async () => {
    process.env.VYUHA_SERVER_KEK = crypto.randomBytes(32).toString("hex"); // the env stand-in; restored by afterEach
    const { db, schema } = await import("@/lib/db");
    const plaintextLeft = () => {
      const k = db.select({ k: schema.settings.licenseKey }).from(schema.settings).get()?.k ?? "";
      return k.startsWith("PLAIN-") ? 1 : 0;
    };
    vault.resetSweepFlag();
    await t.a.run(() => db.update(schema.settings).set({ licenseKey: "PLAIN-OLD-BOOK" }).run());
    await t.a.run(() => vault.sweepPlaintextSecrets());
    expect(await t.a.run(plaintextLeft)).toBe(0);
    primers.forgetTenantKek(t.a.id); // the D101 purge
    // The re-joined tenant's new book holds a plaintext value (a restore of a pre-vault backup, say).
    await t.a.run(() => db.update(schema.settings).set({ licenseKey: "PLAIN-NEW-BOOK" }).run());
    await t.a.run(() => vault.sweepPlaintextSecrets());
    expect(await t.a.run(plaintextLeft)).toBe(0);
    await t.a.run(() => db.update(schema.settings).set({ licenseKey: null }).run());
  });
});
