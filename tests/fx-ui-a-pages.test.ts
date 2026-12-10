import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { evaluateEntitlement, LICENSE_ENFORCEMENT } from "@/lib/license";

/**
 * v4.9.0 FX-UI-a — two page-level pins, with every DB read mocked (the INPUT
 * under test is the selected account / the entitlement):
 *  - UB-F2: /calculator keys TradeCalculator on the selected account, so an
 *    account switch (POST + router.refresh) remounts the Trade Ticket panel
 *    instead of keeping the previous book's list and All-accounts lock. This
 *    proves the KEY changes with the account; React's remount-on-key is
 *    React's own contract, not re-proven here (no DOM renderer in this suite).
 *  - UA-F1 (owner ruling C6): /atlas on the Pro path draws its header through
 *    ProGate, so the trial band sits UNDER the title, not above it.
 */

const sel = vi.hoisted(() => ({ id: 1 }));
let ent: ReturnType<typeof evaluateEntitlement> & { enforcement: typeof LICENSE_ENFORCEMENT };

vi.mock("@/lib/queries/accounts", () => ({ getSelectedAccountId: () => sel.id }));
vi.mock("@/lib/engine/rates-db", () => ({ loadRatesMap: () => new Map() }));
vi.mock("@/lib/queries/margin", () => ({ getMarginRates: () => new Map(), getMtfMarginByBroker: () => ({}) }));
vi.mock("@/lib/queries/instruments", () => ({ getIndexLotSizes: () => ({}) }));
vi.mock("@/lib/queries/broker-plan", () => ({ planForView: () => "default" }));
vi.mock("@/lib/queries/data-quality", () => ({ getPlanPricingNotice: () => null }));
vi.mock("@/components/calculator/trade-calculator", () => ({ TradeCalculator: () => null }));
vi.mock("@/lib/queries/license", () => ({ getEntitlement: () => ent }));
vi.mock("@/lib/queries/atlas", () => ({ getAtlasPageData: () => ({ preview: false, entitlementState: ent.state, view: {} }) }));
vi.mock("@/components/atlas/atlas-panel", () => ({ AtlasPanel: () => React.createElement("p", { id: "atlas-body" }, "PANEL") }));
vi.mock("@/components/atlas/atlas-preview", () => ({ AtlasPreview: () => null }));
vi.mock("@/components/layout/back-button", () => ({ BackButton: () => null }));
vi.mock("@/components/help/help-link", () => ({ HelpLink: () => null }));
vi.mock("@/components/system/buy-dialog", () => ({ BuyDialog: () => null }));

/** Depth-first search of an UNRENDERED element tree for the first element of `type`. */
function findElement(node: React.ReactNode, type: unknown): React.ReactElement | null {
  if (node == null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findElement(n, type);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as React.ReactElement<{ children?: React.ReactNode }>;
  if (el.type === type) return el;
  return findElement(el.props?.children, type);
}

describe("UB-F2 — /calculator keys the calculator on the selected account", () => {
  it("a different account gives TradeCalculator a different key", async () => {
    const { default: CalculatorPage } = await import("@/app/(app)/calculator/page");
    const { TradeCalculator } = await import("@/components/calculator/trade-calculator");
    sel.id = 1;
    const a = findElement((await CalculatorPage()), TradeCalculator);
    sel.id = 2;
    const b = findElement((await CalculatorPage()), TradeCalculator);
    sel.id = 0;
    const all = findElement((await CalculatorPage()), TradeCalculator);
    expect(a?.key).toBe("trade-calculator:1");
    expect(b?.key).toBe("trade-calculator:2");
    expect(all?.key).toBe("trade-calculator:0");
  });
});

describe("UA-F1 — /atlas puts the trial band under its header", () => {
  it("trial: one band, after the <h1>, before the panel", async () => {
    ent = { ...evaluateEntitlement(null, "2026-12-08T10:00:00.000Z", new Date("2026-12-10T10:00:00.000Z")), enforcement: LICENSE_ENFORCEMENT };
    expect(ent.pro).toBe(true);
    const { default: AtlasPage } = await import("@/app/(app)/atlas/page");
    const html = renderToStaticMarkup((await AtlasPage()));
    expect(html.match(/data-testid="trial-banner"/g)?.length).toBe(1);
    const h1 = html.indexOf("Market Atlas</h1>");
    const band = html.indexOf('data-testid="trial-banner"');
    expect(h1).toBeGreaterThan(-1);
    expect(band).toBeGreaterThan(h1);
    expect(html.indexOf('id="atlas-body"')).toBeGreaterThan(band);
  });
});
