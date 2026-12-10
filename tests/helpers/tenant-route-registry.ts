/**
 * v5.0 W0 (lane A-SCAN) — every server ENTRY POINT, classed for the multi-tenant web edition.
 *
 * An entry point is an `app/**\/route.ts` handler, an `app/**\/page.tsx` page, an `app/**\/layout.tsx` layout
 * (since v5.0 W1: the two route-group root layouts), or a server-action
 * file (first statement "use server", under app/ or lib/). `tests/tenant-route-registry.test.ts`
 * globs them and fails on an unregistered or a stale entry, so a new route cannot ship without
 * someone deciding whose data it touches.
 *
 *   tenant        reads or writes a user's book — must resolve the tenant before touching storage
 *   public        holds no user data (a static help page, a redirect)
 *   desktop-only  exists for the desktop shell only; never served on the web edition
 *
 * Classified 2026-12-10 at HEAD 459e3d9 by a per-file read of its imports (`@/lib/db`,
 * `@/lib/queries/*`, the lib writers) plus a read of every file that imports none. WHEN UNSURE
 * THE CLASS IS `tenant` — a false `tenant` costs a tenant lookup; a false `public` leaks a book.
 * Entries defaulted that way carry a `// default tenant:` comment.
 */

export type RouteClass = "tenant" | "public" | "desktop-only";

