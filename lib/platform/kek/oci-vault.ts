import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { TenantId } from "@/lib/platform/storage/port";
import type { KekPort, OpenedDek } from "./port";
import { apiKeyCredential, instancePrincipalCredential, signRequest, type CredentialSource, type FetchLike } from "./oci-sign";

/**
 * v5.0 W3a (lane D-KMS) — the WEB KEK adapter on OCI Vault (design R2 §3, review R2-REVIEW revisions 5 / 6;
 * PLATFORM D99 (excerpt; in full at PLATFORM/DECISIONS.md:275-276 and lib/platform/kek/server-kek.ts) "per-tenant KEK from the host's KMS (OCI Vault first, re-pointed on a host move)"; owner
 * 2026-12-11 R2 Q1 "One Vault key, one per user (Recommended)").
 *
 * Envelope: each tenant keeps its own random 32-byte DEK; its key file (`dirs(t).vaultKey`) holds that DEK
 * ENCRYPTED BY THE VAULT under the ONE master key, with associatedData `{"tenant":"<id>","v":"1"}` — so the
 * per-user key is bound to its user: a key file copied into tenant B's dir (even with its `tenant` field
 * rewritten) fails the Vault's associated-data check. The master key never leaves the Vault; the VM holds
 * no key material at rest.
 *
 * The KekPort is SYNC, the KMS is not. So:
 *   `primeTenantKek` (async, called by lib/platform/primers.ts before a tenant scope opens) reads the key
 *     file and asks the Vault to Decrypt it — or, only when `mint` (the Telegram save route), mints a DEK,
 *     has the Vault Encrypt it and writes the file with flag "wx" (mode 0600; EEXIST → re-read + Decrypt).
 *   `ociVaultKekPort.openDek` (sync) returns the primed DEK or THROWS KEK_NOT_PRIMED. It never mints, never
 *     writes, never calls the network.
 * Prime rules (R2-REVIEW rev. 5): ONE deadline of KMS_TIMEOUT_MS (≤ 2 s) over the whole prime (identity
 * exchange + KMS call); a failure is cached PRIME_FAILURE_TTL_MS (60 s) per tenant, so a KMS outage costs a
 * tenant at most one timeout per minute; no key file and no mint → no KMS call and no failure recorded.
 *
 * KMS REST shape — UNVERIFIED against the live service until W4 (read from the OCI API reference names, not
 * proven): POST <crypto endpoint>/20180608/encrypt {keyId, plaintext(base64), associatedData} →
 * {ciphertext, keyId, keyVersionId}; POST …/20180608/decrypt {keyId, ciphertext, associatedData} → {plaintext}.
 *
 * Configuration (web.env): VYUHA_OCI_KMS_CRYPTO_ENDPOINT, VYUHA_OCI_KMS_KEY_ID, VYUHA_OCI_REGION;
 * VYUHA_OCI_AUTH = "instance-principal" (default) | "api-key" (+ VYUHA_OCI_TENANCY, VYUHA_OCI_USER,
 * VYUHA_OCI_FINGERPRINT, VYUHA_OCI_API_KEY_FILE).
 */

export const KMS_TIMEOUT_MS = 2_000;
export const PRIME_FAILURE_TTL_MS = 60_000;
export const PRIME_CACHE_MAX = 1_024;
const KEY_FILE_VERSION = 2;

export class KekNotPrimedError extends Error {
  readonly code = "KEK_NOT_PRIMED" as const;
}

export class KmsError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** The web key file under OCI Vault. `keyVersionId` is the kekId (which master-key version wrapped it). */
export interface OciKeyFile {
  vyuhaTenantVault: true;
  v: 2;
  provider: "oci-vault";
  tenant: string;
  keyId: string;
  keyVersionId: string;
  ciphertext: string;
  createdAt: string;
}

/** The associated data binding a wrapped DEK to its tenant. */
export const associatedDataFor = (tenant: TenantId): Record<string, string> => ({ tenant, v: "1" });

export interface KmsClient {
  encrypt(plain: Buffer, aad: Record<string, string>, signal?: AbortSignal): Promise<{ ciphertext: string; keyId: string; keyVersionId: string }>;
  decrypt(ciphertext: string, keyId: string, aad: Record<string, string>, signal?: AbortSignal): Promise<Buffer>;
}

