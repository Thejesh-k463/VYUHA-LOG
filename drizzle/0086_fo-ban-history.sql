-- v4.9.0 W2.0 (FE-03, design review W2-B) — the F&O ban list as a DATED HISTORY.
--
--   fo_ban_days    one row per trading day whose file was READ and VALIDATED:
--                  status 'listed' (securities named) or 'nil' (NSE stated the
--                  list is empty). A day with NO row is UNKNOWN — a failed or
--                  missing download is never written, so it can never read as
--                  "not banned" (the defect: a failed fetch written as an
--                  empty ban day erased the ban).
--   fo_ban_history one row per (trade_date, symbol) named in a 'listed' file.
--
-- MARKET DATA: no account_id (invariant 8 has nothing to own; no Trash/delete
-- entries). Both in BACKUP_TABLES (the user may have uploaded files that cannot
-- be fetched again), no envelope version bump.
--
-- Consent: `fo_ban_enabled` (opt-in, OFF; NOT NULL, blanks to off) and
-- `last_fo_ban_date` (job bookkeeping) are MACHINE STATE in
-- SETTINGS_MACHINE_COLUMNS; the disclosure ack is 0085's nse_data_ack_version.
--
-- Hand-written, no drizzle-kit snapshot (AGENTS.md: 0027+), journal entry added.
CREATE TABLE `fo_ban_history` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `trade_date` text NOT NULL,
  `symbol` text NOT NULL,
  `source_sha256` text NOT NULL,
  `fetched_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fo_ban_history_uq` ON `fo_ban_history` (`trade_date`, `symbol`);
--> statement-breakpoint
CREATE TABLE `fo_ban_days` (
  `trade_date` text PRIMARY KEY NOT NULL,
  `status` text NOT NULL CHECK (`status` IN ('listed', 'nil')),
  `source_sha256` text NOT NULL,
  `fetched_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `settings` ADD COLUMN `fo_ban_enabled` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `settings` ADD COLUMN `last_fo_ban_date` text;
