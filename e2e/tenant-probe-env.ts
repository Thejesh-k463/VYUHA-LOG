// v5.0 W1 (B-SPIKE) — shared constants of the tenancy spike (playwright.tenant.config.ts and
// e2e/z-tenant-context.spec.ts). Tenant ids and the root mirror scripts/tenant-probe-setup.mjs,
// which provisions them before the servers start.
import os from "node:os";
import path from "node:path";

export const TENANT_A = "aaaaaaaaaaaaaaaaaaaaaaaaaa";
export const TENANT_B = "bbbbbbbbbbbbbbbbbbbbbbbbbb";
/** A TEST key — never a deployment value. */
export const PROBE_HEADER_KEY = "vyuha-tenant-probe-test-key";
export const PROBE_ROOT = path.join(os.tmpdir(), "vyuha-tenant-probe");
/** 3011 (web) is the brief's port; 3012 (desktop edition) is this spike's own choice. Neither is e2e's 3100. */
export const WEB_PORT = 3011;
export const DESKTOP_PORT = 3012;
/** Set by playwright.tenant.config.ts: the default e2e config (dev server on 3100) skips the spec. */
export const PROBE_SPEC_FLAG = "VYUHA_TENANT_PROBE_SPEC";
