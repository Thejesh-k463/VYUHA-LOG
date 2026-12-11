import "server-only";
import { execFileSync } from "node:child_process";
import { VAULT_VERSION, type VaultKeyFile } from "@/lib/vault-format";

/**
 * v5.0 W2 (C-SECRETS) — the DESKTOP Windows wrap: DPAPI (CurrentUser), moved verbatim out of
 * lib/vault.ts (HEAD 7e9ad8c :72-92, :100-107, :129-131). The OS binds the wrap to this user's
 * profile — another user, or the file copied to another machine, cannot unwrap. Invoked through
 * PowerShell so no native npm module is needed. Desktop only: the web edition never calls it.
 */

export function dpapiRun(op: "Protect" | "Unprotect", data: Buffer, entropy: Buffer): Buffer {
  // The blobs travel as base64 in ENVIRONMENT VARIABLES, not in the command
  // string — nothing user-controlled is interpolated into the script, so
  // there is nothing to inject into. (Not argv: Windows PowerShell's
  // `-Command` glues every following token into the command line rather than
  // populating $args — measured, it was how the first version silently fell
  // back to the machine wrap on every Windows box.)
  const script = [
    "Add-Type -AssemblyName System.Security;",
    "$d=[Convert]::FromBase64String($env:VYUHA_DPAPI_DATA);",
    "$e=[Convert]::FromBase64String($env:VYUHA_DPAPI_ENTROPY);",
    `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${op}($d,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser))`,
  ].join(" ");
  const out = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
    timeout: 15_000,
    windowsHide: true,
    encoding: "utf8",
    env: { ...process.env, VYUHA_DPAPI_DATA: data.toString("base64"), VYUHA_DPAPI_ENTROPY: entropy.toString("base64") },
  });
  return Buffer.from(out.trim(), "base64");
}

/** Wrap `dek` with DPAPI, `salt` as the extra entropy. Throws when PowerShell / DPAPI is unavailable. */
export function wrapDpapi(dek: Buffer, salt: Buffer): VaultKeyFile {
  const wrapped = dpapiRun("Protect", dek, salt);
  return {
    vyuhaVault: true, v: VAULT_VERSION, provider: "dpapi",
    salt: salt.toString("base64"), wrapped: wrapped.toString("base64"),
    createdAt: new Date().toISOString(),
  };
}

export function unwrapDpapi(file: VaultKeyFile): Buffer {
  return dpapiRun("Unprotect", Buffer.from(file.wrapped, "base64"), Buffer.from(file.salt, "base64"));
}
