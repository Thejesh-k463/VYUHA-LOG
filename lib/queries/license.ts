import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { settings } from "@/lib/db/schema";
import { getMachineId } from "@/lib/machine-id.server";
import { readSecret, sweepPlaintextSecrets } from "@/lib/vault";
import {
  verifyLicenseKey,
  licenseKeyId,
  LICENSE_PUBLIC_KEY_PEM,
  REVOKED_KEY_IDS,
  LICENSE_ENFORCEMENT,
  type Entitlement,
  type LicensePayload,
} from "@/lib/license";
import { edition } from "@/lib/platform/edition";
import { currentTenant } from "@/lib/platform/storage/tenant-context";
import { startWebTrialIfUnset } from "@/lib/platform/control/tenants";
import { offlineKeySource, startDesktopTrialIfUnset } from "@/lib/platform/entitlement/offline-key";
import { storeSource } from "@/lib/platform/entitlement/store";

export interface LicenseStatus {
  licensed: boolean;
  payload: LicensePayload | null;
  enforcement: typeof LICENSE_ENFORCEMENT;
  /** Short quotable ID of the installed key — what the buyer reads out to you
   *  for support, and what you match against the vendor ledger. Never the key
   *  itself, which would be a credential in a support thread. */
  keyId: string | null;
  /** This computer's ID — always shown, so a buyer can send it to you before
   *  you mint a machine-bound key. */
  machineId: string;
  /** The machine this key is locked to, when it is locked at all. */
  boundTo: string | null;
  /** v5.0 W3a: set ONLY on the web edition — Pro comes from the store purchase, there is no key to paste
   *  and no machine id (components/settings/license-card.tsx hides both). Absent on desktop. */
  web?: true;
}

/** Re-verifies the stored key on every read — a DB-tampered key simply reads unlicensed. */
export function getLicenseStatus(): LicenseStatus {
  if (edition() === "web") {
    // No key, no machine id, no settings read, no plaintext sweep (it reads broker rows — W3a-0 skeptic F4).
    const ent = getEntitlement();
    return { licensed: ent.pro && ent.state === "licensed", payload: null, enforcement: LICENSE_ENFORCEMENT, keyId: null, machineId: "", boundTo: null, web: true };
  }
  sweepPlaintextSecrets();
  const row = db.select({ licenseKey: settings.licenseKey }).from(settings).get();
  // The stored key is vault ciphertext (v2.99.80); a pre-vault plaintext key
  // still reads (and the sweep above upgrades it). An UNREADABLE vault — new
  // machine, moved profile — degrades to "no key": the buyer re-pastes the
  // key from the purchase email, which is the same recovery the redacted
  // backup already implies. Never a crash, never a lost journal.
  const read = readSecret(row?.licenseKey);
  const key = read.ok ? read.value || null : null;
  const machineId = getMachineId();
  if (!key) {
    return { licensed: false, payload: null, enforcement: LICENSE_ENFORCEMENT, keyId: null, machineId, boundTo: null };
  }
  const check = verifyLicenseKey(key, LICENSE_PUBLIC_KEY_PEM, REVOKED_KEY_IDS, machineId);
  return {
    licensed: check.valid,
    payload: check.valid ? (check.payload ?? null) : null,
    enforcement: LICENSE_ENFORCEMENT,
    keyId: check.valid ? licenseKeyId(key) : null,
    machineId,
    boundTo: check.valid ? (check.payload?.machine ?? null) : null,
  };
}

/**
 * v4.9.0 W1 (UX-03, owner E6): START the Pro trial — once, ever. Called by the
 * after-commit seam (lib/import/after-commit.ts) when the first trade lands and
 * by the backstop in `getEntitlement`. The write is GUARDED in SQL
 * (`WHERE … IS NULL`), so a second import, a racing pair of commits or a
 * backstop after the seam all keep the FIRST value — "never twice". Returns
 * the stored stamp (the existing one when already set).
 * v5.0 W3a: on the web edition the stamp is the CONTROL PLANE's
 * (`tenants.pro_trial_started_at`, once per sub, never reset by a restore of
 * the journal); the after-commit seam is unchanged.
 */
export function startTrialIfUnset(now: Date = new Date()): string | null {
  if (edition() === "web") return startWebTrialIfUnset(currentTenant(), now);
  return startDesktopTrialIfUnset(now);
}

/**
 * Monetization v2 — the app's one entitlement answer (licensed / trial /
 * expired-key / unlicensed), per edition (v5.0 W3a, R2 §2.3): desktop = the
 * offline key + the journal's trial stamp (lib/platform/entitlement/offline-key.ts,
 * byte-identical, ONE statement per read); web = the store's cached answer +
 * the control-plane stamp + the invite's beta grant (lib/platform/entitlement/store.ts).
 * cache(): one evaluation per request no matter how many gates render.
 */
export const getEntitlement = cache((): Entitlement & { enforcement: typeof LICENSE_ENFORCEMENT } =>
  edition() === "web" ? storeSource.current() : offlineKeySource.current(),
);
