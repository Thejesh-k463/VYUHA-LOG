/**
 * v5.0 W1 (B-PORT) — which edition this process is (design R1 §6).
 *
 * Unset (dev, vitest, `next build`) or "desktop" → desktop: one book at VYUHA_DB_PATH, byte-identical
 * to v4.x. "web" → one SQLite file per tenant under VYUHA_TENANT_ROOT. Anything else refuses to run.
 * scripts/desktop-server.mjs deletes the two web variables and sets "desktop" explicitly (review rev. 9).
 *
 * Fail closed on a half-configured server: web-only config with a non-web edition refuses (a web unit
 * that forgot only VYUHA_EDITION would otherwise serve ONE shared book), and web without its root or
 * header key refuses.
 */
export type Edition = "desktop" | "web";

let memo: Edition | undefined;

export function edition(): Edition {
  if (memo) return memo;
  const raw = process.env.VYUHA_EDITION;
  let e: Edition;
  if (raw === undefined || raw === "desktop") e = "desktop";
  else if (raw === "web") e = "web";
  else throw new Error(`VYUHA_EDITION must be "desktop" or "web", got ${JSON.stringify(raw)}`);
  if (e === "desktop" && (process.env.VYUHA_TENANT_ROOT || process.env.VYUHA_TENANT_HEADER_KEY)) {
    throw new Error('Web tenancy configured but VYUHA_EDITION is not "web" — refusing to run as one shared book.');
  }
  if (e === "web" && (!process.env.VYUHA_TENANT_ROOT || !process.env.VYUHA_TENANT_HEADER_KEY)) {
    throw new Error("VYUHA_EDITION=web needs VYUHA_TENANT_ROOT and VYUHA_TENANT_HEADER_KEY.");
  }
  memo = e;
  return e;
}

export const isWebEdition = (): boolean => edition() === "web";
export const isDesktopEdition = (): boolean => edition() === "desktop";

/** Tests only: forget the memoised edition so the next call re-reads the environment. */
export function __resetEditionForTests(): void {
  memo = undefined;
}
