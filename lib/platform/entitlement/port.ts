/**
 * v5.0 W3a (D-CONTROL) — the entitlement port (R2 §2.3): one SYNC source per edition, so the 36
 * `getEntitlement` readers stay synchronous and unchanged. Types only.
 *
 *   offline-key  desktop: the signed licence key + the journal's trial stamp (./offline-key.ts)
 *   store        web: the store's cached answer + the control-plane trial stamp + the invite's beta grant
 *                (./store.ts; maths in the pure ./evaluate.ts)
 */
import type { Entitlement, LicenseEnforcement } from "@/lib/license";

/** The store's GET /api/entitlements/:sub document, kept verbatim in entitlements.doc_json. */
export interface StoreEntitlementDoc {
  v: 1;
  sub: string;
  asOf: string;
  products: {
    product: "vyuha-web" | "vyuha-desktop" | "complete";
    tier: string;
    state: "active" | "revoked" | "expired";
    expiresAt: string | null;
    orderId: string;
  }[];
  /** IGNORED (R2-REVIEW revision 2): owner E6's trial is the control-plane stamp, edition-neutral. */
  trial?: { startedAt: string; endsAt: string } | null;
}

export type EntitlementAnswer = Entitlement & { enforcement: LicenseEnforcement };

export interface EntitlementSource {
  readonly kind: "offline-key" | "store";
  current(): EntitlementAnswer;
}
