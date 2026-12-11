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
 * 4 (db path consts — their importers were moved to tenantDirs() in W2 C-DATA; tests/seams-v50-w2.test.ts guards it), 3c (DPAPI / one machine secret), 8 (migrations only at
 * desktop boot), 9 (cwd-derived paths), 10 (the snapshot worker's file from sqlite.name). Row 2's key
 * function `scopeKeyOf` (edge-clinic.ts:61) is a pure function; its state is the `g@inflight` slot below.
 */

// v5.0 W3a (R2-REVIEW revision 11): one fragment per lane, spread at the end of the registry below.
import { W3A_CONTROL } from "./tenant-state-registry.w3a/control";
import { W3A_KMS } from "./tenant-state-registry.w3a/kms";
import { W3A_SCHED } from "./tenant-state-registry.w3a/sched";

export type StateKind =
  | "let" // module-scope `let` / `var`
  | "map" // module-scope `new Map(`
  | "set" // module-scope `new Set(`
  | "weakmap" // module-scope `new WeakMap(`
  | "weakset" // module-scope `new WeakSet(`
  | "static" // class static property holding a Map/Set/WeakMap/WeakSet
  | "globalThis" // a cast of / write to `globalThis` (anywhere: it is process state wherever it is written)
  | "prepare" // a `.prepare(` call evaluated at module scope (incl. a top-level initializer or IIFE)
  | "connection" // `new Database(` evaluated at module scope
  | "tenant-memo"; // a tenant-memo.ts constructor called at module scope; name = `<constructor>:<declaration>`

export type W2Lane = "C-DATA" | "C-STATE" | "C-SECRETS" | "B-PORT";

export type TenantStateEntry = { file: string; kind: StateKind; name: string } & (
  | { status: "RECORDED-W2"; breaker: number; lane: W2Lane; note?: string }
  | { status: "BENIGN"; reason: string }
);

/** Exported (and unused since W2 emptied the list) so a future breaker can be RECORDED the same way. */
export const W2 = (file: string, kind: StateKind, name: string, breaker: number, lane: W2Lane, note?: string): TenantStateEntry => ({
  file,
  kind,
  name,
  status: "RECORDED-W2",
  breaker,
  lane,
  note,
});
const OK = (file: string, kind: StateKind, name: string, reason: string): TenantStateEntry => ({ file, kind, name, status: "BENIGN", reason });

/** Scan at HEAD 459e3d9 (2026-12-10): 39 findings. v5.0 W3a-0 (2026-12-11, on f794c19): + 6 tenant-memo findings. */
export const TENANT_STATE_REGISTRY: TenantStateEntry[] = [
  // ── RECORDED-W2: breakers W2 removes — EMPTY since W2 (2026-12-11); each row below is its fixed form ──
  // §2 rows 1, 2, 6, 7a-7d — FIXED in W2 C-STATE (2026-12-11): search statements memoised per real connection,
  // the edge-clinic in-flight map, the live-feed provider, telegram / fo-ban / fo-bhavcopy / the backfill lock all
  // keyed by tenant through lib/platform/storage/tenant-memo.ts (the helper's own slot is registered below and
  // tests/tenant-leak-state.test.ts pins each row's behaviour). Since v5.0 W3a-0 the scanner also sees a module-scope
  // CALL of a tenant-memo constructor (kind "tenant-memo", read 2026-12-11); every holder below is keyed by tenant or
  // by connection. No module-scope `sharedState(` / `tenantState(` / `tenantInflight(` exists: each sits in a function
  // body (auto-mtm / fo-bhavcopy public NSE files, the registry's test switch, backfill lock, openalgo socket).
  OK("lib/jobs/fo-ban.ts", "tenant-memo", "tenantStore:pendingByTenant", "§2 row 7b: keyed by TenantId (pendingSlot() = .get() of the tenant in scope); holds that book's after-enable run promise only"),
  OK("lib/jobs/telegram-alerts.ts", "tenant-memo", "tenantStore:inFlightByTenant", "§2 row 7a: keyed by TenantId; each tenant's own in-flight run map, read via tenantInflight(inFlightByTenant, …)"),
  OK("lib/quotes/registry.ts", "tenant-memo", "tenantStore:feeds", "§2 row 6: keyed by TenantId (feedSlot() = .get()); each book's own cached live-feed provider, bounded by MAX_TENANT_FEEDS"),
  OK("lib/queries/search.ts", "tenant-memo", "perConnection:tradeStmt", "§2 row 1: WeakMap keyed by the REAL connection (liveConnection(): the tenant's resolved handle on web); a statement never crosses books"),
  OK("lib/queries/search.ts", "tenant-memo", "perConnection:ledgerStmt", "§2 row 1: WeakMap keyed by the REAL connection (liveConnection(): the tenant's resolved handle on web); a statement never crosses books"),
  OK("lib/queries/search.ts", "tenant-memo", "perConnection:auditStmt", "§2 row 1: WeakMap keyed by the REAL connection (liveConnection(): the tenant's resolved handle on web); a statement never crosses books"),
  OK("lib/platform/storage/tenant-memo.ts", "globalThis", "g", "W2 C-STATE: the tenant-keyed tables (TenantId → state) plus the shared PUBLIC NSE files (ban list, F&O bhavcopy) fetched once per process on web; since v5.0 W3a also `stores`, a Set of every tenantStore table (each a Map keyed by TenantId) so forgetTenantMemo(t) can delete t from all of them at a D101 purge; no book data shared"),
  OK("lib/quotes/openalgo-stream.ts", "globalThis", "processSlot", "W2 C-STATE: the desktop-only socket slot (__vyuhaOpenAlgoSocket, read by two tests); web uses a per-tenant tenant-memo slot captured at stream creation"),
  // §2 row 3 / 3b — one DEK per process; the vault sweep runs once per process.
  // FIXED in W2 C-SECRETS (2026-12-11): the DEK cache is a Map<TenantId, DekState> and the sweep flag a Set<TenantId>.
  OK("lib/vault.ts", "globalThis", "globalForVault", "row 3 fixed in W2: Map<TenantId, DekState> — each tenant's DEK under its own key; row 3b (W3a fix round moved the module Set here): __vyuhaVaultSwept, a Set<TenantId> — the sweep runs once per TENANT per process, holds tenant ids only, and forgetTenantKek(t) clears t at a D101 purge"),
  // §2 row 5 (lib/db/index.ts globalForDb + the load-time connection) — FIXED in W1 B-PORT (2026-12-11):
  // lib/db now resolves through lib/platform/storage; its new slots are registered BENIGN below.
  // §2 row 7e (snapshots) — FIXED in W2 C-DATA.
  OK("lib/jobs/snapshots.ts", "map", "busyByTenant", "row 7e fixed in W2 C-DATA: keyed by TenantId; holds only each book's chain tail, no rows; an entry is dropped when its chain drains"),

  // ── BENIGN: cannot carry one user's data to another ─────────────────────
  // §2 rows 11-14 as corrected by §7.
  OK("lib/revocation.ts", "globalThis", "globalForRevocation", "§2 row 11: ONE licence revocation list for the whole process, the same for every user; its file path comes from the port (storagePort().machineFiles(), W2 C-DATA) and is null on web"),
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
  // ── v5.0 W3a lane fragments (each lane edits only its own file) ──
  ...W3A_CONTROL,
  ...W3A_KMS,
  ...W3A_SCHED,
];
