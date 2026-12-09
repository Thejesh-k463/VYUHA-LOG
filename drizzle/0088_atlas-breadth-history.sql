-- v4.9.0 W2.0 (FE-04, design review W2-B) — atlas_breadth_history: the market
-- breadth INPUTS per session, so a trade's entry regime can be read for the
-- session before its entry long after atlas_daily (which keeps only recomputed
-- sessions) has moved on.
--
-- A DERIVED CACHE like atlas_daily / clinic_cache: written by the Atlas refresh
-- for every session the stored bars can produce, bound to those bars by
-- `input_checksum`; ratios are ppm INTEGERS, counts plain integers, NULL = not
-- computable (never 0). The regime LABEL is never stored — it is re-derived at
-- read time under the CURRENT thresholds and printed with them (review A3).
-- NO account_id. NOT in BACKUP_TABLES (rebuilt from price_history; named in
-- EXCLUDED in tests/backup-format.test.ts).
--
-- Hand-written, no drizzle-kit snapshot (AGENTS.md: 0027+), journal entry added.
CREATE TABLE `atlas_breadth_history` (
  `as_of` text PRIMARY KEY NOT NULL,
  `above_sma50_ppm` integer,
  `net_high_low` integer,
  `coverage_ppm` integer,
  `spec_version` text NOT NULL,
  `input_checksum` text NOT NULL,
  `generated_at` text DEFAULT (datetime('now')) NOT NULL
);
