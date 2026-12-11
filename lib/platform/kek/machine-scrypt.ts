import "server-only";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { VAULT_VERSION, type VaultKeyFile } from "@/lib/vault-format";
import { getMachineId } from "@/lib/machine-id.server";
import { VAULT_AAD_V1 } from "./port";

/**
 * v5.0 W2 (C-SECRETS) — the DESKTOP machine wrap: scrypt over the machine identity with a random
 * salt, moved verbatim out of lib/vault.ts (HEAD 7e9ad8c :113-123, :132-136). macOS / Linux, and
 * Windows when DPAPI fails. Weaker than DPAPI — the machine id is readable by any local process — but
 * it makes the database file useless off the machine.
 *
 * DESKTOP ONLY (registry row 14): this is the ONLY lib/platform/kek file that imports
 * `lib/machine-id.server.ts`; the web adapter (`server-kek.ts`) never reaches it.
 */

const AAD = Buffer.from(VAULT_AAD_V1);

export function wrapMachine(dek: Buffer, salt: Buffer): VaultKeyFile {
  const kek = scryptSync(getMachineId(), salt, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", kek, iv);
  cipher.setAAD(AAD);
  const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
  return {
    vyuhaVault: true, v: VAULT_VERSION, provider: "machine",
    salt: salt.toString("base64"), wrapped: wrapped.toString("base64"),
    iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"),
    createdAt: new Date().toISOString(),
  };
}

export function unwrapMachine(file: VaultKeyFile): Buffer {
  const salt = Buffer.from(file.salt, "base64");
  const wrapped = Buffer.from(file.wrapped, "base64");
  const kek = scryptSync(getMachineId(), salt, 32);
  const decipher = createDecipheriv("aes-256-gcm", kek, Buffer.from(file.iv!, "base64"));
  decipher.setAAD(AAD);
  decipher.setAuthTag(Buffer.from(file.tag!, "base64"));
  return Buffer.concat([decipher.update(wrapped), decipher.final()]);
}
