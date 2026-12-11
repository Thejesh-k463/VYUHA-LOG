import crypto from "node:crypto";
import fs from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BOOK, openTwoTenants, seedDistinctBooks, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W1 (lane B-LEAK) — secrets at rest across two tenants (R1 §4 row 3 / 3b / 14; §5.2 "vault").
 *
 * Two web-edition tenants, BOTH with account id 1, in one process. Until W2 `lib/vault.ts` held ONE
 * data-encryption key per PROCESS (`globalForVault`) and swept plaintext ONCE per process
 * (`sweptThisProcess`): B would decrypt with A's key, and B's plaintext would never be swept.
 *
 * v5.0 W2 (lane C-SECRETS) flipped the four recorded W2 leak cases (`it.fails` → `it`) with the KEK port
 * (lib/platform/kek/): on web each tenant has its own DEK at `dirs(t).vaultKey`, wrapped by a key
 * derived from the server KEK (VYUHA_SERVER_KEK, PLATFORM D99); the DEK cache is keyed by tenant and
 * the sweep runs once per tenant. Added here: the fail-closed cases (no / wrong server KEK, a desktop
 * key file or another tenant's key file in the tenant dir) and row 14's runtime half — the web path
 * never CALLS `getMachineId` (the import-graph half is in tests/secrets-port.test.ts).
 */

// Row 14 runtime half: on web the machine id must never be read. The mock counts calls and THROWS, so a
// web path that reached the machine wrap would both be counted and fail closed visibly.
const machineId = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/machine-id.server", () => ({
  getMachineId: () => {
    machineId.calls++;
    throw new Error("getMachineId called on the web edition");
  },
  resetMachineIdCache: () => {},
}));

const SERVER_KEK = crypto.randomBytes(32).toString("hex");
let savedKek: string | undefined;
let t: TwoTenants;

beforeAll(async () => {
  savedKek = process.env.VYUHA_SERVER_KEK;
  process.env.VYUHA_SERVER_KEK = SERVER_KEK;
  // PLATFORM D99 gate: an env server key is only the dev / test stand-in for the host KMS.
  process.env.VYUHA_KEK_SOURCE = "env-dev-standin";
  t = await openTwoTenants("secrets");
  await seedDistinctBooks(t);
  // Module load once per file: in the hook, not a case (≤ 300 ms per it).
  const { vaultStatus, resetVaultCache } = await import("@/lib/vault");
  await t.a.run(() => vaultStatus());
  resetVaultCache();
});

afterAll(() => {
  delete process.env.VYUHA_KEK_SOURCE;
  t?.cleanup();
  if (savedKek === undefined) delete process.env.VYUHA_SERVER_KEK;
  else process.env.VYUHA_SERVER_KEK = savedKek;
});

afterEach(async () => {
  process.env.VYUHA_SERVER_KEK = SERVER_KEK;
  const { resetVaultCache, resetSweepFlag } = await import("@/lib/vault");
  resetVaultCache();
  resetSweepFlag();
});

/** Encrypt `plain` in `writer`'s scope, then read it back in `writer` and in `reader`. */
const crossRead = async (writer: TwoTenants["a"], reader: TwoTenants["a"], plain: string) => {
  const { encryptSecret, readSecret } = await import("@/lib/vault");
  const ct = await writer.run(() => encryptSecret(plain));
  const own = await writer.run(() => readSecret(ct));
  const other = await reader.run(() => readSecret(ct));
  return { own: own.ok ? own.value : null, otherOk: other.ok, otherValue: other.ok ? other.value : null };
};

