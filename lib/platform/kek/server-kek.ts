import "server-only";
import fs from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import type { TenantId } from "@/lib/platform/storage/port";
import type { KekPort, OpenedDek } from "./port";

/**
 * v5.0 W2 (C-SECRETS) — the WEB KEK adapter (design R1 §4 row 3; PLATFORM D99).
 *
 * Each tenant has its OWN 32-byte DEK, stored at `dirs(t).vaultKey` (the tenant's own dir), WRAPPED
 * with AES-256-GCM under a per-tenant KEK:
 *
 *     tenantKek = HKDF-SHA256(serverKek, salt = random per file, info = "vyuha-tenant-kek-v1:<tenant>")
 *     AAD       = "vyuha-tenant-vault-v1:<tenant>"
 *
 * so a tenant's key file copied into another tenant's dir does not open (the derivation AND the AAD
 * name the tenant), and the server KEK itself never wraps anything directly.
 *
 * The server KEK is read from VYUHA_SERVER_KEK (exactly 32 bytes: 64 hex chars or base64) at CALL
 * time — never cached here. Absent or malformed → FAIL CLOSED: `openDek` throws before touching the
 * disk, so no DEK is minted, nothing unwrapped is ever written, and there is no fallback to a machine
 * key (this module does not import `lib/machine-id.server.ts`, and its import graph never reaches it —
 * tests/secrets-port.test.ts walks it).
 *
 * D99 says the per-tenant KEK comes from the host's KMS (OCI Vault first). W3a wired the KMS
 * (lib/platform/kek/oci-vault.ts); this env key is the dev/test stand-in only (VYUHA_KEK_SOURCE=env-dev-standin,
 * refused under NODE_ENV=production); `kekId` records which server key wrapped a file so a rotation
 * can find the files it must re-wrap.
 */

export const SERVER_KEK_ENV = "VYUHA_SERVER_KEK";
/** D99 gate: the env key works only when a run declares itself the dev / test stand-in. */
export const KEK_SOURCE_ENV = "VYUHA_KEK_SOURCE";
export const KEK_SOURCE_DEV = "env-dev-standin";

const TENANT_FILE_VERSION = 1;

/** The web key file. A different shape from the desktop `VaultKeyFile`, so neither is ever misread as the other. */
export interface TenantKeyFile {
  vyuhaTenantVault: true;
  v: number;
  provider: "server-kek";
  tenant: string;
  /** sha256 fingerprint (16 hex) of the server KEK that wrapped this file — not secret, not the key. */
  kekId: string;
  salt: string; // base64, the HKDF salt
  iv: string; // base64
  wrapped: string; // base64
  tag: string; // base64
  createdAt: string;
}

export class ServerKekMissingError extends Error {
  readonly code = "SERVER_KEK_MISSING" as const;
}

/** Parse the server KEK from the environment. Throws ServerKekMissingError unless it is exactly 32 bytes. */
export function readServerKek(env: Record<string, string | undefined> = process.env): Buffer {
  // PLATFORM D99 (owner, 2026-10-04, PLATFORM/DECISIONS.md:275-276, verbatim): "Confirm": per-tenant KEK from the host's KMS (OCI Vault first, re-pointed on a host move), DPAPI on Windows desktop, a gate scan blocks secrets in the tree. Rejected: app-level master key.
  // An env-held server key IS an app-level master key, so it is refused unless a dev / test run names
  // itself the stand-in. Production web uses the host KMS adapter (OCI Vault, lib/platform/kek/oci-vault.ts,
  // VYUHA_KEK_SOURCE=oci-vault — built in W3a D-KMS); lib/vault.ts never routes that source here.
  if (env[KEK_SOURCE_ENV] !== KEK_SOURCE_DEV) {
    throw new ServerKekMissingError(
      `D99: the web vault needs the host KMS (OCI Vault) adapter (${KEK_SOURCE_ENV}=oci-vault) — an env server key is refused unless ${KEK_SOURCE_ENV}=${KEK_SOURCE_DEV} (dev / test only)`,
    );
  }
  // The stand-in is dev / test ONLY: config alone must not switch it on in production (`next start` and the
  // standalone server set NODE_ENV=production).
  if (env.NODE_ENV === "production") {
    throw new ServerKekMissingError(
      `D99: the env server-key stand-in (${KEK_SOURCE_ENV}=${KEK_SOURCE_DEV}) is refused when NODE_ENV=production — production needs the host KMS adapter`,
    );
  }
  const raw = env[SERVER_KEK_ENV]?.trim();
  if (!raw) throw new ServerKekMissingError(`${SERVER_KEK_ENV} is not set — the web vault fails closed without a server key`);
  let key: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) key = Buffer.from(raw, "hex");
  else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) key = Buffer.from(raw, "base64");
  if (!key || key.length !== 32) {
    throw new ServerKekMissingError(`${SERVER_KEK_ENV} must be exactly 32 bytes (64 hex characters or base64)`);
  }
  return key;
}

