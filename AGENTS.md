<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->


# Verify with `npm run verify`, not just tests

`npm run typecheck && lint && test` all pass on code that **cannot be bundled**. Client components
import `lib/license.ts`, so anything in its import graph must stay browser-safe — a `node:child_process`
import there fails only at `next build`, which is what `npm run verify` adds. CI runs the build too, so
this is about catching it before the push, not instead of CI.


# End-of-session drift check

`npm run drift:close-out` (structural half: `npm run drift`, also run by `tests/state-drift.test.ts`
in CI — on code pushes only: since 2026-12-11 a push touching only STATE / its archive / DECISIONS / LEDGER starts no
CI run, so close-out itself also runs `tests/state-drift.test.ts` and `tests/privacy-feed-disclosure.test.ts`) re-derives from the tree what the hand-off docs CLAIM: the four version strings, the newest
migration vs `drizzle/meta/_journal.json` vs STATE §0, every backticked path and `npm run <name>`
cited in AGENTS.md / README.md / STATE §0, the test-file / spec / flow counts on disk, README's test
count against STATE §0's raw gate line, every cited sha, the archive's append-only-ness and
DECISIONS being no older than STATE. Each check reads its two sides from DIFFERENT sources, and
prints SKIP with a reason rather than PASS when it cannot derive a fact. **When it goes red, fix the
DOC — never the check** (a self-agreeing README guard is how "9745 tests" outlived ~1,000 tests).

