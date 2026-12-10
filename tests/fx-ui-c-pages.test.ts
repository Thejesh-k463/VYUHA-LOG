import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openTempDb, type TempDb } from "./helpers/temp-db";
import { evaluateEntitlement, LICENSE_ENFORCEMENT } from "@/lib/license";

/**
 * v4.9.0 FX-UI-c — owner ruling C6 (DECISIONS "one 32 px trial-banner slot
 * under the header on every Pro route"). Each page below hands ProGate its
 * header, so on a running trial the band renders INSIDE the header's banner
 * slot — after the <h1>, before the page's own padded body wrapper. Before
 * this lane the page drew PageHeader itself and the band landed inside the
 * body (after the padded div opened), as the first line of content.
 *
 * The input under test is the entitlement (mocked to a running trial); every
 * page reads a real, empty, seeded temp database (one per file — AGENTS.md
 * Testing). The header's client islands are stubbed (no app router here).
 */

let ent: ReturnType<typeof evaluateEntitlement> & { enforcement: typeof LICENSE_ENFORCEMENT };

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {}, refresh: () => {}, forward: () => {}, prefetch: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useSelectedLayoutSegment: () => null,
  redirect: () => {},
}));
vi.mock("@/lib/queries/license", () => ({ getEntitlement: () => ent }));
vi.mock("@/components/layout/back-button", () => ({ BackButton: () => null }));
vi.mock("@/components/help/help-link", () => ({ HelpLink: () => null }));
vi.mock("@/components/system/buy-dialog", () => ({ BuyDialog: () => null }));

/** Sync pages ignore the argument; /sizing-lab awaits `searchParams`. */
type Page = (p: { searchParams: Promise<Record<string, string>> }) => React.ReactNode | Promise<React.ReactNode>;

/** [route, page module, the <h1> text, the page's own body wrapper class]. */
const PAGES: [string, () => Promise<{ default: unknown }>, string, string][] = [
  ["/options-journal", () => import("@/app/(app)/options-journal/page"), "Options Seller Journal", "space-y-5 p-6"],
  ["/reports/ais", () => import("@/app/(app)/reports/ais/page"), "AIS / 26AS Reconciliation", "space-y-5 p-6"],
  ["/reports/reconcile", () => import("@/app/(app)/reports/reconcile/page"), "Broker Truth", "space-y-5 p-6"],
  ["/review", () => import("@/app/(app)/review/page"), "Trade Review Desk", "space-y-5 p-6"],
  ["/sizing-lab", () => import("@/app/(app)/sizing-lab/page"), "Sizing Lab", "p-6"],
  ["/arjuns-eye", () => import("@/app/(app)/arjuns-eye/page"), "Arjun&#x27;s Eye", "space-y-5 p-6"],
];

let t: TempDb;
const loaded = new Map<string, Page>();
// The six page modules are imported here so each `it` only renders. Measured
// locally 2026-12-10 (--reporter=verbose): the slowest `it` is 91 ms, the six
// sum to ~0.22 s; the file's "tests" time is 7.9 s, so this hook (migrate,
// seed, six page module graphs) is ~7.6 s — over the 3 s hook budget because
// the page graphs are what is under test. The raised timeout is for the
// Windows runner (> 15x slower, AGENTS.md Testing).
beforeAll(async () => {
  t = await openTempDb("fx-ui-c-pages", { seed: true });
  for (const [route, load] of PAGES) loaded.set(route, (await load()).default as Page);
}, 180_000);
afterAll(() => t?.cleanup());

describe("C6 — the trial band sits in the header slot, not in the page body", () => {
  it.each(PAGES)("%s: one band, after the <h1>, before the padded body", async (route, _load, title, bodyClass) => {
    ent = { ...evaluateEntitlement(null, "2026-12-08T10:00:00.000Z", new Date("2026-12-10T10:00:00.000Z")), enforcement: LICENSE_ENFORCEMENT };
    expect(ent.pro).toBe(true);
    const Page = loaded.get(route)!;
    const html = renderToStaticMarkup((await Page({ searchParams: Promise.resolve({}) })) as React.ReactElement);
    expect(html.match(/data-testid="trial-banner"/g)?.length).toBe(1);
    const h1 = html.indexOf(`${title}</h1>`);
    const slot = html.indexOf('<div class="px-6 pb-2 print:hidden">');
    const band = html.indexOf('data-testid="trial-banner"');
    const body = html.indexOf(`<div class="${bodyClass}">`);
    expect(h1).toBeGreaterThan(-1);
    expect(slot, "the header's banner slot").toBeGreaterThan(h1);
    expect(band).toBeGreaterThan(slot);
    expect(body, "the padded body wrapper is still rendered").toBeGreaterThan(-1);
    expect(band, "the band renders before the body wrapper opens").toBeLessThan(body);
  });
});
