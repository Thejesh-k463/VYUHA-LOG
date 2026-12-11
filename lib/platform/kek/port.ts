/**
 * v5.0 W2 (lane C-SECRETS) — the KEK port CONTRACT (design R1 §4 rows 3 / 3b / 14).
 *
 * (The wave plan named this folder `lib/platform/secrets/`; it lives at `lib/platform/kek/` because the
 * owner's global `Read(**\/secrets/**)` deny rule would make a `secrets` folder unreadable to every
 * Claude session that has to maintain it.)
 *
 * lib/vault.ts keeps ONE job: AES-256-GCM over secrets with a 32-byte data-encryption key (DEK).
 * WHERE that DEK comes from, and what wraps it at rest, is this port's job, one adapter per edition:
 *
 *   desktop  `dpapi.ts` (Windows, CurrentUser) with `machine-scrypt.ts` as the fallback / non-Windows
 *            wrap — byte-for-byte the v4.x code, so an existing vault.key and every existing
 *            ciphertext still open. One DEK for the one book ("default").
 *   web      a DEK PER TENANT, stored WRAPPED in that tenant's own dir (`dirs(t).vaultKey`), by
 *            one of two adapters chosen by VYUHA_KEK_SOURCE (lib/vault.ts `webKekPort`):
 *            `oci-vault.ts` (production, v5.0 W3a D-KMS: the host KMS wraps the DEK, PLATFORM D99)
 *            or `server-kek.ts` (dev / test stand-in only, refused under NODE_ENV=production: a
 *            per-tenant key derived from an env server KEK). Either fails CLOSED: never a machine
 *            key, never an unwrapped DEK on disk.
 *
 * Pure: types and constants only (no fs, no crypto, no env read) — so the web adapter's import
 * graph, which includes this file, provably never reaches `lib/machine-id.server.ts`
 * (tests/secrets-port.test.ts walks it).
 */
import type { TenantId } from "@/lib/platform/storage/port";

/** Which wrap holds the DEK. "dpapi" / "machine" are the desktop file's providers (lib/vault-format.ts). */
export type SecretsProvider = "dpapi" | "machine" | "server-kek" | "oci-vault";

/** The additional authenticated data of every v1 secret AND of the desktop machine wrap (unchanged since v2.99.80). */
export const VAULT_AAD_V1 = "vyuha-vault-v1";

/** What opening a key file can come back as. A thrown error means "unreadable" too — vault.ts words it. */
export type OpenedDek = { ok: true; dek: Buffer; provider: SecretsProvider } | { ok: false; reason: string };

export interface KekPort {
  readonly kind: "desktop" | "server-kek" | "oci-vault";
  /**
   * Open the tenant's DEK from `keyFile`, minting and WRAPPING a fresh one when the file does not
   * exist. Synchronous (the vault's callers are). Never writes an unwrapped DEK. `tenant` binds the
   * wrap on web (a key file copied into another tenant's dir does not open); desktop ignores it.
   * "oci-vault" (v5.0 W3a) is the exception to "minting": its openDek only RETURNS a DEK primed
   * earlier by an async step (lib/platform/primers.ts) and throws KEK_NOT_PRIMED otherwise.
   */
  openDek(tenant: TenantId, keyFile: string): OpenedDek;
}