**The prose half is NOT optional either (owner, 2026-09-23: "every session, at the end or whenever best suited").**
The executable check cannot read a sentence, so every session that changes a doc ALSO runs ONE bounded
`doc-auditor` pass (on Opus — owner ruling 2026-09-25, no Haiku anywhere, every project; ≤ 40 tool calls, findings only — it edits nothing) over the files the
session touched plus the four live docs (STATE §0–§3, AGENTS.md, CLAUDE.md, README.md's top) and the
release copy when a version changed. Hunt list: a superseded version called current; a feature described
as dormant/off that is on (auto-close); a rate key without `plan`; tax described per account; a stale
count in prose; a skill telling a session to do what the owner reserved. A CONFIRMED finding is fixed
in the doc THAT session and, where a command can re-derive it, becomes a new check in
`scripts/state-drift-check.mjs`. Record "prose pass: N files / M findings / K tool calls" in the
close-out DECISIONS entry — a session that cannot cite that line did not run it.


# Invariants — breaking these reintroduces bugs that were expensive to find

1. **Money is integer paise in the DB, rupees at runtime.** The `moneyPaise` custom type converts
   at the column boundary, so call sites work in rupees. Converting *again* in application code is
   a 100× bug — it has happened once and was caught only by checking against real data, not by
   unit tests. Per-unit PRICES (average prices, SL/TSL/target, strike, FMV) deliberately stay REAL:
   they are levels, and rounding them would corrupt qty × price recomputation.
2. **Pure modules stay pure.** `lib/{engine,analytics,risk,domain}` import no DB and no React, so
   they can be exhaustively unit-tested. DB access lives behind `lib/queries/*` (server-only).
   Write the maths there first, unit-test it, then wrap it for the UI.
   **The one deliberate exception is `lib/engine/rates-db.ts`** — it is `server-only` and reads
   `charge_config` so the engine can be fed real rates (invariant 3). It is named `-db.ts` for
   exactly that reason; the pure half is `lib/engine/rates.ts`. Do not add a second exception
   without renaming it the same way.
3. **The charges engine reads rates ONLY from `charge_config`** (broker × plan × segment × exchange,
   effective-dated — the key gained `plan` in v4.5.0 wave U, `chargeConfig.plan` in `lib/db/schema.ts`).
   Never hard-code a statutory rate in logic. STT/CTT and stamp duty round to the rupee.
4. **Staged positions: weighted-average pricing, FIFO quantity consumption, R frozen at the first
   entry.** All three are independent and deliberate — see the header of `lib/domain/staged.ts`.
   Remaining tranche prices will *not* sum to the remaining cost basis; that is asserted in tests
   so nobody "fixes" it later. **Weighted average is for P&L only; tax rows are FIFO** (`basis: "fifo"`,
   `lib/analytics/realised-rows.ts`; v4.9.0 A4 — capital reads `"average"`, tax / AIS / harvest / advance-tax read `"fifo"`).
5. **The parent `trades` row always holds the aggregate.** Legs are additive detail; every report,
   tracker and tax pack reads the flat row and needs no knowledge that legs exist.
6. **Never fabricate a denominator.** Share cards return "—" rather than invent a capital base;
   mistake economics report the expectancy *gap*, not counterfactual P&L; the ITR schedule export
   emits blank rather than 0 for anything it cannot derive.
7. **The core journal is never gated.** `PRO_FEATURES` covers analytics only — a user's own record
   of their trades is not held hostage.
8. **Every account-scoped read goes through `getSelectedAccountId()`**, applying
   `accountId > 0 ? filter : all`. A query that forgets it merges two books into one tax pack or
   expectancy figure, and *nothing on screen looks broken*. `tests/account-isolation.test.ts` reads
   the `account_id` columns out of SQLite and fails on any table that gains one without a scoped read.
   **The first deliberate widening is `lib/queries/tax-scope.ts`** (v4.5.0 wave TP) — the TAX surfaces
   read every account of ONE tax person (`accounts.tax_identity`), starting from
   `getSelectedAccountId()`; it is registered and behaviourally pinned in
   `tests/account-isolation.test.ts`. So the illustration above cuts both ways: "merges two books
   into one tax pack" is the INTENDED behaviour for one person and a defect across two.
   **The second deliberate widening is the s.194 dividend-TDS total** (v4.9.0 fix wave, MB-F2): `dividendPersonResolver` in
   `lib/corporate-actions-apply.ts` and `getDividendLedgerForTds` in `lib/queries/data-quality.ts` count one shareholder's
   dividends across every account of its tax person (`taxPersonKey`, archived included), because the threshold is the
   person's; the Data Quality read starts from `getSelectedAccountId()` and flags only the selected scope, and every write
   still lands in the holding's own account — named in `tests/account-isolation.test.ts`, behaviour pinned in
   `tests/dividend-tds-person.test.ts`.
9. **0 is a view, not a place.** The aggregate "All accounts" selection can never receive a write.
   `getWriteAccountId()` resolves it and validates any explicit id against the accounts table.
10. **Restore leaves the journal intact on any failure.** Attachments are staged before the DB
    transaction, the table swap is one transaction, and the directory is swapped only after it
    commits. Attachments are replaced *only* when the backup carries some: an orphaned file is
    invisible and reclaimable, a deleted screenshot is gone.


# Conventions

- **Check `docs/DECISIONS.md` before changing a constant that looks arbitrary,
  or before re-measuring something.** It records what was measured, and why the
  obvious alternative loses. Append to it when you measure something or
  deliberately deviate from a spec or default.

- **Never silence `react-hooks/set-state-in-effect` — derive instead.** A synchronous
  `setState` inside a `useEffect` keyed on other state broke the Trades view filter outright under
  the React Compiler: the select stopped receiving changes, with no error anywhere. The fix was to
  delete the state-sync entirely and derive (`visibleSelected = selected ∩ visibleRows` at render
  time). If you find yourself resetting state in an effect, the state is probably derivable.
- **localStorage goes through `components/layout/use-stored-value.ts`** — `useStoredValue(key)` to
  read (hydration-safe: the server snapshot is null, so defaults render and the stored value lands
  after hydration), `writeStored(key, value)` to write (it notifies same-document readers; the DOM
  `storage` event fires only in OTHER documents). Keys are `vyuha-…` kebab-case, parameterised with
  a `:suffix` (`vyuha-import-mapping:${broker}`), and stored JSON wears a versioned envelope
  `{v:1, …}` so a future shape is discarded rather than mis-read. The older
  `Promise.resolve().then(setState)` mount-restore (sidebar, column-mapper) remains acceptable for
  one-shot restores.
- **Charts that reach paper stay recharts.** The `@media print` palette re-themes SVG through CSS
  custom properties; canvas (lightweight-charts) rasterises its draw-time colours and prints a dark
  chart on a white page. lightweight-charts is for screen-only surfaces (the trade replay), and it
  renders an INVISIBLE series — no throw, no warning — if handed a colour it cannot parse
  (`color-mix()`, `oklch()`, unresolved `var()`); chart tokens must be literal colours
  (`tests/skin.test.ts` asserts this).
- **Settings/editor writes use route handlers + client `fetch` + `router.refresh()`, NOT server
  actions.** Server actions auto-refresh the current route, which remounts sibling client
  components and silently resets their state. This broke the charge-editor row selection and made
  the settings theme appear to revert.
- **Origin and Host checks go through `lib/security/same-origin.ts`; never inline a copy.** Since v4.9.0
  (SE-01) the proxy runs on every request and refuses a Host outside localhost / 127.0.0.1 / [::1] (any port) or an
  absent one with 403 `FOREIGN_HOST` (DNS rebinding); the routes that check Origin import the same module.
- **Tailwind v4 theme overrides must live inside `@layer base`.** Unlayered custom-property
  overrides are dropped by Lightning CSS. The light theme and colorblind palette in
  `app/globals.css` are layered for this reason.
- **`lib/import/registry-meta.ts` is the ONLY source of truth for what can be imported**, and
  `lib/import/detect.ts` re-exports it (`IMPORT_SOURCES`, `dropzoneHint`) — so import from
  whichever reads better, but change only the registry. The dropzone
  hint is generated from the registry (`dropzoneHint()`), never hand-written — two literal strings
  had drifted until the screen advertised three brokers while the code read five, and a user
  reasonably reported the feature as broken. `tests/import-registry.test.ts` fails if the copy stops
  deriving from the registry.
- **A broker-named parser must see the broker's NAME before it claims a file.** Tradebook *shape*
  (a symbol column, a side column, buy/sell values) is common to every Indian broker, so scoring on
  shape alone makes a parser claim other brokers' files: `detectFor` in `angelone-upstox.ts` used to
  return 0.2 for any CSV with a "Scrip" column, and `detectZerodha` scored the word "tradebook" in a
  filename plus `symbol`+`isin` shape — which imported a Groww order history as Zerodha, priced at
  Zerodha's rates (2026-08-12). Require the filename or an in-content fingerprint; the verified
  fingerprint per format lives in `docs/BROKER_FORMATS.md`, and
  `tests/import-detection-matrix.test.ts` pins the full cross-broker refusal matrix against
  redacted copies of real exports. A file that names no broker belongs to the generic column
  mapper, where the user says whose it is — a question is always better than a confident wrong
  answer.
- **Never invent a parser for a format nobody has published — a VERIFIED REAL EXPORT is what
  "published" means.** Kotak Neo and Sahi document their export columns nowhere, so their
  files belong to `lib/import/generic-map.ts`, which asks; it refuses a row it cannot read rather
  than coercing a bad cell to 0, because a trade for zero shares at zero rupees is worse than no
  trade. Fyers (`fyers-tradebook`, `fyers-realised-pnl`) and Nuvama (`nuvama-pnl-report`) are
  built from real exports — F&O and MCX verified, equity rows UNVERIFIED. Paytm Money and Upstox
  (including `upstox-ledger`) are verified against the brokers' own figures:
  `tests/golden-books.test.ts` pins Upstox to the paisa (realised P&L: gross −1.05, net −4.28,
  charges 3.23, Upstox's own stated figures; the trade report: 11 executions → 5 positions, net
  −443.14, our arithmetic), and both reconciliations are recorded in docs/DECISIONS.md.
- **Every DB-reading page/layout is `force-dynamic`.**
- **Native/heavy modules are `serverExternalPackages`** in `next.config.ts`: `better-sqlite3`,
  `pdf-parse`.
- **Capital compounding** uses `settings.pnlRolledIn` to avoid double-counting realised P&L already
  added to capital.
- After any schema change: `npm run db:generate` then `npm run db:migrate`. Migrations 0027+ are
  hand-written (no drizzle-kit snapshots) — follow that pattern and add a `drizzle/meta/_journal.json`
  entry.


# Adding a dependency

**Never add an AGPL (or GPL) dependency, and never bundle, vendor or link AGPL code.** OpenAlgo
(AGPL-3.0) is reached ONLY over HTTP/WebSocket as a separate program the user installs and runs
themselves; broker SDKs are not dependencies either — broker APIs are called as REST from
TypeScript (the Fyers, Kotak Neo and Nuvama SDKs are MIT/ISC, but a REST call needs none).
Shepherd.js is AGPL and is rejected (LEDGER R-3).

**Never let npm rewrite `package-lock.json` — not even plain `npm install`.** On this dependency
graph a plain `npm install <pkg>` (fully installed tree, no flags) deterministically prunes
vitest's nested `esbuild@0.28.x` and its 26 `@esbuild/*` platform entries from the lock. That is
not a benign dedupe: vitest's `vite` requires `esbuild ^0.27||^0.28`, so the prune leaves it
resolving to the top-level 0.25.x — `npm ls esbuild` reports ELSPROBLEMS and `npm ci` fails on
EVERY platform, Windows included. Procedure that works (used for lightweight-charts):

1. Let npm generate a lock once (to get the registry `integrity` hashes), save it aside.
2. `git checkout package-lock.json`, then splice ONLY the new package's `packages` entries plus the
   root `dependencies` line onto HEAD's lock — **preserving existing key order** (npm collates `_`
   differently from `Array.sort`; a global re-sort silently rewrites unrelated entries).
