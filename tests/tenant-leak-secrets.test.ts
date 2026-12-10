import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BOOK, openTwoTenants, seedDistinctBooks, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W1 (lane B-LEAK) — secrets at rest across two tenants (R1 §4 row 3 / 3b; §5.2 "vault").
 *
 * Two web-edition tenants, BOTH with account id 1, in one process. Today `lib/vault.ts` holds ONE
 * data-encryption key per PROCESS (`globalForVault`) and sweeps plaintext ONCE per process
 * (`sweptThisProcess`): B would decrypt with A's key, and B's plaintext would never be swept.
 *
 * RECORDED-W2 LIFECYCLE (R1 §5.3): each leak is `it.fails`, its title naming the
 * `tests/helpers/tenant-state-registry.ts` entry and C-SECRETS, which flips it `it.fails` → `it`
 * in the same commit as the KEK port (per-tenant DEK wrapped by the server KEK, `dirs(t).vaultKey`).
 *
 * W1 NOTE: `vault.ts:6` reads the `vaultKeyFile` const, which B-PORT POISONS on web (R1-REVIEW
 * revision 2), so in W1 the vault FAILS CLOSED in both tenants ("unreadable") before the
 * shared-DEK leak can show. The cases assert the W2 behaviour (each tenant encrypts and reads its
 * own secret; neither reads the other's), so they fail now for that reason and flip with C-SECRETS.
 * The registry's row 14 (`machine-id.server.ts` never imported on the web path) is C-SECRETS'
 * own import-graph test; the web secrets adapter does not exist in W1.
 */

let t: TwoTenants;

beforeAll(async () => {
  t = await openTwoTenants("secrets");
  await seedDistinctBooks(t);
  // Module load + the machine-id read the KDF wrap pays once per process: in the hook, not a case (≤ 300 ms per it).
  const { vaultStatus, resetVaultCache } = await import("@/lib/vault");
  await t.a.run(() => vaultStatus());
  resetVaultCache();
});

afterAll(() => t?.cleanup());

afterEach(async () => {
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
  it.fails("§2 row 3 A→B — vault.ts globalForVault: a secret A encrypted reads back in A and is UNREADABLE in B, never A's plaintext [RECORDED-W2 C-SECRETS]", async () => {
    expect(await crossRead(t.a, t.b, "ALPHA-A-secret")).toEqual({ own: "ALPHA-A-secret", otherOk: false, otherValue: null });
  });

  it.fails("§2 row 3 B→A — vault.ts globalForVault: a secret B encrypted reads back in B and is UNREADABLE in A, never B's plaintext [RECORDED-W2 C-SECRETS]", async () => {
    expect(await crossRead(t.b, t.a, "BRAVO-B-secret")).toEqual({ own: "BRAVO-B-secret", otherOk: false, otherValue: null });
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

  it.fails("§2 row 3b A→B — vault.ts sweptThisProcess: after A's sweep, B's own sweep still encrypts B's plaintext key [RECORDED-W2 C-SECRETS]", async () => {
    expect(await sweptBoth(t.a, t.b)).toEqual({ first: 0, second: 0 });
  });

  it.fails("§2 row 3b B→A — vault.ts sweptThisProcess: after B's sweep, A's own sweep still encrypts A's plaintext key [RECORDED-W2 C-SECRETS]", async () => {
    expect(await sweptBoth(t.b, t.a)).toEqual({ first: 0, second: 0 });
  });
});
