/**
 * v5.0 W3a (D-CONTROL) — the control plane's tables as typed row shapes, mirroring
 * drizzle-control/0000_control.sql column for column (tests/control-plane.test.ts compares the two
 * against `PRAGMA table_info` of a migrated file, so neither side can drift alone).
 *
 * The control code uses prepared SQL on one better-sqlite3 connection (./db.ts): every statement is a
 * PK read or a guarded single-row write, and the SQL reads closer to the migration than a builder would.
 */
export const CONTROL_COLUMNS = {
  tenants: [
    "tenant_id",
    "iss",
    "sub",
    "status",
    "created_at",
    "last_seen_at",
    "invite_id",
    "pro_trial_started_at",
    "deletion_requested_at",
    "purge_after",
    "purged_at",
    "purge_receipt",
  ],
  invites: ["id", "code_sha256", "created_at", "expires_at", "beta_pro_until", "redeemed_by", "redeemed_at"],
  entitlements: ["tenant_id", "doc_json", "fetched_at", "attempted_at", "last_error", "next_due_at"],
  sessions: ["sid_sha256", "tenant_id", "created_at", "expires_at", "last_seen_at", "revoked_at"],
  ai_trial_ledger: ["tenant_id", "ist_day", "calls", "input_tokens", "output_tokens", "cost_micro_usd"],
  checkout_locks: ["tenant_id", "envelope_id", "device_label", "checked_out_at", "book_sha256"],
  access_log: ["id", "at", "tenant_id", "kind", "ip", "detail"],
} as const;

export type TenantStatus = "active" | "deletion-pending" | "purged";

export interface TenantRow {
  tenant_id: string;
  iss: string;
  sub: string;
  status: TenantStatus;
  created_at: string;
  last_seen_at: string;
  invite_id: number | null;
  pro_trial_started_at: string | null;
  deletion_requested_at: string | null;
  purge_after: string | null;
  purged_at: string | null;
  purge_receipt: string | null;
}

export interface InviteRow {
  id: number;
  code_sha256: string;
  created_at: string;
  expires_at: string;
  beta_pro_until: string | null;
  redeemed_by: string | null;
  redeemed_at: string | null;
}

export interface EntitlementRow {
  tenant_id: string;
  doc_json: string | null;
  fetched_at: string | null;
  attempted_at: string | null;
  last_error: string | null;
  next_due_at: string;
}

export type AccessKind =
  | "sign-in"
  | "sign-in-refused"
  | "sign-out"
  | "session-revoked"
  | "entitlement-refresh"
  | "export"
  | "delete-request"
  | "delete-cancel"
  | "purge"
  | "admin";