3. Prove it: `npm ci` clean, `npm ls esbuild` resolves, and
   `git diff --numstat package-lock.json` shows additions only.

Full narrative: docs/DECISIONS.md 2026-08-10.


# Testing

Almost every test runs against pure modules with no database — that is why the suite finishes in
seconds. Two things cannot be tested that way, because the behaviour under test *is* the I/O:

- **`tests/helpers/temp-db.ts`** opens a throwaway migrated SQLite file for those cases. It sets
  `VYUHA_DB_PATH` before the first dynamic `import("@/lib/db")`; a static import anywhere in the
  module graph binds the connection first, and the helper throws rather than let a test assert
  against the wrong database.
- **One temp database per FILE.** Vitest gives one module registry per file and `lib/db` caches its
  connection on `globalThis`, so a second `openTempDb()` in the same file reuses the first. If a
  test needs a second database, it needs a second file.
- **The Windows CI runner is > 15× slower than a dev machine on SQLite-file work** (measured 2026-09-11:
  a 318 ms local `it` timed out at vitest's 5 s there, and a `beforeAll` passed 30 s). A test that
  builds many databases — a scenario sweep, a mutant table — gives each scenario an in-memory copy
  (`tpl.serialize()` once, `new Database(buffer)` per scenario; ATTACH of a template FILE still
  works from it), builds its template once per file, and splits sweeps with `it.each`. Budget ≤ 300 ms
  per `it` and ≤ 3 s per hook LOCALLY; a raised timeout needs a comment with the measured local time.

**e2e:** the Playwright suite shares one database across the run and imports are de-duplicated, so
specs must not assume they run first (see `e2e/helpers.ts`). Two rules learned the hard way:

- **Wait for a panel's own fetch before deciding anything.** `StagedPanel` mounts in a loading
  state, so `if (await enable.count())` evaluated too early returns 0, silently skips the click,
  and the failure then surfaces somewhere else entirely. This reddened CI for six releases.
- **Never compare a page count against a whole-database figure.** The trades table is
  account-scoped and view-filtered; a backup dump is every row in every account.
- **A spec that seeds via `ensureTrades` must sort AFTER `import-dashboard.spec.ts`.** Specs run
  alphabetically, and whichever runs first is the one that gets to see "Imported 122 trades" — a
  seeding spec that sorts earlier steals that moment and fails it on a side effect. A `z-` prefix
  is the blunt way to guarantee it, but six existing specs seed without one and are fine purely
  because their names already sort later (`import-split-cockpit`, `nse-map`, `rom-and-drilldown`,
  `staged-position`, `trade-views`, `v297-surfaces`). If you add a spec whose name sorts before
  `import-dashboard`, prefix it.
- **Assert client-restored state with `expect.poll`, never once after `networkidle`.** Saved column
  orders, calculator snapshots and the like are applied by client code after hydration, and
  `networkidle` says nothing about hydration — a single assert reads the default and looks exactly
  like broken persistence (it cost a wrong diagnosis and a revert; DECISIONS.md 2026-08-10).


## Seams and the /live harness (2026-09-06)

When two or more builders own disjoint file sets, the values handed between those sets (props,
query params, API bodies, shared types) are the untested surface: v4.0.0's first-pass money
findings were `side`, a frozen R and `avgEntryP` rounding crossing such seams. Before the audit,
`vyuha-seam-tester` writes `tests/seams-<wave>.test.ts` running both real halves together, red on
either side reverted. `e2e/z-live-desk.spec.ts` is the browser harness for the Live Desk (rows,
j/k geometry under the sticky thead, free-wire gating, Lab hand-off `side`); any change under
`components/live/*` runs it locally before the audit — the scroll fix was wrong twice without it.
Since v4.7.0 C4 the same rule covers `e2e/z-live-positions.spec.ts` (the Positions tab: its own
`aria-label="Positions"` region, the Charts-only keyboard gate, the card, the free-wire payload).

## Invariant guards for identity, IPO-link, Trash, merge and MTF work (2026-09-15)

Four tests exist because the v4.3.0 fix waves kept re-introducing the same two classes — a value written under one rule
and read under another, and a stateful sequence nobody enumerated. They run in the seam pass of every wave and gate any
change under `lib/queries/{ipos,capital,tax-itr,tax-scope,delete,account-delete}.ts`, `lib/trash.ts`, `lib/import/commit.ts`,
`lib/jobs/mtf-accrual.ts`, `lib/analytics/positions.ts` and `app/api/ipos/route.ts`:

- `tests/oracle-counted-once.test.ts` — over one seeded book (`tests/helpers/oracle-book.ts`), every realised sale is
  counted exactly once in EVERY consumer (capital, tax pack, ITR export, both AIS sides, the /trades KPI) in EVERY view,
  after each operation of a delete / restore / merge / un-merge / re-import / sync table.
- `tests/harness-book-sequences.test.ts` — every ordered pair of book operations (`tests/helpers/book-ops.ts`) plus the
  triples this release's findings came from, under six invariants: recoverable-once, counted-once, book = statement,
  no account 0, parent = legs, no NaN.
- `tests/readers-follow-writers.test.ts` — an AST scan (the TypeScript compiler API) of lib/ app/ components/ against
  the registry in `tests/helpers/field-rules.ts`: a nullable money field is read by its writer's rule (`?? estimate`,
  never `&& > 0`). Line-based greps missed a read split across lines, a destructured alias and a wrapping helper.