/** The OCI Vault crypto-endpoint client (signed REST over fetch). */
export function ociKmsClient(opts: { endpoint: string; keyId: string; credential: CredentialSource; fetchImpl?: FetchLike }): KmsClient {
  const base = opts.endpoint.replace(/\/+$/, "");
  const f: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const call = async (op: "encrypt" | "decrypt", payload: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> => {
    const cred = await opts.credential(signal, f);
    const url = `${base}/20180608/${op}`;
    const body = JSON.stringify(payload);
    const headers = signRequest({ method: "POST", url, body }, cred);
    let r: Awaited<ReturnType<FetchLike>>;
    try {
      // Never follow a redirect: a followed 307 would re-POST the plaintext DEK (Encrypt) to the Location host.
      r = await f(url, { method: "POST", headers, body, signal, redirect: "manual" });
    } catch (e) {
      if (signal?.aborted) throw new KmsError("KMS_TIMEOUT", "the KMS call was aborted at the prime deadline");
      throw new KmsError("KMS_NETWORK", `the KMS ${op} call failed (${(e as Error)?.name ?? "error"})`);
    }
    // A 3xx (unfollowed) lands here too: KMS_HTTP_301 / 302 / 307 / 308.
    if (!r.ok) throw new KmsError(`KMS_HTTP_${r.status}`, `the KMS ${op} call answered ${r.status}`);
    return JSON.parse(await r.text()) as Record<string, unknown>;
  };
  return {
    async encrypt(plain, aad, signal) {
      const res = await call("encrypt", { keyId: opts.keyId, plaintext: plain.toString("base64"), associatedData: aad }, signal);
      const { ciphertext, keyId, keyVersionId } = res;
      if (typeof ciphertext !== "string" || typeof keyVersionId !== "string") throw new KmsError("KMS_BAD_RESPONSE", "the KMS encrypt answer has no ciphertext");
      return { ciphertext, keyId: typeof keyId === "string" ? keyId : opts.keyId, keyVersionId };
    },
    async decrypt(ciphertext, keyId, aad, signal) {
      const res = await call("decrypt", { keyId, ciphertext, associatedData: aad }, signal);
      if (typeof res.plaintext !== "string") throw new KmsError("KMS_BAD_RESPONSE", "the KMS decrypt answer has no plaintext");
      return Buffer.from(res.plaintext, "base64");
    },
  };
}

/** The production client from the environment. Throws KMS_NOT_CONFIGURED when the endpoint or key is absent. */
export function kmsClientFromEnv(env: Record<string, string | undefined> = process.env): KmsClient {
  const endpoint = env.VYUHA_OCI_KMS_CRYPTO_ENDPOINT?.trim();
  const keyId = env.VYUHA_OCI_KMS_KEY_ID?.trim();
  if (!endpoint || !keyId) throw new KmsError("KMS_NOT_CONFIGURED", "VYUHA_OCI_KMS_CRYPTO_ENDPOINT and VYUHA_OCI_KMS_KEY_ID are required");
  const auth = env.VYUHA_OCI_AUTH ?? "instance-principal";
  let credential: CredentialSource;
  if (auth === "api-key") {
    credential = apiKeyCredential({
      tenancy: env.VYUHA_OCI_TENANCY ?? "",
      user: env.VYUHA_OCI_USER ?? "",
      fingerprint: env.VYUHA_OCI_FINGERPRINT ?? "",
      privateKeyFile: env.VYUHA_OCI_API_KEY_FILE,
    });
  } else if (auth === "instance-principal") {
    credential = instancePrincipalCredential({ region: env.VYUHA_OCI_REGION ?? "" });
  } else {
    throw new KmsError("KMS_NOT_CONFIGURED", `VYUHA_OCI_AUTH must be "instance-principal" or "api-key"`);
  }
  return ociKmsClient({ endpoint, keyId, credential });
}

// ── The prime cache (process state, keyed by tenant) ──────────────────────────────────────────────────────
type Primed = { dek: Buffer; keyVersionId: string; primedAt: number };
type Failure = { at: number; code: string };
const g = globalThis as unknown as {
  __vyuhaKmsPrimes?: Map<TenantId, Primed>;
  __vyuhaKmsFailures?: Map<TenantId, Failure>;
  __vyuhaKmsInflight?: Map<TenantId, Promise<PrimeResult>>;
  __vyuhaKmsGen?: { next: number; byTenant: Map<TenantId, number> };
};
const primes = (): Map<TenantId, Primed> => (g.__vyuhaKmsPrimes ??= new Map());
const failures = (): Map<TenantId, Failure> => (g.__vyuhaKmsFailures ??= new Map());
const inflight = (): Map<TenantId, Promise<PrimeResult>> => (g.__vyuhaKmsInflight ??= new Map());
/**
 * The per-tenant GENERATION (W3a fix round): forgetPrimed(t) moves t to a fresh value from ONE process-wide
 * counter (values never repeat), and a prime that started under an older generation neither caches its DEK nor
 * records a failure nor writes a key file — a purge that runs while a prime is in flight (the prime runs before
 * the lease, tenant-context.ts) cannot be undone by that prime. 0 = never forgotten.
 */
const gens = () => (g.__vyuhaKmsGen ??= { next: 0, byTenant: new Map() });
const generationOf = (t: TenantId): number => gens().byTenant.get(t) ?? 0;

/** LRU set: re-inserting moves the key to the end; the oldest key goes when the bound is passed. */
function lruSet<V>(m: Map<TenantId, V>, k: TenantId, v: V): void {
  m.delete(k);
  m.set(k, v);
  while (m.size > PRIME_CACHE_MAX) m.delete(m.keys().next().value as TenantId);
}

/** Drop every cached key / prime result for `t` (D101 purge, re-wrap eviction). */
export function forgetPrimed(t: TenantId): void {
  lruSet(gens().byTenant, t, ++gens().next);
  primes().get(t)?.dek.fill(0);
  primes().delete(t);
  failures().delete(t);
  inflight().delete(t);
}

/** Test seam: forget every tenant. */
export function __resetKmsCacheForTests(): void {
  for (const t of [...primes().keys()]) forgetPrimed(t);
  failures().clear();
  inflight().clear();
}

export type PrimeResult = "cached" | "failure-cached" | "no-key-file" | "primed" | "minted";

export interface PrimeDeps {
  kms?: KmsClient;
  now?: () => number;
  timeoutMs?: number;
}

function validateKeyFile(x: unknown, tenant: TenantId): OciKeyFile {
  const f = (x ?? {}) as Partial<OciKeyFile>;
  if (f.vyuhaTenantVault !== true || f.provider !== "oci-vault") throw new KmsError("KEY_FILE_INVALID", "not an OCI Vault tenant key file");
  if (f.v !== KEY_FILE_VERSION) throw new KmsError("KEY_FILE_INVALID", `unsupported tenant key file version ${String(f.v)}`);
  if (f.tenant !== tenant) throw new KmsError("KEY_FILE_INVALID", "the key file belongs to another tenant");
  for (const k of ["keyId", "keyVersionId", "ciphertext"] as const) {
    if (typeof f[k] !== "string" || !f[k]) throw new KmsError("KEY_FILE_INVALID", "the key file is incomplete");
  }
  return f as OciKeyFile;
}

async function openExisting(keyFile: string, tenant: TenantId, kms: KmsClient, signal: AbortSignal): Promise<Primed & { file: OciKeyFile }> {
  const file = validateKeyFile(JSON.parse(fs.readFileSync(keyFile, "utf8")), tenant);
  const dek = await kms.decrypt(file.ciphertext, file.keyId, associatedDataFor(tenant), signal);
  if (dek.length !== 32) throw new KmsError("KEY_FILE_INVALID", "the unwrapped key has the wrong length");
  return { dek, keyVersionId: file.keyVersionId, primedAt: 0, file };
}

/** Wrap a fresh DEK and write it with "wx"; on EEXIST the other writer won — open theirs. */
async function mint(keyFile: string, tenant: TenantId, kms: KmsClient, signal: AbortSignal, stale: () => boolean): Promise<{ dek: Buffer; keyVersionId: string; minted: boolean }> {
  const dek = randomBytes(32);
  const wrapped = await kms.encrypt(dek, associatedDataFor(tenant), signal);
  // A purge forgot this tenant while the Encrypt was out: writing now would re-create the deleted book dir.
  if (stale()) {
    dek.fill(0);
    throw new KmsError("KMS_PRIME_SUPERSEDED", "the tenant was forgotten while its key was being minted");
  }
  const file: OciKeyFile = {
    vyuhaTenantVault: true, v: KEY_FILE_VERSION, provider: "oci-vault", tenant,
    keyId: wrapped.keyId, keyVersionId: wrapped.keyVersionId, ciphertext: wrapped.ciphertext, createdAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  try {
    // `wx`: two first saves of one tenant racing to mint must not each keep a different DEK.
    fs.writeFileSync(keyFile, JSON.stringify(file), { mode: 0o600, flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    dek.fill(0);
    const theirs = await openExisting(keyFile, tenant, kms, signal);
    return { dek: theirs.dek, keyVersionId: theirs.keyVersionId, minted: false };
  }
  return { dek, keyVersionId: wrapped.keyVersionId, minted: true };
}

/** Run `work` under ONE deadline; the signal aborts every fetch inside it. */
async function withDeadline<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ac.abort();
      reject(new KmsError("KMS_TIMEOUT", `the KMS prime exceeded ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([work(ac.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Prime `tenant`'s DEK into the process cache. Throws (KmsError / fs error) on failure, after recording it
 * for PRIME_FAILURE_TTL_MS; lib/platform/primers.ts catches and logs. Never logs or returns a key byte.
 */
export async function primeTenantKek(tenant: TenantId, keyFile: string, opts: { mint?: boolean } = {}, deps: PrimeDeps = {}): Promise<PrimeResult> {
  const now = deps.now ?? Date.now;
  const hit = primes().get(tenant);
  if (hit) {
    lruSet(primes(), tenant, hit);
    return "cached";
  }
  const failed = failures().get(tenant);
  if (failed && now() - failed.at < PRIME_FAILURE_TTL_MS) return "failure-cached";
  const exists = fs.existsSync(keyFile);
  if (!exists && !opts.mint) return "no-key-file";
  // Read-primes of one tenant share one KMS call; a mint never joins a read (it would be swallowed).
  if (exists) {
    const running = inflight().get(tenant);
    if (running) return running;
  }
  const gen = generationOf(tenant); // captured synchronously, before the first await
  const stale = () => generationOf(tenant) !== gen;
  const run = (async (): Promise<PrimeResult> => {
    const timeoutMs = Math.min(deps.timeoutMs ?? KMS_TIMEOUT_MS, KMS_TIMEOUT_MS);
    try {
      const kms = deps.kms ?? kmsClientFromEnv();
      const got = await withDeadline(timeoutMs, async (signal) => {
        if (exists) return { ...(await openExisting(keyFile, tenant, kms, signal)), minted: false };
        return mint(keyFile, tenant, kms, signal, stale);
      });
      if (stale()) {
        // forgetPrimed(t) ran while this prime was out (a D101 purge, a re-wrap): never re-cache the old book's DEK.
        got.dek.fill(0);
        throw new KmsError("KMS_PRIME_SUPERSEDED", "the tenant was forgotten while its key was being primed");
      }
      lruSet(primes(), tenant, { dek: got.dek, keyVersionId: got.keyVersionId, primedAt: now() });
      failures().delete(tenant);
      return got.minted ? "minted" : "primed";
    } catch (e) {
      // A superseded prime records no failure either: it would shut the re-joined tenant out for 60 s.
      if (!stale()) lruSet(failures(), tenant, { at: now(), code: errorCode(e) });
      throw e;
    }
  })();
  if (exists) {
    inflight().set(tenant, run);
    run.then(
      () => inflight().get(tenant) === run && inflight().delete(tenant),
      () => inflight().get(tenant) === run && inflight().delete(tenant),
    );
  }
  return run;
}

/** A loggable code for any prime error — never its message (which could quote a response). */
export function errorCode(e: unknown): string {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === "string" && /^[A-Z0-9_]{2,40}$/.test(c) ? c : "KMS_PRIME_ERROR";
}

/** The keyVersionId the cached DEK was wrapped under (ops / tests); null when not primed. */
export function primedKeyVersion(t: TenantId): string | null {
  return primes().get(t)?.keyVersionId ?? null;
}

export const ociVaultKekPort: KekPort = {
  kind: "oci-vault",
  openDek(tenant): OpenedDek {
    const hit = primes().get(tenant);
    if (!hit) {
      const f = failures().get(tenant);
      throw new KekNotPrimedError(`the tenant key is not primed from the host KMS${f ? ` (last prime failed: ${f.code})` : ""}`);
    }
    return { ok: true, dek: Buffer.from(hit.dek), provider: "oci-vault" };
  },
};

/**
 * Re-wrap one tenant's key file (rotation, or a host move with a different `to` client): Decrypt with
 * `from`, Encrypt the SAME DEK with `to` (its current key version), atomic replace (temp file + rename),
 * then forget the cached entry. The DEK does not change, so every secret stays readable.
 */
export async function rewrapKeyFile(tenant: TenantId, keyFile: string, from: KmsClient, to: KmsClient): Promise<{ from: string; to: string }> {
  const ac = new AbortController();
  const old = await openExisting(keyFile, tenant, from, ac.signal);
  const wrapped = await to.encrypt(old.dek, associatedDataFor(tenant), ac.signal);
  old.dek.fill(0);
  const next: OciKeyFile = { ...old.file, keyId: wrapped.keyId, keyVersionId: wrapped.keyVersionId, ciphertext: wrapped.ciphertext };
  const tmp = `${keyFile}.rewrap-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, keyFile);
  forgetPrimed(tenant);
  return { from: old.file.keyVersionId, to: wrapped.keyVersionId };
}