describe("§2 row 3 — one DEK per process (registry: vault.ts globalThis globalForVault → C-SECRETS)", () => {
  it("§2 row 3 A→B — vault.ts globalForVault: a secret A encrypted reads back in A and is UNREADABLE in B, never A's plaintext [C-SECRETS W2]", async () => {
    expect(await crossRead(t.a, t.b, "ALPHA-A-secret")).toEqual({ own: "ALPHA-A-secret", otherOk: false, otherValue: null });
  });

  it("§2 row 3 B→A — vault.ts globalForVault: a secret B encrypted reads back in B and is UNREADABLE in A, never B's plaintext [C-SECRETS W2]", async () => {
    expect(await crossRead(t.b, t.a, "BRAVO-B-secret")).toEqual({ own: "BRAVO-B-secret", otherOk: false, otherValue: null });
  });

  it("each tenant's DEK sits WRAPPED in its own dir, server-kek provider, even with VYUHA_VAULT_PROVIDER=machine set", async () => {
    const { vaultStatus } = await import("@/lib/vault");
    expect(process.env.VYUHA_VAULT_PROVIDER, "fixture: the helper forces the desktop machine wrap").toBe("machine");
    for (const tb of [t.a, t.b]) {
      expect(await tb.run(() => vaultStatus())).toEqual({ ok: true, provider: "server-kek" });
      const file = JSON.parse(fs.readFileSync(tb.dirs.vaultKey, "utf8"));
      expect(file).toMatchObject({ vyuhaTenantVault: true, provider: "server-kek", tenant: tb.id });
      expect(Object.keys(file)).not.toContain("dek");
    }
    expect(fs.readFileSync(t.a.dirs.vaultKey, "utf8")).not.toBe(fs.readFileSync(t.b.dirs.vaultKey, "utf8"));
  });
});

describe("§2 row 3b — the plaintext sweep runs once per process (registry: vault.ts let sweptThisProcess → C-SECRETS)", () => {
  /** Sweep `first` then `second`: is each book's plaintext broker key now ciphertext? */
  const sweptBoth = async (first: TwoTenants["a"], second: TwoTenants["a"]) => {
    const { sweepPlaintextSecrets } = await import("@/lib/vault");
    const { sqlite } = await import("@/lib/db");
    const plaintextLeft = () =>
      (sqlite.prepare("SELECT count(*) AS n FROM broker_connections WHERE api_key IN (?, ?)").get(BOOK.a.apiKey, BOOK.b.apiKey) as { n: number }).n;
    // Re-plant each book's PLAINTEXT key, so the second direction is never vacuous.
    const plant = (key: string) => () => void sqlite.prepare("UPDATE broker_connections SET api_key = ? WHERE broker = 'openalgo'").run(key);
    await t.a.run(plant(BOOK.a.apiKey));
    await t.b.run(plant(BOOK.b.apiKey));
    expect({ a: await t.a.run(plaintextLeft), b: await t.b.run(plaintextLeft) }, "fixture: both keys plaintext").toEqual({ a: 1, b: 1 });
    await first.run(() => sweepPlaintextSecrets());
    await second.run(() => sweepPlaintextSecrets());
    return { first: await first.run(plaintextLeft), second: await second.run(plaintextLeft) };
  };

  it("§2 row 3b A→B — vault.ts sweptThisProcess: after A's sweep, B's own sweep still encrypts B's plaintext key [C-SECRETS W2]", async () => {
    expect(await sweptBoth(t.a, t.b)).toEqual({ first: 0, second: 0 });
  });

  it("§2 row 3b B→A — vault.ts sweptThisProcess: after B's sweep, A's own sweep still encrypts A's plaintext key [C-SECRETS W2]", async () => {
    expect(await sweptBoth(t.b, t.a)).toEqual({ first: 0, second: 0 });
  });

  it("each swept key reads back only in its own tenant", async () => {
    const { readSecret } = await import("@/lib/vault");
    const { sqlite } = await import("@/lib/db");
    const stored = () => (sqlite.prepare("SELECT api_key AS k FROM broker_connections WHERE broker = 'openalgo'").get() as { k: string }).k;
    const ctA = await t.a.run(stored);
    const ctB = await t.b.run(stored);
    expect(await t.a.run(() => readSecret(ctA))).toMatchObject({ ok: true, value: BOOK.a.apiKey });
    expect(await t.b.run(() => readSecret(ctB))).toMatchObject({ ok: true, value: BOOK.b.apiKey });
    expect((await t.a.run(() => readSecret(ctB))).ok).toBe(false);
    expect((await t.b.run(() => readSecret(ctA))).ok).toBe(false);
  });
});