- `tests/preview-equals-save-matrix.test.ts` — every broker × plan × segment × funded state × exit-date shape: the
  dialog preview equals what the save stores, to the paisa.

A red in one of these is a seam defect in the change, never a pin to loosen. A case marked `it.fails` is a RECORDED
defect whose comment names the finding; when a fix turns it green, flip it to `it` in the same commit. A design that
touches these files is reviewed by `.claude/agents/vyuha-design-reviewer.md` before a builder starts, and gets ONE
builder end to end — disjoint files are not disjoint behaviour (`docs/DECISIONS.md` 2026-09-15, "why the fix waves
regressed").


# Brand

The mark (व under an edge-to-edge shirorekha) is generated by `scripts/make-logo.mjs` from glyph
outlines committed in `scripts/glyph-*.{path,json}` — extracted once from Noto Sans Devanagari
(SIL OFL; deliberately NOT a system font, whose licences cover setting type, not owning a mark).
It emits the SVG masters, `src-tauri/icon-source.png`, AND `components/brand/mark.tsx` — never
edit that component by hand, and never render व as a text node anywhere user-visible: on a machine
without a Devanagari font it's a tofu box (the share card once *exported* that box into PNGs).
`npm run desktop:icons` regenerates everything; the old placeholder generator `make-icon.mjs` is
deleted — do not resurrect it.


# Bundled NSE index map

`lib/data/nse-index-map.json` is a SNAPSHOT of NSE's index constituent lists (symbol → official
industry, ISIN, name, thematic memberships, and since v4.0 a `capBand`) — never hand-edited. Its
`asOf` date is shown in the UI (`/instruments`). Two rules the merge code enforces and tests
assert: sector writes are COALESCE (a user's own tag is never overwritten), and theme analytics
label themselves as overlapping lenses (one stock sits in up to ten indices — theme P&L must not be
presented as a partition of the book).

**Two folders, two roles** (v4.0, owner ruling Q46). The builder takes a sectoral source and an
optional size source, and they are different KINDS of fact:

```
node scripts/build-nse-index-map.mjs \
  --src      "T:/Thejesh/CLAUDE-CODE/SENTINEL/bot/sentinel/NIFTY INDICES" \
  --size-src "T:/Thejesh/CLAUDE-CODE/VYUHA/LIVE-DESK-RESEARCH/_data/index-constituents-2026-09-06" \
  [--as-of YYYY-MM-DD] [--captured-at YYYY-MM-DD]
```

`--src` (required) holds the sectoral/thematic `ind_*_list.csv` downloads and feeds
`symbols[SYM].indices[]`. `--size-src` (optional) holds the eight SIZE lists (Nifty 50, Next 50,
100, 200, 500, Midcap 150, Smallcap 250, Microcap 250) and feeds the `sizeIndices` block plus the
per-symbol `capBand` read by `getIndexBandMap()` in `lib/queries/instruments.ts` (keyed by ISIN, the
Atlas's "index membership" lens). **Since v4.6.0 W2 that field is index MEMBERSHIP, not the cap band**
(owner ruling U2): the cap band is AMFI's, from the bundled stock universe (below), and "micro" lives
only in this lens. The JSON field keeps its old name; the code calls it `IndexBand`. `--as-of` dates the SECTORAL snapshot only; `--captured-at` is the build date. A size
list is refused by the sectoral pass even when it sits in `--src` — a 500-name "theme" would swamp
every real one in edge analytics — and Nifty Midsmallcap 400 is ignored outright (it is Midcap 150
+ Smallcap 250 restated). A symbol in two bands takes the LARGER one. The builder drops NSE's `DUMMY*` placeholder rows (v4.9.0).
Current file (as of 2026-12-09, captured 2026-12-10): 62 indices (54 sectoral + 8 size), 1,408 symbols, `capBand`
large 100 / mid 150 / small 250 / micro 250 / unclassified 658, 6 `formerSymbols`; `tests/nse-index-map.test.ts` and
`tests/cap-band.test.ts` pin the shape.

**Every membership row is effective-dated** (owner ruling Q50, a standing rule for all
classification data): `effective_at` = the list's own as-of, `captured_at` = the build date, both
per size index, alongside the top-level `asOf`/`capturedAt` and a `provenance` block.

**The source CSVs and their MANIFEST live OUTSIDE the repo** — raw vendor files are build inputs,
not shipped assets: `T:/Thejesh/CLAUDE-CODE/VYUHA/LIVE-DESK-RESEARCH/_data/index-constituents-2026-09-06/`
(per-file source URL, fetch date, SHA-256 and row count). **Refresh is MANUAL, once per minor
release** (Q52): re-download the lists on the owner's machine and re-run the script.
**The app never contacts niftyindices.com** (Q59) — the fetch is build-time, on the owner's machine,
and v4.0 adds no network host of any kind. Q52's sha256 half is DISCHARGED (v4.6.0 W2, row 10):
`/instruments` shows this map's `asOf` and the sha256 of its canonical JSON (`getMapDigests()` in
`lib/queries/atlas.ts`, the same figure the Atlas prints).


# Bundled ISIN → symbol map

`lib/data/isin-symbols.json` is a SNAPSHOT of every listed equity on both exchanges
(ISIN → ticker), generated by `node scripts/build-isin-symbols.mjs --fetch` — never
hand-edited. `--fetch` downloads NSE's `EQUITY_L.csv`, NSE Emerge's `SME_EQUITY_L.csv` and
BSE's `ListofScripData` API into `.isin-lists/` (gitignored) and rebuilds; the URLs and the
three traps around them live in `SOURCES` in that script. Its `asOf` date is stored in the
file. It exists because Paytm Money states numeric scrip codes, and the index map resolved
only 76 of 215 real ones — all the misses SME.

Rules the code enforces and tests assert: **NSE wins a collision** (one ISIN, two tickers;
every other surface is keyed on the NSE symbol), so NSE files load first and first writer
wins; **active equities only** (a delisted code REISSUED to another company is the silent
two-companies-in-one-position merge this module exists to prevent); the resolution chain is
user instruments → this snapshot → (for a SUPERSEDED ISIN) its successor — the snapshot's own `superseded` map, then the stock universe's `aliases` → bundled index map → keep the code; the index map stays in
the chain as an independent second source; and an EMPTY snapshot must never fail anything —
`tests/isin-bundle-coverage.test.ts` skips rather than reddens when it or the private
fixtures are absent. **`superseded`** (v4.6.0 W2): before overwriting, the build compares with the snapshot it
replaces — an ISIN that vanished while its BSE code (or NSE symbol on the same board) now sits under a new ISIN
of the SAME issuer (ISIN characters 1–7) is recorded old → new and carried forward, because a face-value split
drops the old ISIN while the journal still holds trades under it. A different issuer is never linked.

# Bundled stock universe

`lib/data/stock-universe.json` is a SNAPSHOT of every ISIN in `lib/data/isin-symbols.json` with the
exchanges' own 4-level industry classification and AMFI's cap band (v4.6.0 W2, owner rulings U1–U4) —
never hand-edited, and the app contacts none of its sources. Refresh is MANUAL, once per minor release,
on the owner's machine, in this order (one as-of for both snapshots):

```
node scripts/build-isin-symbols.mjs --fetch --src .isin-lists
node scripts/build-stock-universe.mjs --crawl        # ~60 min, resumable; .universe-cache/ is gitignored
node scripts/build-stock-universe.mjs [--amfi <file.xlsx>]
```

The crawl is polite (0.5 s per host, NSE and BSE in parallel, retry-on-empty, stops on a 403 burst):
NSE `getMetaData` + `getSymbolData` (the SERIES must be right — a wrong one answers 200 with no labels)
and BSE `ComHeadernew` (Node `fetch` only; curl gets an Akamai 403). AMFI's newest
`AverageMarketCapitalization*.xlsx` link is scraped from its categorisation page. Every label is validated
against `scripts/ics-structure-2023-07.json` (12 / 22 / 59 / 197), extracted once from NSE Indices'
structure PDF by `scripts/extract-ics-structure.mjs`; the raw PDF and workbook live OUTSIDE the repo in
`T:/Thejesh/CLAUDE-CODE/VYUHA/LIVE-DESK-RESEARCH/_data/stock-universe-<date>/`. Evidence: research
`VYUHA/LIVE-DESK-RESEARCH/22-V460-BUILD/research/R3-STOCK-UNIVERSE.md`.

Rules the build enforces and `tests/stock-universe.test.ts` asserts: labels are stored as the
STRUCTURE's code (its spelling, after folding punctuation); NSE's ALL-CAPS legacy labels are never used;
the exchanges agree → `nse+bse`, disagree → NSE's label plus a DQ line; **a mixed-case label outside the
structure FAILS the build** (`LABEL_ALLOWLIST` with a reason is the only way past); coverage ≥ 95% of equity
ISINs, exchange agreement ≥ 90%, an AMFI period no older than 7 months — below any floor the build refuses
and the previous snapshot stays. **AMFI's band is THE cap band** (`getCapBandMap()`); NSE Emerge is never
banded (U3: blank + "SME — not ranked by AMFI"); ETFs carry neither (U4 — `etf-list.json` owns them);
REIT/InvIT/SGB/G-sec are out of scope. A changed classification or band becomes a `history` row dated at the
capture that saw it (exchanges publish no reclassification date). `aliases` maps a SUPERSEDED ISIN (a
face-value split) to its successor, and `bundledSymbolByIsin` follows it; every fallback join (by NSE symbol or BSE
ticker) must stay inside ONE issuer or it gives neither a band nor an alias — a ticker is not an identity. The sector chain is: user tag
(never overwritten) → this universe → `sector-map.json` (only where the universe is blank; owner answer
2026-09-25 — retired once DECISIONS records the fallback-only count at about zero) → index map → blank; a ticker takes ONLY its owner's classification (the listing's NSE > Emerge > BSE ranking —
MAL, GSTL, SEL, ZEAL, RAJPUTANA and FOCUS are shared across boards). `/instruments` shows the as-of, the
coverage, the DQ counts and the sha256 of the whole canonical JSON as loaded (`getMapDigests()`, the Atlas's
figure); the file's own `digest` field covers only `taxonomy` / `byIsin` / `aliases`, so the two differ by design.
An absent or empty snapshot is NO universe (`readUniverse` returns null) and never throws.
The builder never aliases an ISIN that is still live in the snapshot (v4.9.0: BSE kept an old ISIN after NSE moved).
Current file (as of 2026-12-09; a FULL fresh crawl — the October cache was set aside — NSE 6,514 calls, BSE 5,437, neither
host stopped, as the shipped `provenance` records): 5,866 ISINs = 4,438 equity + 1,146 SME + 282 ETF;
5,549 of 5,584 equities classified (99.4%: nse+bse 2,448 / bse 2,356 / nse 745); NSE and BSE agree on 98.4% of 2,489
dual-classified (41 disagreements, NSE used; 9 legacy labels); AMFI 30 Jun 2026: large 100 / mid 147 / small 4,519,
no band 584 Emerge / 109 post-period listings / 125 not in AMFI; 47 aliases; 41 history rows; sector-map.json
fallback-only for about 6 ISINs (a 2026-12-10 session count mirroring `classificationEntries`; not yet the "about zero"
that retires it — DECISIONS 2026-10-05 "the data refresh").

