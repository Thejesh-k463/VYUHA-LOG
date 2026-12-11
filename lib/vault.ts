import "server-only";
import fs from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";
import { db, tenantDirs } from "@/lib/db";
import { settings, brokerConnections } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  isVaultCiphertext,
  parseVaultString,
  formatVaultString,
  validateVaultKeyFile,
  type SecretRead,
  type VaultKeyFile,
} from "./vault-format";
import { edition } from "@/lib/platform/edition";
import { currentTenant, type TenantId } from "@/lib/platform/storage/tenant-context";
import { VAULT_AAD_V1, type KekPort, type OpenedDek, type SecretsProvider } from "@/lib/platform/kek/port";
import { wrapDpapi, unwrapDpapi } from "@/lib/platform/kek/dpapi";
import { wrapMachine, unwrapMachine } from "@/lib/platform/kek/machine-scrypt";
import { serverKekPort, KEK_SOURCE_ENV, KEK_SOURCE_DEV } from "@/lib/platform/kek/server-kek";
import { ociVaultKekPort } from "@/lib/platform/kek/oci-vault";

/**
 * SECRETS AT REST — envelope encryption for the credentials this app holds.
 *
 * ── The scheme ──────────────────────────────────────────────────────────────
 *
 * One random 32-byte data-encryption key (DEK) encrypts every secret with
 * AES-256-GCM. The DEK itself never touches the database: it lives WRAPPED in
 * `vault.key` beside the DB file, and how it is wrapped depends on what the
 * machine offers:
 *
 *   - **Windows: DPAPI (CurrentUser).** The OS binds the wrap to this user's
 *     profile — another user, or the file copied to another machine, cannot
 *     unwrap. Invoked through PowerShell so no native npm module is needed
 *     (this repo's lockfile rules make "no new dependency" a design input,
 *     and machine-id.server.ts set the precedent of shelling out to the OS).
 *   - **macOS / Linux / DPAPI failure: scrypt over the machine identity**
 *     (lib/machine-id.server.ts) with a random salt. Weaker than DPAPI — the
 *     machine id is readable by any local process — but it still makes the
 *     database file USELESS OFF THE MACHINE, which is the attack this vault
 *     exists to stop: a copied .sqlite, a shared backup, a synced drive.
 *
 * ── What this deliberately does NOT claim ───────────────────────────────────
 *
 * No design running as the user defends secrets from other code running as
 * the same user — the OS keychain included. The claim here is narrower and
 * honest: secrets at rest are bound to this machine and user, so the database
 * alone carries nothing usable. Stronger custody (the Tauri shell brokering
 * an OS keychain over IPC) is a recorded upgrade path, not a silent promise.
 *
 * ── Failure posture ─────────────────────────────────────────────────────────
 *
 * An unreadable vault (new machine, moved profile, tampered file) NEVER
 * throws into a caller. Reads come back `{ ok: false, reason }`; the licence
 * simply reads as unlicensed with the reason shown, and a broker pull says
 * "re-enter the credential". Losing the decryption key must cost the user a
 * re-paste, never a crash and never their journal.
 *
 * ── v5.0 W2 (C-SECRETS): the KEK port ───────────────────────────────────────
 *
 * The wrap above is now an adapter behind `lib/platform/kek/port.ts`, chosen by EDITION:
 * desktop = DPAPI / machine-scrypt, byte-identical to v4.x (`desktopKek` below); web = a DEK per
 * TENANT in that tenant's own dir, wrapped by the host KMS in production (`oci-vault.ts`, v5.0 W3a
 * D-KMS: OCI Vault, primed asynchronously by lib/platform/primers.ts) or by the env stand-in
 * `server-kek.ts` in dev / test only (refused under NODE_ENV=production) — `webKekPort()` below picks
 * by VYUHA_KEK_SOURCE and fails closed on anything else. The DEK cache is keyed by tenant and the sweep
 * runs once per tenant per process — one process serves many books on web (design R1 §4 rows 3 / 3b).
 */

// ---------------------------------------------------------------------------
// DEK lifecycle
// ---------------------------------------------------------------------------

type DekState =
  | { state: "ok"; dek: Buffer; provider: SecretsProvider }
  | { state: "unreadable"; reason: string };

// Cached across dev hot-reloads, like the DB connection — and KEYED BY TENANT (R1 §4 row 3): one web
// process serves many books, each with its own DEK. Desktop has the one tenant "default".
// `__vyuhaVaultSwept` (W3a fix round): the tenants whose book this process has swept — on the SAME slot so
// lib/platform/primers.ts forgetTenantKek(t) can clear t's flag at a D101 purge (a re-joined book is swept again).
const globalForVault = globalThis as unknown as { __vyuhaVaultDeks?: Map<TenantId, DekState>; __vyuhaVaultSwept?: Set<TenantId> };
const dekCache = (): Map<TenantId, DekState> => (globalForVault.__vyuhaVaultDeks ??= new Map());

