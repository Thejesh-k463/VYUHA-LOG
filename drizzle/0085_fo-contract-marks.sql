-- v4.9.0 W2.0 (FE-02, design review W2-B) — fo_contract_marks: NSE's F&O
-- bhavcopy, one row per contract per trading day, keyed by the CONTRACT (never
-- a broker's tradingsymbol spelling).
--
-- MARKET DATA: no account_id, no trade_id (invariant 8 has nothing to own; Trash,
-- delete, merge and account-delete do not apply). In BACKUP_TABLES beside
-- price_history, no envelope version bump (the per-key rationale).
--
-- `strike_paise` is an INTEGER key (24000.0 vs 24000 must be ONE strike — REAL
-- equality is what broke); NULL for a future. Every price (`cls_pric`,
-- `sttlm_pric`, `opn_pric`, `prvs_clsg_pric`) is a per-unit REAL level
-- (invariant 1). Both expiries are kept: `xpry_dt` as NSE names it and
-- `actl_xpry_dt` (FininstrmActlXpryDt) for a holiday-shifted expiry.
--
-- THE KEY. The review's UNIQUE(trad_dt, tckr_symb, instr, actl_xpry_dt,
-- strike_paise, optn_tp) is written over coalesce(strike_paise, -1) and
-- coalesce(optn_tp, ''): SQLite treats NULLs as DISTINCT in a UNIQUE index, so
-- the plain six-column key let the SAME future (strike and option type NULL)
-- insert twice — a re-fetch would have doubled every futures row
-- (tests/migration-0084-0088.test.ts pins it). The NULLs stay NULLs in the row;
-- only the index folds them. No CHECK on `instr` / `optn_tp`: an unexpected NSE
-- code is refused by the job's validation, not by a constraint that fails a
-- whole day's insert.
--
-- Consent (FE-02/03 "Consent"): three MACHINE-STATE settings columns, all in
-- SETTINGS_MACHINE_COLUMNS and outside the settings baseline —
--   fo_marks_enabled      the opt-in switch, OFF by default (NOT NULL, blanks to off);
--   nse_data_ack_version  the accepted NSE-data disclosure version (integer, the
--                         telegram_ack_version shape; NULL = never accepted), shared
--                         by the F&O marks and the F&O ban list (0086);
--   last_fo_marks_date    job bookkeeping, the once-per-day stamp.
--
-- Hand-written, no drizzle-kit snapshot (AGENTS.md: 0027+), journal entry added.
CREATE TABLE `fo_contract_marks` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `trad_dt` text NOT NULL,
  `tckr_symb` text NOT NULL,
  `instr` text NOT NULL,
  `xpry_dt` text NOT NULL,
  `actl_xpry_dt` text NOT NULL,
  `strike_paise` integer,
  `optn_tp` text,
  `cls_pric` real,
  `sttlm_pric` real,
  `opn_pric` real,
  `prvs_clsg_pric` real,
  `ttl_tradg_vol` integer,
  `new_brd_lot_qty` integer,
  `source_sha256` text NOT NULL,
  `created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fo_contract_marks_uq` ON `fo_contract_marks` (`trad_dt`, `tckr_symb`, `instr`, `actl_xpry_dt`, coalesce(`strike_paise`, -1), coalesce(`optn_tp`, ''));
--> statement-breakpoint
CREATE INDEX `fo_contract_marks_symbol_expiry_idx` ON `fo_contract_marks` (`tckr_symb`, `actl_xpry_dt`);
--> statement-breakpoint
CREATE INDEX `fo_contract_marks_trad_dt_idx` ON `fo_contract_marks` (`trad_dt`);
--> statement-breakpoint
ALTER TABLE `settings` ADD COLUMN `fo_marks_enabled` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `settings` ADD COLUMN `nse_data_ack_version` integer;
--> statement-breakpoint
ALTER TABLE `settings` ADD COLUMN `last_fo_marks_date` text;