# Bundled MTF margins

`lib/data/mtf-margins.json` is a SNAPSHOT of all seven brokers' MTF approved-scrip lists (symbol →
own-margin %, funded flag, ISIN), built from the owner's refresh toolkit output. To refresh:
run `scripts/mtf-toolkit/refresh_mtf.bat` (owner's machine; pulls each broker's own feed, needs
two local inputs for Angel One and Groww — see its README), then
`python scripts/convert-mtf-workbook.py <workbook>` and `node scripts/build-mtf-margins.mjs`.
Rules the code enforces and tests assert: marginPct is always the TRADER'S OWN contribution %;
approved-but-unfunded rows carry 100% (full cash in practice), never an invented funding number;
the resolution chain is upload → bundled list → rule → margin-config → 25% default; Sahi is
declared "no-mtf", not omitted.


# Bundled NSE ETF list

`lib/data/etf-list.json` is a SNAPSHOT of NSE's own published ETF list (`eq_etfseclist.csv`, 368 ETFs as of NSE's Last-Modified 2026-12-07, captured 2026-12-10: ISIN → symbol,
the RAW `ETF Underlying` value, and a `kind` of `equity-oriented` or `other`), built by
`node scripts/build-etf-list.mjs --src <dir>` from a folder the owner downloads — never hand-edited, no network in the
app. Refresh is MANUAL, once per MINOR release (owner ruling T4, 2026-09-22), like the index map. Rules the code enforces
and `tests/etf-class.test.ts` asserts: classification comes from the `ETF Underlying` column ONLY (EQUITY → equity-oriented;
COMMODITY / DEBT / GLOBAL INDICES / Hybrid → other) and **any other value fails the build**; `asOf` is the file's HTTP
`Last-Modified` (NSE states no as-of date), `capturedAt` the build date, with a `provenance` block (URL, sha256, rows) —
`/instruments` shows `asOf` AND the sha256; an EMPTY or absent snapshot returns null and never throws (`lib/engine/etf-class.ts`).
It feeds STT/CTT ONLY, through `etf_equity` / `etf_other` rows of `charge_config` read inside `ratesForTrade` (invariant 3;
`tests/etf-stt.test.ts`), and the capital-gains asset class (`lib/analytics/cg-heads.ts`). The tax HEAD of an `INF` ISIN the
list does not carry, or of a Hybrid underlying, is UNDETERMINED (blank) with a Data Quality warning — never guessed.


