import crypto, { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTempDb, type TempDb } from "./helpers/temp-db";

/**
 * v5.0 W2 (lane C-SECRETS) — the KEK port (lib/platform/kek/), DESKTOP edition + the pure web adapter.
 *
 *   1. Desktop byte-identity: a vault.key + ciphertext written by HEAD 7e9ad8c's code (a FROZEN copy
 *      below, and a frozen literal it produced) open with the new module, and the new module's output
 *      opens with HEAD's code. The DPAPI half runs on win32 only.
 *   2. Row 14, import-graph half: the web adapter's module closure never reaches
 *      lib/machine-id.server.ts or node:child_process (the runtime half is tests/tenant-leak-secrets.test.ts).
 *   3. The web adapter's rules in isolation: KEK parsing, tenant binding, no unwrapped DEK on disk.
 *
 * The machine id is MOCKED to a fixed fixture string — no test here reads this machine's identity.
 * ONE temp database per FILE (desktop edition); the web edition lives in tests/tenant-leak-secrets.test.ts.
 */

const FIXTURE_MACHINE_ID = "fixture-machine-id-c-secrets-0001";
vi.mock("@/lib/machine-id.server", () => ({ getMachineId: () => FIXTURE_MACHINE_ID, resetMachineIdCache: () => {} }));

process.env.VYUHA_VAULT_PROVIDER = "machine";

