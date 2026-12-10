/**
 * v5.0 W0 (lane A-SCAN) — the FROZEN list of process-wide mutable state in server code.
 *
 * v5.0 serves many users from ONE Node process, one SQLite file per user. Any module-level
 * mutable value — a `let`, a module Map/Set, a `globalThis` slot, a statement prepared at
 * module scope against one connection — can carry one user's data into another user's
 * request. `tests/tenant-module-state.test.ts` scans lib/, app/ and proxy.ts with the
 * TypeScript compiler API and fails on any finding not listed here, and on any entry here
 * whose finding is gone (stale).
 *
 *   RECORDED-W2  a tenant-isolation breaker W2 must remove. `breaker` is the row number of
 *                §2 of LIVE-DESK-RESEARCH/29-V500-BUILD/00-WAVE-PLAN.md (as corrected by §7),
 *                `lane` the W2 lane that owns it. W2's goal: zero RECORDED-W2 entries.
 *   BENIGN       stays, with the reason it cannot carry a user's data.
 *
 * Keyed by file + kind + name, never by line, so line drift does not break an entry.
 * A `globalThis` finding is named by the variable that aliases the slot (`<var>@<function>` when the
 * alias is function-local), or `<expr>@<enclosing function>` when it is written without an alias.
 *
 * NOT representable here (no module-state shape to scan) — §2 rows W2 still owns even at 0 RECORDED-W2:
 * 4 (db path consts and their 7 importers), 3c (DPAPI / one machine secret), 8 (migrations only at
 * desktop boot), 9 (cwd-derived paths), 10 (the snapshot worker's file from sqlite.name). Row 2's key
 * function `scopeKeyOf` (edge-clinic.ts:61) is a pure function; its state is the `g@inflight` slot below.
 */

export type StateKind =
  | "let" // module-scope `let` / `var`
  | "map" // module-scope `new Map(`
  | "set" // module-scope `new Set(`
  | "weakmap" // module-scope `new WeakMap(`
  | "weakset" // module-scope `new WeakSet(`
  | "static" // class static property holding a Map/Set/WeakMap/WeakSet
  | "globalThis" // a cast of / write to `globalThis` (anywhere: it is process state wherever it is written)
  | "prepare" // a `.prepare(` call evaluated at module scope (incl. a top-level initializer or IIFE)
  | "connection"; // `new Database(` evaluated at module scope

export type W2Lane = "C-DATA" | "C-STATE" | "C-SECRETS" | "B-PORT";

export type TenantStateEntry = { file: string; kind: StateKind; name: string } & (
  | { status: "RECORDED-W2"; breaker: number; lane: W2Lane; note?: string }
  | { status: "BENIGN"; reason: string }
);

const W2 = (file: string, kind: StateKind, name: string, breaker: number, lane: W2Lane, note?: string): TenantStateEntry => ({
  file,
  kind,
  name,
  status: "RECORDED-W2",
  breaker,
  lane,
  note,
});
const OK = (file: string, kind: StateKind, name: string, reason: string): TenantStateEntry => ({ file, kind, name, status: "BENIGN", reason });