# Bundled market calendar

`lib/data/market-calendar.json` is a SNAPSHOT of India's exchange sessions (v4.6.0 W1, owner rulings K1–K3): effective-dated
session rows per market × instrument class (the Closing Auction Session from 2026-08-03, the F&O close at 15:40, the revised
pre-open from 2026-09-07, and SEBI's CAS review from 2026-12-07: CAS matching to 15:45, derivatives to 15:45, expiring index
contracts cease 15:30), the NSE holiday list, special sessions (Budget Sunday, Muhurat — Muhurat 2026's hours are STATED in a
note, not modelled as a session row) and the F&O underlyings that run in the closing auction, effective-dated per `fo_mktlots`
snapshot. Built by `node scripts/build-market-calendar.mjs --src <folder>` from official files downloaded by the owner or,
under his ruling A3 (v4.9.0), by a session, into a folder with a MANIFEST
(`VYUHA/LIVE-DESK-RESEARCH/_data/market-calendar-<date>/`) — never hand-edited, no network in the
app, refreshed manually once per MINOR release and whenever SEBI/NSE change a session. Rules the code enforces and
`tests/market-calendar.test.ts` asserts: every timing, holiday and "is it open" answer goes through
`lib/domain/market-calendar.ts` (a scan fails on a `"15:30"`, `15 * 60`, `330 * 60`, `5.5 * 60` or `+05:30` literal
anywhere else — `lib/domain/trading-day.ts` keeps the ONE IST clock); every session row names its source (the test pins
the sources and their sha256; the anchor refusal is the BUILD's own — `anchor()` in `scripts/build-market-calendar.mjs`
REFUSES when an anchor phrase is missing from that file, and no test reaches it); marks wait for the official close (CAS stock 15:36 / 15:46 from 2026-12-07,
other equity 15:31, derivative 15:45 / 15:50 from 2026-12-07); a special session whose hours are not bundled has no session row (callers refuse, never guess);
past `coversThrough` a weekday is an UNVERIFIED session and Data Quality warns from 60 days before. `/instruments` shows
`asOf`, `coversThrough` and the sources sha256.


