-- v4.9.0 W2.0 (FE-01, design review W2-A) — trade_tickets: a plan written down
-- BEFORE the fill, so "planned" can be PROVEN rather than claimed.
--
-- ACCOUNT-OWNED: `account_id` NOT NULL with NO default — every write resolves a
-- real account through getWriteAccountId() (invariant 9; precedent
-- capital_goals). Registered in tests/account-isolation.test.ts OWNERS.
--
-- IMMUTABLE after the write except the link (matched_*), the grade (grade*),
-- the thesis and the cancel stamp: editable levels would be a forged "planned".
-- `created_at` is UTC datetime('now') and never rewritten; `valid_through` is an
-- IST date (default the day of writing, set by the writer).
--
-- Invariant 1: `risk_amount_paise` is MONEY (moneyPaise, rupees at runtime) and
-- NULL unless the user typed a rupee budget — NULL is not 0. Every level
-- (planned entry / SL / target, qty, decision price, strike) is a REAL level.
-- `decision_price` is the local quote at write time or NULL ("—"), never the
-- typed entry.
--
-- One-to-one: a trade is linked by at most ONE ticket — partial UNIQUE on
-- matched_trade_id WHERE NOT NULL (an unlinked ticket is NULL, many allowed).
-- No foreign key (the schema has none; lifecycle sites handle links explicitly).
-- The verdict (planned / timing unproven / after) is DERIVED at read time and
-- never stored.
--
-- Hand-written, no drizzle-kit snapshot (AGENTS.md: 0027+), journal entry added.
CREATE TABLE `trade_tickets` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `account_id` integer NOT NULL,
  `created_at` text DEFAULT (datetime('now')) NOT NULL,
  `symbol` text NOT NULL,
  `isin` text,
  `segment` text NOT NULL,
  `exchange` text,
  `side` text NOT NULL CHECK (`side` IN ('long', 'short')),
  `contract_expiry` text,
  `strike` real,
  `option_type` text,
  `planned_entry` real,
  `planned_sl` real,
  `planned_target` real,
  `planned_qty` real,
  `decision_price` real,
  `decision_price_at` text,
  `risk_amount_paise` integer,
  `valid_through` text NOT NULL,
  `thesis` text,
  `matched_trade_id` integer,
  `match_source` text CHECK (`match_source` IS NULL OR `match_source` IN ('auto', 'manual')),
  `auto_match_off` integer DEFAULT 0 NOT NULL,
  `matched_at` text,
  `grade` text,
  `grade_note` text,
  `graded_at` text,
  `cancelled_at` text,
  `updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `trade_tickets_account_created_idx` ON `trade_tickets` (`account_id`, `created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `trade_tickets_matched_trade_uq` ON `trade_tickets` (`matched_trade_id`) WHERE `matched_trade_id` IS NOT NULL;