/** Everything not listed under PUBLIC or DESKTOP_ONLY. */
const TENANT: string[] = [
  "app/(app)/active/page.tsx",
  "app/(app)/aliases/page.tsx",
  "app/api/accounts/route.ts",
  "app/api/ais/route.ts",
  "app/api/aliases/route.ts",
  "app/api/appearance/wallpaper/route.ts",
  "app/api/atlas/backfill/route.ts",
  "app/api/atlas/import-files/route.ts",
  "app/api/atlas/route.ts",
  "app/api/atlas/view/route.ts",
  "app/api/backup/route.ts",
  "app/api/benchmark/route.ts",
  "app/api/bf-losses/route.ts",
  "app/api/ca-packet/route.ts",
  "app/api/capital/route.ts",
  "app/api/challans/route.ts",
  "app/api/charges/preview/route.ts",
  "app/api/corporate-actions/route.ts",
  "app/api/dashboard/export/route.ts",
  "app/api/data-quality/close-stale/route.ts",
  "app/api/data-quality/unjoin-stale/route.ts",
  "app/api/dismissals/route.ts",
  "app/api/edge-clinic/cell/route.ts",
  "app/api/edge-clinic/compute/route.ts",
  "app/api/edge-clinic/experiments/route.ts",
  "app/api/goals/route.ts",
  "app/api/import/broker/auto-pull/route.ts",
  "app/api/import/broker/route.ts",
  "app/api/import/ledger/route.ts",
  "app/api/import/remove-broker/route.ts",
  "app/api/import/route.ts",
  "app/api/instruments/route.ts",
  "app/api/ipos/route.ts",
  "app/api/ledger/route.ts",
  "app/api/lenses/members/route.ts",
  "app/api/license/route.ts", // the entitlement is per user on the web edition
  "app/api/live/feed/route.ts",
  // default tenant: the OpenAlgo stream; web Live Desk is EOD marks until a broker meets Q61 (§7 C1) —
  // it may become desktop-only, but it reads the user's broker settings, so tenant until ruled.
  "app/api/live/stream/route.ts",
  "app/api/margin/route.ts",
  "app/api/mtf-margin/route.ts",
  "app/api/mtm/auto/route.ts",
  "app/api/mtm/bhavcopy/route.ts", // writes marks into the user's trades (lib/import/mtm-bhavcopy)
  "app/api/onboarding/route.ts",
  "app/api/options-journal/route.ts",
  "app/api/playbooks/route.ts",
  "app/api/positions/close/route.ts",
  "app/api/positions/risk/route.ts",
  "app/api/positions/trail/route.ts",
  "app/api/restrictions/route.ts",
  "app/api/review/route.ts",
  "app/api/risk/limits/route.ts",
  "app/api/risk/live-desk/route.ts",
  "app/api/risk/spot/dismiss/route.ts",
  "app/api/risk/spot/route.ts",
  "app/api/rule-packs/route.ts",
  "app/api/search/route.ts",
  "app/api/sessions/route.ts",
  "app/api/sessions/watchlist/route.ts", // default tenant: parses an upload via lib/import/watchlist; no direct @/lib/db import
  "app/api/settings-baseline/route.ts",
  "app/api/settings/appearance/route.ts",
  "app/api/settings/nse-data/route.ts",
  "app/api/settings/route.ts",
  "app/api/sizing/journal-kelly/route.ts",
  "app/api/snapshots/route.ts",
  "app/api/strategies/shelf/route.ts",
  "app/api/tax-itr/route.ts",
  "app/api/telegram/alerts/route.ts",
  "app/api/telegram/digest/route.ts",
  "app/api/telegram/route.ts",
  "app/api/tickets/route.ts",
  "app/api/trades/attachments/route.ts",
  "app/api/trades/fmv/route.ts",
  "app/api/trades/journal/route.ts",
  "app/api/trades/legs/route.ts",
  "app/api/trades/page/route.ts",
  "app/api/trades/un-close/route.ts",
  "app/api/trash/route.ts",  "app/(app)/arjuns-eye/page.tsx",
  "app/(app)/atlas/page.tsx",
  "app/(app)/audit/page.tsx",
  "app/(app)/backup/page.tsx",
  "app/(app)/calculator/page.tsx",
  "app/(app)/cash/page.tsx",
  "app/(app)/corporate-actions/page.tsx",
  "app/(app)/data-quality/page.tsx",
  "app/(app)/equity/page.tsx",
  "app/(app)/import/page.tsx",
  "app/(app)/instruments/page.tsx",
  "app/(app)/ipos/page.tsx",
  "app/(app)/lenses/page.tsx",
  "app/(app)/live/page.tsx",
  "app/(app)/options-journal/page.tsx",
  "app/(app)/page.tsx",
  "app/(app)/playbooks/page.tsx",
  "app/(app)/pricing/page.tsx", // reads getEntitlement (per user on web)
  "app/(app)/reports/advance-tax/page.tsx",
  "app/(app)/reports/ais/page.tsx", // default tenant: no lib import, but ProGate reads the entitlement and the client fetches the book
  "app/(app)/reports/capital/page.tsx",
  "app/(app)/reports/costs/page.tsx",
  "app/(app)/reports/edge-clinic/page.tsx",
  "app/(app)/reports/harvest/page.tsx",
  "app/(app)/reports/itr/page.tsx",
  "app/(app)/reports/monthly/page.tsx",
  "app/(app)/reports/performance/page.tsx",
  "app/(app)/reports/reconcile/page.tsx",
  "app/(app)/reports/tax/page.tsx",
  "app/(app)/review/page.tsx",
  "app/(app)/risk/page.tsx",
  "app/(app)/rule-packs/page.tsx",
  "app/(app)/sessions/page.tsx",
  "app/(app)/settings/page.tsx",
  "app/(app)/sizing-lab/page.tsx",
  "app/(app)/strategies/page.tsx",
  "app/(app)/surveillance/page.tsx",
  "app/(app)/targets/active/page.tsx",
  "app/(app)/targets/equity/page.tsx",
  "app/(app)/trades/page.tsx",
  "app/(app)/trades/report/page.tsx",
  // Server actions (§7 MISSING 5) — all three write the book.
  "app/data-quality/actions.ts",
  "app/equity/actions.ts",
  "app/trades/actions.ts",
  // v5.0 W1 tenancy spike (R1 §3.4c): probes that 404 unless VYUHA_TENANT_PROBE=1; each reads the bound tenant's book.
  "app/api/tenant-probe/route.ts",
  "app/(app)/tenant-probe/page.tsx",
  "app/(app)/tenant-probe/control/page.tsx",
  "app/tenant-probe/actions.ts",
  // v5.0 W1 (B-ENTRY, R1-REVIEW revision 5): the (app) group's root layout reads the book (settings, accounts).
  "app/(app)/layout.tsx",
];