# Desktop build and release

- **Desktop** = Next `output: "standalone"` run as a Node sidecar by the Tauri Rust shell. The DB
  lives in OS app-data (`%APPDATA%/in.vyuha.tradejournal`). `scripts/desktop-server.mjs` seeds from
  a bundled template on first run and runs Drizzle migrations on every startup.
- **Build:** `npm run desktop:build` (needs Rust + MSVC; in Git Bash,
  `export PATH="$(cygpath "$USERPROFILE")/.cargo/bin:$PATH"`). It always rebuilds the web bundle —
  do not shortcut it. After a build, confirm `desktop-dist/.next/BUILD_ID` is fresh and grep the
  bundle for a marker of the newest feature; v1.12–v1.20 shipped installers frozen at v1.11.
- **The bundle holds only what is on `scripts/bundle-allowlist.mjs`** (v4.9.0). Next's standalone tracer includes the
  WHOLE project for any route that builds a path from `process.cwd()`; `lib/jobs/snapshots.ts` did, and the assembled
  bundle went from about 190 MB to 656 MB carrying `release-packages/`, every `.ts` source file, the tests and the docs —
  with every check green. `scripts/build-desktop.mjs` now copies ONLY the allowlisted top-level entries out of
  `.next/standalone` and refuses a finished bundle that carries anything else, any TypeScript source, key file, ledger or
  database other than the seed (`tests/bundle-allowlist.test.ts`). **Do not fix a refusal by widening
  `outputFileTracingExcludes`**: a broad list was tried and, under Turbopack, also stripped
  `node_modules/better-sqlite3/{lib,build}` (next.config.ts records it). A new top-level entry the app really needs goes
  on the allowlist, with its reason.