describe("web fails CLOSED — never a machine key, never an unwrapped DEK", () => {
  /** Move B's key file aside for one case and put it back after, so B's earlier ciphertexts stay valid. */
  const withBKeyAside = async (fn: () => Promise<void>) => {
    const keyFile = t.b.dirs.vaultKey;
    const saved = fs.readFileSync(keyFile);
    fs.rmSync(keyFile);
    try {
      await fn();
    } finally {
      fs.writeFileSync(keyFile, saved);
    }
  };

  it("no VYUHA_SERVER_KEK: encrypt throws, read is unreadable, and NO key file is minted", async () => {
    const { encryptSecret, readSecret, vaultStatus, resetVaultCache } = await import("@/lib/vault");
    const ct = await t.b.run(() => encryptSecret("before"));
    await withBKeyAside(async () => {
      delete process.env.VYUHA_SERVER_KEK;
      resetVaultCache();
      const status = await t.b.run(() => vaultStatus());
      expect(status.ok).toBe(false);
      expect(status.reason).toMatch(/VYUHA_SERVER_KEK is not set/);
      await expect(t.b.run(() => encryptSecret("x"))).rejects.toThrow(/Cannot store the secret/);
      expect((await t.b.run(() => readSecret(ct))).ok).toBe(false);
      expect(fs.existsSync(t.b.dirs.vaultKey), "a DEK was minted without a server KEK").toBe(false);
    });
  });

  it("a THROWN open error is not cached: once the key file is readable again the SAME process opens it (no reset)", async () => {
    const { encryptSecret, readSecret, vaultStatus } = await import("@/lib/vault");
    const ct = await t.b.run(() => encryptSecret("transient"));
    const { resetVaultCache } = await import("@/lib/vault");
    resetVaultCache();
    await withBKeyAside(async () => {
      fs.mkdirSync(t.b.dirs.vaultKey); // existsSync → true, readFileSync → EISDIR: a thrown fs error
      try {
        const status = await t.b.run(() => vaultStatus());
        expect(status.ok).toBe(false);
        expect(status.reason).toMatch(/cannot be opened/);
      } finally {
        fs.rmdirSync(t.b.dirs.vaultKey);
      }
    });
    // No resetVaultCache() here: the retry must come from the vault itself.
    expect(await t.b.run(() => vaultStatus())).toEqual({ ok: true, provider: "server-kek" });
    expect(await t.b.run(() => readSecret(ct))).toMatchObject({ ok: true, value: "transient" });
  });

  it("a sweep that could not run (vault unreadable) is retried on the next call, not lost until restart", async () => {
    const { sweepPlaintextSecrets, resetVaultCache } = await import("@/lib/vault");
    const { sqlite } = await import("@/lib/db");
    const plaintextLeft = () => (sqlite.prepare("SELECT count(*) AS n FROM broker_connections WHERE api_key = ?").get(BOOK.b.apiKey) as { n: number }).n;
    await t.b.run(() => void sqlite.prepare("UPDATE broker_connections SET api_key = ? WHERE broker = 'openalgo'").run(BOOK.b.apiKey));
    resetVaultCache();
    await withBKeyAside(async () => {
      fs.mkdirSync(t.b.dirs.vaultKey);
      try {
        await t.b.run(() => sweepPlaintextSecrets());
        expect(await t.b.run(plaintextLeft), "the sweep cannot run while the vault is unreadable").toBe(1);
      } finally {
        fs.rmdirSync(t.b.dirs.vaultKey);
      }
    });
    // No resetSweepFlag() / resetVaultCache(): the second call must sweep on its own.
    await t.b.run(() => sweepPlaintextSecrets());
    expect(await t.b.run(plaintextLeft)).toBe(0);
  });

  it("a malformed (31-byte) server KEK is refused like an absent one", async () => {
    const { vaultStatus } = await import("@/lib/vault");
    process.env.VYUHA_SERVER_KEK = crypto.randomBytes(31).toString("hex");
    const status = await t.a.run(() => vaultStatus());
    expect(status.ok).toBe(false);
    expect(status.reason).toMatch(/exactly 32 bytes/);
  });

  it("a different server KEK cannot open the tenant's key file", async () => {
    const { encryptSecret, readSecret } = await import("@/lib/vault");
    const ct = await t.a.run(() => encryptSecret("kek-bound"));
    const { resetVaultCache } = await import("@/lib/vault");
    resetVaultCache();
    process.env.VYUHA_SERVER_KEK = crypto.randomBytes(32).toString("hex");
    const read = await t.a.run(() => readSecret(ct));
    expect(read).toEqual({ ok: false, reason: "the tenant vault key was wrapped by a different server key" });
  });

  it("A's key file copied into B's dir does not open in B (the wrap names the tenant)", async () => {
    const { vaultStatus } = await import("@/lib/vault");
    await withBKeyAside(async () => {
      fs.copyFileSync(t.a.dirs.vaultKey, t.b.dirs.vaultKey);
      expect(await t.b.run(() => vaultStatus())).toEqual({ ok: false, reason: "The vault key file belongs to another tenant." });
      // …and with the tenant field rewritten to B, the HKDF info + AAD still name A: GCM refuses it.
      const forged = { ...JSON.parse(fs.readFileSync(t.a.dirs.vaultKey, "utf8")), tenant: t.b.id };
      fs.writeFileSync(t.b.dirs.vaultKey, JSON.stringify(forged));
      const { resetVaultCache } = await import("@/lib/vault");
      resetVaultCache();
      const status = await t.b.run(() => vaultStatus());
      expect(status.ok).toBe(false);
      expect(status.reason).toMatch(/cannot be opened/);
    });
  });

  it("a DESKTOP vault.key (machine wrap) in a tenant dir is refused, never unwrapped", async () => {
    const { vaultStatus } = await import("@/lib/vault");
    await withBKeyAside(async () => {
      const desktopFile = { vyuhaVault: true, v: 1, provider: "machine", salt: "c2FsdA==", wrapped: "d3JhcA==", iv: "aXY=", tag: "dGFn", createdAt: "2026-01-01T00:00:00.000Z" };
      fs.writeFileSync(t.b.dirs.vaultKey, JSON.stringify(desktopFile));
      expect(await t.b.run(() => vaultStatus())).toEqual({ ok: false, reason: "Not a web-edition tenant vault key file." });
    });
  });

  it("no tenant in scope throws TENANT_MISSING (never a cached 'unreadable', never the default book)", async () => {
    const { encryptSecret, readSecret } = await import("@/lib/vault");
    expect(() => encryptSecret("x")).toThrow(expect.objectContaining({ code: "TENANT_MISSING" }));
    expect(() => readSecret("venc:1:aWl2aWl2aWl2aWl2:Y3Q:dGFn")).toThrow(expect.objectContaining({ code: "TENANT_MISSING" }));
  });
});

describe("§2 row 14 — machine-id.server is desktop-only (runtime half; the import-graph half is tests/secrets-port.test.ts)", () => {
  it("encrypt, read, sweep and status in both tenants never call getMachineId on web", async () => {
    const { encryptSecret, readSecret, sweepPlaintextSecrets, vaultStatus } = await import("@/lib/vault");
    const before = machineId.calls;
    for (const tb of [t.a, t.b]) {
      await tb.run(() => {
        vaultStatus();
        readSecret(encryptSecret("row-14"));
        sweepPlaintextSecrets();
      });
    }
    expect(machineId.calls - before).toBe(0);
    expect(machineId.calls, "no case in this file reached the machine id").toBe(0);
  });
});
