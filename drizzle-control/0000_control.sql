-- v5.0 W3a (lane D-CONTROL, R2 §2.2 as revised by R2-REVIEW) — the web edition's CONTROL PLANE.
-- A separate SQLite file (VYUHA_CONTROL_DB, web only), never a table inside a user's journal: a restore
-- or a sync check-in of the journal must not reset the trial, the grace or the deletion clock.
-- Hand-written like drizzle/ 0027+, journal entry added by hand; 0001+ is W5's. No money column.
-- tenant_id = base32(sha256(iss|sub))[0..26] (deterministic, R2-REVIEW revision 3): a purged sub that
-- returns lands on the SAME id, so the row stays ('purged') and re-joining needs a new invite.
CREATE TABLE `invites` (
  `id` integer PRIMARY KEY NOT NULL,
  `code_sha256` text NOT NULL UNIQUE,
  `created_at` text NOT NULL,
  `expires_at` text NOT NULL,
  `beta_pro_until` text,
  `redeemed_by` text REFERENCES `tenants`(`tenant_id`),
  `redeemed_at` text
);
--> statement-breakpoint
CREATE TABLE `tenants` (
  `tenant_id` text PRIMARY KEY NOT NULL,
  `iss` text NOT NULL,
  `sub` text NOT NULL,
  `status` text NOT NULL CHECK (`status` IN ('active','deletion-pending','purged')),
  `created_at` text NOT NULL,
  `last_seen_at` text NOT NULL,
  `invite_id` integer REFERENCES `invites`(`id`),
  `pro_trial_started_at` text,
  `deletion_requested_at` text,
  `purge_after` text,
  `purged_at` text,
  `purge_receipt` text,
  UNIQUE (`iss`, `sub`)
);
--> statement-breakpoint
CREATE TABLE `entitlements` (
  `tenant_id` text PRIMARY KEY NOT NULL REFERENCES `tenants`(`tenant_id`),
  `doc_json` text,
  `fetched_at` text,
  `attempted_at` text,
  `last_error` text,
  `next_due_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
  `sid_sha256` text PRIMARY KEY NOT NULL,
  `tenant_id` text NOT NULL REFERENCES `tenants`(`tenant_id`),
  `created_at` text NOT NULL,
  `expires_at` text NOT NULL,
  `last_seen_at` text NOT NULL,
  `revoked_at` text
);
--> statement-breakpoint
CREATE INDEX `sessions_tenant` ON `sessions` (`tenant_id`);
--> statement-breakpoint
CREATE TABLE `ai_trial_ledger` (
  `tenant_id` text NOT NULL REFERENCES `tenants`(`tenant_id`),
  `ist_day` text NOT NULL,
  `calls` integer NOT NULL DEFAULT 0,
  `input_tokens` integer NOT NULL DEFAULT 0,
  `output_tokens` integer NOT NULL DEFAULT 0,
  `cost_micro_usd` integer NOT NULL DEFAULT 0,
  PRIMARY KEY (`tenant_id`, `ist_day`)
);
--> statement-breakpoint
CREATE TABLE `checkout_locks` (
  `tenant_id` text PRIMARY KEY NOT NULL REFERENCES `tenants`(`tenant_id`),
  `envelope_id` text NOT NULL,
  `device_label` text,
  `checked_out_at` text NOT NULL,
  `book_sha256` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `access_log` (
  `id` integer PRIMARY KEY NOT NULL,
  `at` text NOT NULL,
  `tenant_id` text,
  `kind` text NOT NULL CHECK (`kind` IN ('sign-in','sign-in-refused','sign-out','session-revoked','entitlement-refresh','export','delete-request','delete-cancel','purge','admin')),
  `ip` text,
  `detail` text
);
--> statement-breakpoint
CREATE INDEX `access_log_at` ON `access_log` (`at`);