const AAD = Buffer.from(VAULT_AAD_V1);

function wrapDek(dek: Buffer): VaultKeyFile {
  const salt = randomBytes(16);
  // VYUHA_VAULT_PROVIDER=machine forces the KDF wrap — the test suite uses it
  // so every run exercises the same provider on every OS (a DPAPI round-trip
  // shells out to PowerShell per call, and CI has no DPAPI at all). One
  // win32-only test covers the DPAPI path explicitly.
  if (process.platform === "win32" && process.env.VYUHA_VAULT_PROVIDER !== "machine") {
    try {
      return wrapDpapi(dek, salt);
    } catch {
      // PowerShell constrained/missing — the machine wrap below still holds
      // the off-machine guarantee, which is the load-bearing one.
    }
  }
  return wrapMachine(dek, salt);
}

function unwrapDek(file: VaultKeyFile): Buffer {
  if (file.provider === "dpapi") return unwrapDpapi(file);
  return unwrapMachine(file);
}

/** The DESKTOP adapter: today's vault.key handling, unchanged (v2.99.80 → v4.9.0). */
const desktopKek: KekPort = {
  kind: "desktop",
  openDek(_tenant, keyFile): OpenedDek {
    if (fs.existsSync(keyFile)) {
      const parsed = JSON.parse(fs.readFileSync(keyFile, "utf8")) as VaultKeyFile;
      const check = validateVaultKeyFile(parsed);
      if (!check.ok) return { ok: false, reason: check.error! };
      return { ok: true, dek: unwrapDek(parsed), provider: parsed.provider };
    }
    // First run: mint the DEK. 0o600 where the OS honours modes; Windows
    // ACLs already scope %APPDATA% to the user.
    const dek = randomBytes(32);
    const file = wrapDek(dek);
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, JSON.stringify(file), { mode: 0o600 });
    return { ok: true, dek, provider: file.provider };
  },
};

/**
 * Web never reaches the desktop adapter — no machine key, no DPAPI, whatever VYUHA_VAULT_PROVIDER says.
 * v5.0 W3a (D-KMS, R2 §3.2): on web VYUHA_KEK_SOURCE picks the adapter — `oci-vault` (production: the DEK
 * primed from OCI Vault by lib/platform/primers.ts) or `env-dev-standin` (dev / test; server-kek.ts refuses
 * it under NODE_ENV=production). Anything else throws here, at first use, inside loadDek's try → secrets
 * unreadable, journal open. Production web therefore has exactly one possible adapter.
 */
function webKekPort(): KekPort {
  const source = process.env[KEK_SOURCE_ENV];
  if (source === "oci-vault") return ociVaultKekPort;
  if (source === KEK_SOURCE_DEV) return serverKekPort;
  throw new Error(`D99: ${KEK_SOURCE_ENV} must be "oci-vault" (or "${KEK_SOURCE_DEV}" in dev / test) on the web edition`);
}
const kekPort = (): KekPort => (edition() === "web" ? webKekPort() : desktopKek);

function loadDek(): DekState {
  // Outside the try: no tenant in scope is a programming error (TENANT_MISSING), never a cached "unreadable".
  const tenant = currentTenant();
  const cache = dekCache();
  const hit = cache.get(tenant);
  if (hit) return hit;

  let state: DekState;
  try {
    const port = kekPort();
    const opened = port.openDek(tenant, tenantDirs().vaultKey);
    // oci-vault: the adapter's own prime cache IS the DEK cache (LRU-bounded, dropped by forgetTenantKek and
    // the re-wrap) — a second copy here would outlive a purge. It only ever answers ok or throws.
    if (port.kind === "oci-vault" && opened.ok) return { state: "ok", dek: opened.dek, provider: opened.provider };
    if (!opened.ok) {
      state = { state: "unreadable", reason: opened.reason };
    } else {
      if (opened.dek.length !== 32) throw new Error("unwrapped key has the wrong length");
      state = { state: "ok", dek: opened.dek, provider: opened.provider };
    }
  } catch (e) {
    state = {
      state: "unreadable",
      reason: `the vault key cannot be opened on this machine (${e instanceof Error ? e.message.split("\n")[0] : "unknown error"})`,
    };
    // WEB: a THROWN error (a transient fs error, the server key not yet provisioned) is never cached —
    // the next call retries, so one bad moment does not lock a tenant out until the process restarts.
    // Desktop keeps v4.x's cache-until-reset (a failed DPAPI unwrap would otherwise spawn PowerShell per read).
    if (edition() === "web") return state;
  }

  cache.set(tenant, state);
  return state;
}

/** Test seam — forces the next call to re-open vault.key (every tenant's). */
export function resetVaultCache(): void {
  globalForVault.__vyuhaVaultDeks?.clear();
}

