-- v4.9.0 W2.0 (TX-14, design review W2-A) — ca_packets: one row per CA packet
-- generated, per TAX PERSON and FY, holding HASHES ONLY so "changed since" can
-- be recomputed and compared (whole / per sheet / per row).
--
-- NO account_id: a packet belongs to a tax person (lib/queries/tax-scope.ts,
-- the one deliberate widening of invariant 8), named by `person_key` with the
-- account set it covered in `account_ids_json`; a differing set reads "scope
-- changed". Named in prose beside tax-scope in tests/account-isolation.test.ts.
-- NO money columns: `row_hashes_json` maps a row key to a hash, no figures.
-- `audit_high_water_id` is the audit_log id at generation (NULL = none), used
-- only to EXPLAIN changes, never to detect them. In BACKUP_TABLES (the user's
-- record of what they handed their CA).
--
-- Hand-written, no drizzle-kit snapshot (AGENTS.md: 0027+), journal entry added.
CREATE TABLE `ca_packets` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `person_key` text NOT NULL,
  `person_label` text NOT NULL,
  `account_ids_json` text NOT NULL,
  `fy` text NOT NULL,
  `generated_at` text DEFAULT (datetime('now')) NOT NULL,
  `app_version` text,
  `layout_version` integer,
  `cells_sha256` text NOT NULL,
  `sheet_hashes_json` text NOT NULL,
  `row_hashes_json` text NOT NULL,
  `audit_high_water_id` integer
);
--> statement-breakpoint
CREATE INDEX `ca_packets_person_fy_idx` ON `ca_packets` (`person_key`, `fy`);