// ── HEAD 7e9ad8c lib/vault.ts, FROZEN (lines 70, 72-92, 113-123, 126-137, 193-201, 215-220) ─────────────
const HEAD_AAD = Buffer.from("vyuha-vault-v1");
function headDpapiRun(op: "Protect" | "Unprotect", data: Buffer, entropy: Buffer): Buffer {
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
function headWrapMachine(dek: Buffer) {
  const salt = randomBytes(16);
  const kek = scryptSync(FIXTURE_MACHINE_ID, salt, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", kek, iv);
  cipher.setAAD(HEAD_AAD);
  const wrapped = Buffer.concat([cipher.update(dek), cipher.final()]);
  return {
    vyuhaVault: true, v: 1, provider: "machine",
    salt: salt.toString("base64"), wrapped: wrapped.toString("base64"),
    iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"),
    createdAt: new Date().toISOString(),
  };
}
function headWrapDpapi(dek: Buffer) {
  const salt = randomBytes(16);
  const wrapped = headDpapiRun("Protect", dek, salt);
  return { vyuhaVault: true, v: 1, provider: "dpapi", salt: salt.toString("base64"), wrapped: wrapped.toString("base64"), createdAt: new Date().toISOString() };
}
type HeadFile = { provider: string; salt: string; wrapped: string; iv?: string; tag?: string };
function headUnwrapDek(file: HeadFile): Buffer {
  const salt = Buffer.from(file.salt, "base64");
  const wrapped = Buffer.from(file.wrapped, "base64");
  if (file.provider === "dpapi") return headDpapiRun("Unprotect", wrapped, salt);
  const kek = scryptSync(FIXTURE_MACHINE_ID, salt, 32);
  const decipher = createDecipheriv("aes-256-gcm", kek, Buffer.from(file.iv!, "base64"));
  decipher.setAAD(HEAD_AAD);
  decipher.setAuthTag(Buffer.from(file.tag!, "base64"));
  return Buffer.concat([decipher.update(wrapped), decipher.final()]);
}
function headEncrypt(dek: Buffer, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dek, iv);
  cipher.setAAD(HEAD_AAD);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `venc:1:${iv.toString("base64url")}:${ct.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}`;
}
function headDecrypt(dek: Buffer, stored: string): string {
  const [, , iv, ct, tag] = stored.split(":");
  const decipher = createDecipheriv("aes-256-gcm", dek, Buffer.from(iv, "base64url"));
  decipher.setAAD(HEAD_AAD);
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * Produced ONCE (2026-12-11) by the frozen HEAD code above with the fixture machine id: a machine-wrapped
 * vault.key and one secret encrypted under its DEK. A literal, so editing the frozen copy cannot make
 * the old→new proof agree with itself.
 */
const FROZEN_KEY_FILE =
  '{"vyuhaVault":true,"v":1,"provider":"machine","salt":"sqprgQqL0lITlm5vY6JSwA==","wrapped":"qKYu4ujRMfK0bCKoJ8jW8yNbg6LDveZWSXra9zgurmM=","iv":"3mVPQjit/mlRSkPX","tag":"+nW5Z50RSai1/Xk32cKj2A==","createdAt":"2026-12-11T00:00:00.000Z"}';
const FROZEN_SECRET = "venc:1:AWaY5oaRSzqFeYnP:THHVCfve6js7Qn9RxsshuKV2eI1Mz0iKpfafjmghhtI:mDwWI-GzXsUKjiB8sVP_Jw";
const FROZEN_PLAIN = "VYUHA-frozen-HEAD-7e9ad8c-secret";

let t: TempDb;
let vault: typeof import("@/lib/vault");
let keyFile: string;

beforeAll(async () => {
  t = await openTempDb("secrets-port", { seed: true });
  vault = await import("@/lib/vault");
  keyFile = (await import("@/lib/db")).tenantDirs().vaultKey;
});
afterAll(() => t?.cleanup());
beforeEach(() => {
  fs.rmSync(keyFile, { force: true });
  vault.resetVaultCache();
  vault.resetSweepFlag();
});

describe("desktop byte-identity with HEAD 7e9ad8c", () => {
  it("the key file path is the desktop const it always was", async () => {
    expect(keyFile).toBe((await import("@/lib/db")).vaultKeyFile);
  });

  it("a FROZEN literal vault.key + ciphertext written by HEAD's code still open", () => {
    fs.writeFileSync(keyFile, FROZEN_KEY_FILE);
    expect(vault.vaultStatus()).toEqual({ ok: true, provider: "machine" });
    expect(vault.readSecret(FROZEN_SECRET)).toEqual({ ok: true, value: FROZEN_PLAIN, wasPlaintext: false });
  });

  it("old → new: a vault.key + secret minted now by the frozen HEAD code open with the new module", () => {
    const dek = randomBytes(32);
    fs.writeFileSync(keyFile, JSON.stringify(headWrapMachine(dek)));
    const ct = headEncrypt(dek, "old-to-new");
    expect(vault.readSecret(ct)).toEqual({ ok: true, value: "old-to-new", wasPlaintext: false });
  });

  it("new → old: the new module's vault.key and ciphertext open with HEAD's code, and the file has HEAD's shape", () => {
    const ct = vault.encryptSecret("new-to-old");
    const file = JSON.parse(fs.readFileSync(keyFile, "utf8"));
    expect(Object.keys(file)).toEqual(["vyuhaVault", "v", "provider", "salt", "wrapped", "iv", "tag", "createdAt"]);
    expect(file.provider).toBe("machine");
    expect(headDecrypt(headUnwrapDek(file), ct)).toBe("new-to-old");
  });

  it("desktop ignores VYUHA_SERVER_KEK entirely (no server-kek file, no per-tenant wrap)", () => {
    const prev = process.env.VYUHA_SERVER_KEK;
    process.env.VYUHA_SERVER_KEK = crypto.randomBytes(32).toString("hex");
    try {
      vault.encryptSecret("x");
      expect(JSON.parse(fs.readFileSync(keyFile, "utf8")).provider).toBe("machine");
    } finally {
      if (prev === undefined) delete process.env.VYUHA_SERVER_KEK;
      else process.env.VYUHA_SERVER_KEK = prev;
    }
  });

  // 60 s: two cold powershell.exe starts per direction (see tests/vault.test.ts's DPAPI case for the measured reason).
  it.skipIf(process.platform !== "win32")("DPAPI both ways: HEAD's DPAPI vault.key opens with the new module, and the new one with HEAD's", () => {
    const prev = process.env.VYUHA_VAULT_PROVIDER;
    try {
      let headFile: ReturnType<typeof headWrapDpapi>;
      const dek = randomBytes(32);
      try {
        headFile = headWrapDpapi(dek);
      } catch {
        console.warn("[secrets-port.test] DPAPI unavailable in this environment — DPAPI byte-identity not exercised.");
        return;
      }
      fs.writeFileSync(keyFile, JSON.stringify(headFile));
      expect(vault.readSecret(headEncrypt(dek, "dpapi-old"))).toMatchObject({ ok: true, value: "dpapi-old" });

      delete process.env.VYUHA_VAULT_PROVIDER;
      fs.rmSync(keyFile);
      vault.resetVaultCache();
      const ct = vault.encryptSecret("dpapi-new");
      const file = JSON.parse(fs.readFileSync(keyFile, "utf8"));
      expect(file.provider).toBe("dpapi");
      expect(Object.keys(file)).toEqual(["vyuhaVault", "v", "provider", "salt", "wrapped", "createdAt"]);
      expect(headDecrypt(headUnwrapDek(file), ct)).toBe("dpapi-new");
    } finally {
      process.env.VYUHA_VAULT_PROVIDER = prev;
    }
  }, 60_000);
});

// ── Row 14, import-graph half ─────────────────────────────────────────────────────────────────────────
const ROOT = path.resolve(__dirname, "..");
const SPEC_RE = /^\s*(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm;

function resolveSpec(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  throw new Error(`unresolved import ${spec} in ${from}`);
}

/** Every module (repo files + bare specifiers) a file loads at RUNTIME — `import type` / `export type` are erased. */
function runtimeClosure(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [path.join(ROOT, entry)];
  while (stack.length) {
    const file = stack.pop()!;
    const key = path.relative(ROOT, file).replace(/\\/g, "/");
    if (seen.has(key)) continue;
    seen.add(key);
    for (const m of fs.readFileSync(file, "utf8").matchAll(SPEC_RE)) {
      const target = resolveSpec(file, m[1]);
      if (target) stack.push(target);
      else seen.add(m[1]);
    }
  }
  return seen;
}

describe("§2 row 14 — the web KEK adapter never loads machine-id.server (import graph)", () => {
  it("server-kek.ts and port.ts: closure excludes lib/machine-id.server.ts and node:child_process", () => {
    for (const entry of ["lib/platform/kek/server-kek.ts", "lib/platform/kek/port.ts"]) {
      const c = runtimeClosure(entry);
      expect(c.has(entry), `walker sanity: ${entry} itself`).toBe(true);
      expect([...c].filter((m) => /machine-id|child_process|kek\/(dpapi|machine-scrypt)/.test(m)), entry).toEqual([]);
    }
  });

  it("walker sanity: the desktop machine adapter's closure DOES reach machine-id.server", () => {
    expect(runtimeClosure("lib/platform/kek/machine-scrypt.ts").has("lib/machine-id.server.ts")).toBe(true);
    expect(runtimeClosure("lib/platform/kek/dpapi.ts").has("node:child_process")).toBe(true);
  });
});

// ── The web adapter in isolation ─────────────────────────────────────────────────────────────────────
describe("server-kek adapter rules", () => {
  const A = "a".repeat(26) as import("@/lib/platform/storage/port").TenantId;
  const B = "b".repeat(26) as import("@/lib/platform/storage/port").TenantId;
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-kek-"));
    process.env.VYUHA_KEK_SOURCE = "env-dev-standin"; // PLATFORM D99 gate: the env key is a dev / test stand-in
  });
  afterAll(() => {
    delete process.env.VYUHA_KEK_SOURCE;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("readServerKek: 64 hex or base64 of exactly 32 bytes; anything else throws SERVER_KEK_MISSING", async () => {
    const { readServerKek } = await import("@/lib/platform/kek/server-kek");
    const k = crypto.randomBytes(32);
    const dev = { VYUHA_KEK_SOURCE: "env-dev-standin" };
    expect(readServerKek({ ...dev, VYUHA_SERVER_KEK: k.toString("hex") })).toEqual(k);
    expect(readServerKek({ ...dev, VYUHA_SERVER_KEK: k.toString("base64") })).toEqual(k);
    for (const bad of [undefined, "", "   ", crypto.randomBytes(31).toString("hex"), crypto.randomBytes(33).toString("base64"), "not a key!"]) {
      expect(() => readServerKek({ ...dev, VYUHA_SERVER_KEK: bad }), String(bad)).toThrow(expect.objectContaining({ code: "SERVER_KEK_MISSING" }));
    }
  });

  it("D99: a valid env server key is REFUSED unless the run declares itself the dev / test stand-in", async () => {
    // PLATFORM D99: "per-tenant KEK from the host's KMS … Rejected: app-level master key."
    const { readServerKek } = await import("@/lib/platform/kek/server-kek");
    const k = crypto.randomBytes(32).toString("hex");
    for (const source of [undefined, "", "production", "env"]) {
      expect(() => readServerKek({ VYUHA_KEK_SOURCE: source, VYUHA_SERVER_KEK: k }), String(source)).toThrow(/D99: the web vault needs the host KMS/);
    }
  });

  it("D99: the stand-in is refused under NODE_ENV=production even when declared (config cannot switch it on in prod)", async () => {
    const { readServerKek } = await import("@/lib/platform/kek/server-kek");
    const k = crypto.randomBytes(32);
    const declared = { VYUHA_KEK_SOURCE: "env-dev-standin", VYUHA_SERVER_KEK: k.toString("hex") };
    expect(() => readServerKek({ ...declared, NODE_ENV: "production" })).toThrow(/refused when NODE_ENV=production/);
    expect(() => readServerKek({ ...declared, NODE_ENV: "production" })).toThrow(expect.objectContaining({ code: "SERVER_KEK_MISSING" }));
    // …and the same env in dev / test still opens.
    for (const nodeEnv of ["development", "test", undefined]) expect(readServerKek({ ...declared, NODE_ENV: nodeEnv }), String(nodeEnv)).toEqual(k);
  });

  it("D99: under NODE_ENV=production the adapter throws before touching the disk", async () => {
    const { serverKekPort } = await import("@/lib/platform/kek/server-kek");
    const saved = { kek: process.env.VYUHA_SERVER_KEK, node: process.env.NODE_ENV };
    process.env.VYUHA_SERVER_KEK = crypto.randomBytes(32).toString("hex");
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    try {
      const file = path.join(dir, "prod", "vault.key");
      expect(() => serverKekPort.openDek(A, file)).toThrow(/NODE_ENV=production/);
      expect(fs.existsSync(path.dirname(file))).toBe(false);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = saved.node;
      if (saved.kek === undefined) delete process.env.VYUHA_SERVER_KEK;
      else process.env.VYUHA_SERVER_KEK = saved.kek;
    }
  });

  it("mints a wrapped DEK (never the raw DEK), re-opens it, and binds it to the tenant", async () => {
    const { serverKekPort, wrapTenantDek, unwrapTenantDek } = await import("@/lib/platform/kek/server-kek");
    const prev = process.env.VYUHA_SERVER_KEK;
    const kek = crypto.randomBytes(32);
    process.env.VYUHA_SERVER_KEK = kek.toString("hex");
    try {
      const file = path.join(dir, "a", "vault.key");
      const first = serverKekPort.openDek(A, file);
      expect(first.ok).toBe(true);
      const dek = (first as { dek: Buffer }).dek;
      const onDisk = fs.readFileSync(file, "utf8");
      expect(onDisk).not.toContain(dek.toString("base64"));
      expect(onDisk).not.toContain(dek.toString("hex"));
      expect(serverKekPort.openDek(A, file)).toEqual({ ok: true, dek, provider: "server-kek" });
      // The wrap names the tenant in BOTH the HKDF info and the AAD.
      const wrappedForA = wrapTenantDek(dek, A, kek);
      expect(unwrapTenantDek(wrappedForA, A, kek)).toEqual(dek);
      expect(() => unwrapTenantDek({ ...wrappedForA, tenant: B }, B, kek)).toThrow();
    } finally {
      if (prev === undefined) delete process.env.VYUHA_SERVER_KEK;
      else process.env.VYUHA_SERVER_KEK = prev;
    }
  });

  it("with no server KEK it throws BEFORE touching the disk: no file, no dir", async () => {
    const { serverKekPort } = await import("@/lib/platform/kek/server-kek");
    const prev = process.env.VYUHA_SERVER_KEK;
    delete process.env.VYUHA_SERVER_KEK;
    try {
      const file = path.join(dir, "none", "vault.key");
      expect(() => serverKekPort.openDek(A, file)).toThrow(/VYUHA_SERVER_KEK is not set/);
      expect(fs.existsSync(path.dirname(file))).toBe(false);
    } finally {
      if (prev !== undefined) process.env.VYUHA_SERVER_KEK = prev;
    }
  });
});