/** No user data, with the reason. */
const PUBLIC: Record<string, string> = {
  "app/(public)/layout.tsx": "the book-less root layout of the (public) group: default appearance only, no book read",
  "app/(app)/help/page.tsx": "static help content (lib/domain/help-content, options-help)",
  "app/(app)/import-help/page.tsx": "static import help cards (lib/domain/import-help-content)",
  "app/(public)/reports/broker-compare/page.tsx": "legacy redirect only (legacyRedirect, lib/domain/hubs)",
  "app/(public)/reports/charges/page.tsx": "legacy redirect only (legacyRedirect, lib/domain/hubs)",
  "app/(public)/reports/discipline/page.tsx": "legacy redirect only (legacyRedirect, lib/domain/hubs)",
  "app/(public)/reports/edge/page.tsx": "legacy redirect only (legacyRedirect, lib/domain/hubs)",
  "app/(public)/reports/expiry/page.tsx": "legacy redirect only (legacyRedirect, lib/domain/hubs)",
  "app/(public)/reports/rom/page.tsx": "legacy redirect only (legacyRedirect, lib/domain/hubs)",
  "app/(public)/reports/scaling/page.tsx": "legacy redirect only (legacyRedirect, lib/domain/hubs)",
};

/** Desktop shell only, with the reason. */
const DESKTOP_ONLY: Record<string, string> = {
  "app/api/health/route.ts": "the desktop sidecar's boot handshake (version + VYUHA_BOOT_TOKEN); no user data",
};

export const TENANT_ROUTE_REGISTRY: Record<string, RouteClass> = {
  ...Object.fromEntries(TENANT.map((f) => [f, "tenant" as const])),
  ...Object.fromEntries(Object.keys(PUBLIC).map((f) => [f, "public" as const])),
  ...Object.fromEntries(Object.keys(DESKTOP_ONLY).map((f) => [f, "desktop-only" as const])),
};

/** Raw lists, so the test can prove no path sits in two classes (a spread would hide it). */
export const ROUTE_CLASS_LISTS = { tenant: TENANT, public: Object.keys(PUBLIC), "desktop-only": Object.keys(DESKTOP_ONLY) };

/** The counts at HEAD 459e3d9 (plan §2 + §7 MISSING 5) = 76 / 52 / 3, plus the W1 spike's 1 route, 2 pages, 1 action file;
 *  v5.0 W1 B-ENTRY adds the two root layouts ((app), (public)) and counts the loading.tsx files (never entry points:
 *  `tests/tenant-route-registry.test.ts` pins that none reads the book). */
export const EXPECTED_COUNTS = { routes: 77, pages: 54, actions: 4, layouts: 2, loading: 40 } as const;

/**
 * v5.0 W1 (B-ENTRY, R1-REVIEW revisions 5 and 10) — where each page lives and how it binds its tenant.
 *
 * Route groups: `app/(app)/` holds every page that renders inside the book-reading shell (sidebar, palette, wizard);
 * `app/(public)/` holds pages that must render with NO tenant on the web edition, under a book-less root layout.
 * Colocated modules (actions.ts, _tabs, _components, the probe's helpers) stay at their old paths — they are not
 * route files, and components/ imports `@/app/trades/actions` and friends.
 *
 * PUBLIC-class pages kept in `(app)`, with the reason. Moving them to `(public)` would drop the sidebar on the
 * desktop edition and make every Help Desk click a full page load (route-groups.md:30) — `e2e/z-help.spec.ts`
 * gates on the sidebar clock. They bind like every `(app)` page, so on web they need a tenant: a pre-auth help
 * page is a W3b decision (the proxy's public allow-list or a web-only shell), not settled here.
 */
export const PUBLIC_IN_APP_GROUP: Record<string, string> = {
  "app/(app)/help/page.tsx": "the Help Desk is a sidebar destination; it renders inside the shell on desktop",
  "app/(app)/import-help/page.tsx": "linked from /import inside the shell; same reason as /help",
};

/**
 * Tenant entry points whose binding shape is DELIBERATELY not the standard one, with the reason (fail closed:
 * anything else that deviates reddens). Each is a W1 spike probe that 404s unless VYUHA_TENANT_PROBE=1.
 */
export const BINDING_EXEMPT: Record<string, string> = {
  "app/(app)/tenant-probe/page.tsx":
    "checks VYUHA_TENANT_PROBE BEFORE binding, so a disabled probe never reads the header (e2e/z-tenant-context.spec.ts)",
  "app/(app)/tenant-probe/control/page.tsx":
    "the spike's CONTROL: it must NOT bind — it measures that runWithTenant around a page body does not reach children",
  "app/tenant-probe/actions.ts":
    "returns NOT_FOUND before withRequestTenant when the probe is off, and maps a tenancy error to its code for the spec",
};