export function kekIdOf(kek: Buffer): string {
  return createHash("sha256").update("vyuha-server-kek-id:").update(kek).digest("hex").slice(0, 16);
}

const tenantKek = (kek: Buffer, tenant: TenantId, salt: Buffer): Buffer =>
  Buffer.from(hkdfSync("sha256", kek, salt, `vyuha-tenant-kek-v1:${tenant}`, 32));

const aadFor = (tenant: TenantId): Buffer => Buffer.from(`vyuha-tenant-vault-v1:${tenant}`);

export function wrapTenantDek(dek: Buffer, tenant: TenantId, kek: Buffer): TenantKeyFile {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", tenantKek(kek, tenant, salt), iv);
  cipher.setAAD(aadFor(tenant));
  const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
  return {
    vyuhaTenantVault: true, v: TENANT_FILE_VERSION, provider: "server-kek", tenant, kekId: kekIdOf(kek),
    salt: salt.toString("base64"), iv: iv.toString("base64"), wrapped: wrapped.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"), createdAt: new Date().toISOString(),
  };
}

export function validateTenantKeyFile(x: unknown, tenant: TenantId): { ok: true; file: TenantKeyFile } | { ok: false; error: string } {
  if (!x || typeof x !== "object") return { ok: false, error: "Not a vault key file." };
  const f = x as Partial<TenantKeyFile>;
  if (f.vyuhaTenantVault !== true || f.provider !== "server-kek") {
    // A desktop vault.key (DPAPI / machine wrap) is refused outright on web, never unwrapped.
    return { ok: false, error: "Not a web-edition tenant vault key file." };
  }
  if (typeof f.v !== "number" || f.v < 1) return { ok: false, error: "The vault file has no version." };
  if (f.v > TENANT_FILE_VERSION) return { ok: false, error: `Written by a newer Vyuha (tenant vault v${f.v}; this build reads v${TENANT_FILE_VERSION}).` };
  if (f.tenant !== tenant) return { ok: false, error: "The vault key file belongs to another tenant." };
  for (const k of ["kekId", "salt", "iv", "wrapped", "tag"] as const) {
    if (typeof f[k] !== "string" || !f[k]) return { ok: false, error: "The vault file is incomplete." };
  }
  return { ok: true, file: f as TenantKeyFile };
}

export function unwrapTenantDek(file: TenantKeyFile, tenant: TenantId, kek: Buffer): Buffer {
  const salt = Buffer.from(file.salt, "base64");
  const decipher = createDecipheriv("aes-256-gcm", tenantKek(kek, tenant, salt), Buffer.from(file.iv, "base64"));
  decipher.setAAD(aadFor(tenant));
  decipher.setAuthTag(Buffer.from(file.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(file.wrapped, "base64")), decipher.final()]);
}

function openExisting(keyFile: string, tenant: TenantId, kek: Buffer): OpenedDek {
  const check = validateTenantKeyFile(JSON.parse(fs.readFileSync(keyFile, "utf8")), tenant);
  if (!check.ok) return { ok: false, reason: check.error };
  if (check.file.kekId !== kekIdOf(kek)) {
    return { ok: false, reason: "the tenant vault key was wrapped by a different server key" };
  }
  return { ok: true, dek: unwrapTenantDek(check.file, tenant, kek), provider: "server-kek" };
}

export const serverKekPort: KekPort = {
  kind: "server-kek",
  openDek(tenant, keyFile) {
    // FIRST, before any fs call: no server KEK → throw. Nothing is minted, nothing is written.
    const kek = readServerKek();
    if (fs.existsSync(keyFile)) return openExisting(keyFile, tenant, kek);
    const dek = randomBytes(32);
    const file = wrapTenantDek(dek, tenant, kek);
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    try {
      // `wx`: two first requests of one tenant racing to mint must not each write a different DEK.
      fs.writeFileSync(keyFile, JSON.stringify(file), { mode: 0o600, flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return openExisting(keyFile, tenant, kek);
      throw e;
    }
    return { ok: true, dek, provider: "server-kek" };
  },
};