- **The licence chunks are hardened on every bundle** (v4.9.0, owner ruling 2026-12-10). The last step of
  `scripts/build-desktop.mjs` is `scripts/harden-desktop.mjs`: it finds the server chunks that carry the licence public
  key by CONTENT (the key body read from `lib/license.ts`; chunk names are content-hashed), rewrites each with the pinned
  tool in `tools/harden/` (bla-agents, MIT, profile `bankrupt`, its own `package-lock.json` — never a root dependency)
  run on a SECOND pinned Node 24 that `scripts/fetch-harden-node.mjs` downloads from nodejs.org by checksum into
  `/.tools/` (the app still builds and ships on 22.17.0), and proves each one before it replaces the original:
  `scripts/harden-selftest.cjs` CALLS the licence functions through the bundle's own Turbopack runtime under the Node
  that ships, before and after, and the verdicts must be identical (the original bytes go back otherwise). It fails the
  build — there is no opt-out — on: no target or more than 12, the key in a browser chunk or a non-`.js` file, the key
  still readable anywhere in the bundle afterwards, a changed file list, a tool leftover, or the entitlement check
  running more than 5× slower. So `desktop:bundle` needs the network the FIRST time on a machine (Node 24 + the tool);
  both are cached after that. It raises the cost of reading and patching the check; it does not make either impossible.
  `npm run verify`, `npm run test:e2e` and `npm run test:load` never read `desktop-dist`, so that in-build self-test is
  the standing proof — `tests/harden-desktop.test.ts` pins only the rules. The tool's optional integrity mode
  ("self-seal") stays OFF: not ruled, and untested with the desktop shell.
- **The updater signing key is `.secrets/vyuha-updater.key`, and nothing else.** Its public half
  must equal `plugins.updater.pubkey` in `tauri.conf.json` (currently key id `4FF85F3BBE1DA21D`).
  `scripts/tauri-build.mjs` resolves it automatically — **do not set
  `TAURI_SIGNING_PRIVATE_KEY` by hand to route around it.** The stale `updater-private.key` from
  the v2.91.0 key rotation (old id `8FFAF1B491EAD2F0`) sat in the repo root until **2026-08-14,
  when it was deleted** — untracked and gitignored, so it never reached GitHub, and a repo-wide
  grep confirmed nothing read it. Signing with it produced a `.sig` the build reported as valid
  while every installed copy rejected the update, which is what it did to v2.98.0. **If a copy
  reappears from a backup, delete it again rather than keeping it "just in case".** The CI secret `TAURI_SIGNING_PRIVATE_KEY` must hold the `.secrets` key for the same
  reason. Verify a release by decoding the signature's key id, not by trusting "✓ signed".
- Version bumps: `npm run bump-version x.y.z` syncs package.json, tauri.conf.json, Cargo.toml AND
  the sidebar footer. **The footer is MAJOR.MINOR only** (`components/layout/sidebar.tsx`, e.g.
  `v4.7`), so a PATCH bump leaves it unchanged and the script prints three files instead of four —
  that is correct, not a missed sync. **Nothing in the running app surfaces the PATCH version.**
  It does not touch **`src-tauri/Cargo.lock`**, which needs a `cargo` invocation, and
  **not package-lock.json's root version fields**. To sync those, edit the two version strings BY
  HAND — never by running npm. `--package-lock-only` drops the darwin/linux optional-dep variants
  (broke all four CI jobs at v2.99.5), and a plain `npm install` corrupts the lock differently but
  just as fatally — see **Adding a dependency** above. A stale root version in the lock is
  harmless; a re-resolved lock is not.