export function vaultStatus(): { ok: boolean; provider?: SecretsProvider; reason?: string } {
  const s = loadDek();
  return s.state === "ok" ? { ok: true, provider: s.provider } : { ok: false, reason: s.reason };
}

// ---------------------------------------------------------------------------
// Secret encrypt / read
// ---------------------------------------------------------------------------

/**
 * Encrypt a secret for storage. Throws only when the vault is unreadable —
 * callers writing a NEW secret should surface that, because storing plaintext
 * beside a broken vault would silently downgrade the guarantee.
 */
export function encryptSecret(plain: string): string {
  const s = loadDek();
  if (s.state !== "ok") throw new Error(`Cannot store the secret: ${s.reason}.`);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", s.dek, iv);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return formatVaultString(iv.toString("base64url"), ct.toString("base64url"), cipher.getAuthTag().toString("base64url"));
}

/**
 * Read a stored secret that may be ciphertext OR pre-vault plaintext.
 * Never throws: an unreadable value comes back as `{ ok: false, reason }`.
 */
export function readSecret(stored: string | null | undefined): SecretRead {
  if (stored == null || stored === "") return { ok: true, value: "", wasPlaintext: true };
  if (!isVaultCiphertext(stored)) return { ok: true, value: stored, wasPlaintext: true };

  const parsed = parseVaultString(stored);
  if (!parsed) return { ok: false, reason: "the stored secret is malformed" };
  const s = loadDek();
  if (s.state !== "ok") return { ok: false, reason: s.reason };
  try {
    const decipher = createDecipheriv("aes-256-gcm", s.dek, Buffer.from(parsed.iv, "base64url"));
    decipher.setAAD(AAD);
    decipher.setAuthTag(Buffer.from(parsed.tag, "base64url"));
    const value = Buffer.concat([decipher.update(Buffer.from(parsed.ciphertext, "base64url")), decipher.final()]).toString("utf8");
    return { ok: true, value, wasPlaintext: false };
  } catch {
    return { ok: false, reason: "the stored secret does not decrypt with this machine's vault key" };
  }
}

/** Constant-time equality for two secrets already in memory. */
export function secretsEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// ---------------------------------------------------------------------------
// The plaintext sweep
// ---------------------------------------------------------------------------

// The tenants whose book this process has swept (R1 §4 row 3b): once per TENANT per process —
// a process-wide flag let A's sweep stand in for B's, leaving B's plaintext unswept. A globalThis slot (not a
// module Set) so forgetTenantKek reaches it: a module-local set outlived a purge, and a re-joined tenant's new
// book skipped the sweep until the process restarted.
const sweptTenants = (): Set<TenantId> => (globalForVault.__vyuhaVaultSwept ??= new Set());

/**
 * Upgrade any pre-vault PLAINTEXT secret to ciphertext, in place.
 *
 * Lazy (first entitlement/broker read) rather than a SQL migration, because
 * SQLite cannot run the crypto: encryption is an application-layer act, and a
 * migration file claiming to have done it would be a lie in the journal.
 * Idempotent, once per tenant per process, and best-effort — a broken vault skips the
 * sweep (there is nothing safe to encrypt WITH) rather than failing reads.
 */
export function sweepPlaintextSecrets(): void {
  const tenant = currentTenant();
  if (sweptTenants().has(tenant)) return;
  // Desktop: marked before the attempt, once per process, exactly as v4.x. Web: marked only after the
  // sweep RAN to the end, so an unreadable vault or a failed write is retried on the next call.
  const web = edition() === "web";
  if (!web) sweptTenants().add(tenant);
  if (loadDek().state !== "ok") return;

  try {
    const s = db.select({ id: settings.id, licenseKey: settings.licenseKey }).from(settings).get();
    if (s?.licenseKey && !isVaultCiphertext(s.licenseKey)) {
      db.update(settings).set({ licenseKey: encryptSecret(s.licenseKey) }).where(eq(settings.id, s.id)).run();
    }
    for (const row of db.select().from(brokerConnections).all()) {
      const needsKey = !!row.apiKey && !isVaultCiphertext(row.apiKey);
      const needsToken = !!row.accessToken && !isVaultCiphertext(row.accessToken);
      if (!needsKey && !needsToken) continue;
      db.update(brokerConnections)
        .set({
          ...(needsKey ? { apiKey: encryptSecret(row.apiKey) } : {}),
          ...(needsToken ? { accessToken: encryptSecret(row.accessToken) } : {}),
        })
        .where(eq(brokerConnections.id, row.id))
        .run();
    }
    if (web) sweptTenants().add(tenant);
  } catch {
    // Best-effort by design: the values are still readable as plaintext and
    // the next process start retries. Failing a READ over an upgrade write
    // would invert the priorities.
  }
}

/** Test seam. */
export function resetSweepFlag(): void {
  sweptTenants().clear();
}