/** Scan at HEAD 459e3d9 (2026-12-10): 39 findings. */
export const TENANT_STATE_REGISTRY: TenantStateEntry[] = [
  // ── RECORDED-W2: breakers W2 removes ─────────────────────────────────────
  // §2 row 1 — statements prepared once against the process's one connection.
  W2("lib/queries/search.ts", "let", "tradeStmt", 1, "C-STATE", "WeakMap<Database, Stmt>"),
  W2("lib/queries/search.ts", "let", "ledgerStmt", 1, "C-STATE", "WeakMap<Database, Stmt>"),  W2("lib/queries/search.ts", "let", "auditStmt", 1, "C-STATE", "WeakMap<Database, Stmt>"),
  // §2 row 2 — the in-flight map is keyed by account id only.
  W2("lib/queries/edge-clinic.ts", "globalThis", "g@inflight", 2, "C-STATE", "key `${tenantId}:acct:${id}`"),
  // §2 row 3 / 3b — one DEK per process; the vault sweep runs once per process.
  W2("lib/vault.ts", "globalThis", "globalForVault", 3, "C-SECRETS", "KEK port, DEK per tenant"),
  W2("lib/vault.ts", "let", "sweptThisProcess", 3, "C-SECRETS", "3b: sweep once per tenant, not per process"),
  // §2 row 5 (lib/db/index.ts globalForDb + the load-time connection) — FIXED in W1 B-PORT (2026-12-11):
  // lib/db now resolves through lib/platform/storage; its new slots are registered BENIGN below.
  // §2 row 6 — the cached live-feed provider's key lacks the tenant.
  W2("lib/quotes/registry.ts", "let", "cachedLiveFeedProvider", 6, "C-STATE", "add tenant to the key"),
  // §2 row 7 — process singletons (snapshots → C-DATA, the rest → C-STATE; §7 MISSING 8).
  W2("lib/jobs/telegram-alerts.ts", "let", "inFlight", 7, "C-STATE"),
  W2("lib/jobs/fo-ban.ts", "let", "pendingRun", 7, "C-STATE"),
  W2("lib/jobs/fo-bhavcopy.ts", "globalThis", "g@lastNseDataRuns", 7, "C-STATE"),
  W2("lib/jobs/bhavcopy-backfill.ts", "globalThis", "g@takeBhavcopyJobLock", 7, "C-STATE", "the job lock (acquire)"),
  W2("lib/jobs/bhavcopy-backfill.ts", "globalThis", "<expr>@releaseBhavcopyJobLock", 7, "C-STATE", "the job lock (release)"),
  W2("lib/quotes/openalgo-stream.ts", "globalThis", "processSlot", 7, "C-STATE"),
  W2("lib/jobs/snapshots.ts", "let", "busy", 7, "C-DATA", "§7 MISSING 8: snapshots.ts:220 → C-DATA"),

  // ── BENIGN: cannot carry one user's data to another ─────────────────────
  // §2 rows 11-14 as corrected by §7.
  OK("lib/revocation.ts", "globalThis", "globalForRevocation", "§2 row 11: ONE licence revocation list for the whole process, the same for every user; only its file path moves to the port (row 4)"),
  OK("lib/analytics/monte-carlo.ts", "map", "mcMemo", "§2 row 12 / §7 O2: pure memo keyed by its full inputs — the same inputs give the same answer for any user"),
  OK("lib/backup.ts", "map", "derivedKeys", "§2 row 13: restore-key cache keyed by sha256(salt‖password); a hit needs the same password and salt"),
  OK("lib/machine-id.server.ts", "let", "cached", "§2 row 14: the desktop machine id; desktop-only, never read on the web edition"),
  // §2 "Benign (registered)" list.
  OK("lib/queries/search.ts", "let", "symbolCandidates", "built once from the bundled isin-symbols.json snapshot; no user data"),
  OK("lib/import/isin-symbol.ts", "let", "bundledIndex", "built once from the bundled NSE index map; no user data"),
  OK("lib/import/isin-symbol.ts", "let", "byName", "built once from the bundled snapshots; no user data"),
  OK("lib/queries/atlas.ts", "let", "mapDigestCache", "sha256 of the bundled map JSON, fixed per build"),
  OK("lib/analytics/ipo.ts", "let", "seedMap", "the canonical seed's statutory rates, a function of constants (client preview charger)"),
  OK("lib/import/contract-key.ts", "map", "memo", "pure parse memo keyed by the tradingsymbol string; the value is a function of the key"),
  OK("lib/analytics/instruments.ts", "weakmap", "foldCache", "WeakMap keyed by the caller's own object; unreachable from another request"),
  OK("lib/domain/lenses.ts", "weakmap", "indexCache", "WeakMap keyed by the caller's own object; unreachable from another request"),
  OK("lib/import/close-open-lots.ts", "weakmap", "lotKeyMemo", "WeakMap keyed by the caller's own object; unreachable from another request"),
  OK("lib/import/detect.ts", "weakmap", "rankCache", "WeakMap keyed by the caller's own object; unreachable from another request"),
  OK("lib/import/parsers/zerodha.ts", "weakmap", "REFUSED_CURRENCY", "WeakMap keyed by the ParsedFile object the parse returned; unreachable from another request"),
  // §7 MISSING 7 — read 2026-12-10.
  OK("lib/intelligence/rules/cockpit.ts", "let", "fixtureId", "id counter for the rule's synthetic contract fixtures (fixTrade); never touches a user's trade"),
  OK("lib/intelligence/rules/group.ts", "let", "seq", "id counter for the rule's synthetic contract fixtures (fx); never touches a user's trade"),
  // W1 B-PORT (2026-12-11) — the storage port's own process slots, each read by this session.
  OK("lib/platform/edition.ts", "let", "memo", "the process's edition, read once from VYUHA_EDITION; the same for every user"),
  OK("lib/platform/storage/file-sqlite.ts", "globalThis", "rcg", "Set of TenantIds whose rate cards were refreshed this process; holds ids only, no book data (review revision 4)"),
  OK("lib/platform/storage/file-sqlite.ts", "globalThis", "desktopSlot", "the desktop connection's one slot (__vyuhaSqlite); desktop-only, one user"),
  OK("lib/platform/storage/file-sqlite.ts", "let", "desktopPort", "the desktop SingleFileStorage; desktop-only, one user"),
  OK("lib/platform/storage/file-sqlite.ts", "globalThis", "pg", "the web port; its handle cache is keyed by TenantId and every read resolves the current tenant"),
  OK("lib/platform/storage/tenant-context.ts", "globalThis", "g", "the ONE AsyncLocalStorage instance; each scope carries its own tenant"),
  OK("lib/platform/storage/tenant-context.ts", "let", "cellReader", "test-only injection point (__setCellReaderForTests); no product importer (grep 2026-12-11), production keeps the React cache() cell"),
  OK("app/tenant-probe/probe-data.ts", "globalThis", "g@rawAlsTenant", "W1 spike probe: READS the one AsyncLocalStorage's current store (never writes); 404 unless VYUHA_TENANT_PROBE=1"),
  // Exported constant tables: seeded from literals, typed ReadonlySet, never mutated anywhere.
  OK("lib/analytics/audit-diff.ts", "set", "BOOK_WIDE_AUDIT_ENTITIES", "exported ReadonlySet of table names, seeded from a literal"),
  OK("lib/analytics/turnover.ts", "set", "FNO_SEGMENTS", "exported ReadonlySet of segment names, seeded from a literal"),
  OK("lib/analytics/turnover.ts", "set", "OPTION_SEGMENTS", "exported ReadonlySet of segment names, seeded from a literal"),
  OK("lib/analytics/turnover.ts", "set", "DELIVERY_SEGMENTS", "exported ReadonlySet of segment names, seeded from a literal"),
  OK("lib/telegram/alert-gate.ts", "set", "SETTINGS_REFUSALS", "exported ReadonlySet of refusal codes, seeded from a literal"),
  OK("lib/telegram/alert-gate.ts", "set", "LIVE_FEED_IDS", "exported ReadonlySet of provider ids, seeded from a literal"),
];
