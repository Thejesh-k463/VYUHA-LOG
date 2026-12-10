import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { evaluateEntitlement, TRIAL_PENDING_LINE, LICENSE_ENFORCEMENT } from "@/lib/license";

/**
 * v4.9.0 W1 B-FIRST box 2 — the trial band:
 *  (1) a PENDING trial (no trade yet) says "Your 7-day Pro trial starts at your
 *      first trade — imported or entered.", never "7 days left" forever (trialLine through the band);
 *  (2) ProGate given a `header` renders that PageHeader with the band in its
 *      ONE banner slot (sticky, under the bar), and the body without a second
 *      band; with no `header`, the band sits above the body as before.
 * The entitlement is mocked (no DB); the header's client islands are stubbed.
 */

let ent: ReturnType<typeof evaluateEntitlement> & { enforcement: typeof LICENSE_ENFORCEMENT };
vi.mock("@/lib/queries/license", () => ({ getEntitlement: () => ent }));
vi.mock("@/components/layout/back-button", () => ({ BackButton: () => null }));
vi.mock("@/components/help/help-link", () => ({ HelpLink: () => null }));
vi.mock("@/components/system/buy-dialog", () => ({ BuyDialog: () => null }));

const { ProGate } = await import("@/components/system/pro-gate");

const T = (d: string) => new Date(`${d}T10:00:00.000Z`);
const render = (header?: { title: string }) =>
  renderToStaticMarkup(
    React.createElement(ProGate, { header } as React.ComponentProps<typeof ProGate>, React.createElement("p", { id: "body" }, "BODY")),
  );

describe("trial band copy", () => {
  it("a pending trial says it starts at the first trade (imported or entered) — not 'days left'", () => {
    ent = { ...evaluateEntitlement(null, null, T("2026-12-10")), enforcement: LICENSE_ENFORCEMENT };
    const html = render();
    expect(html).toContain(TRIAL_PENDING_LINE);
    expect(html).not.toMatch(/days? left/);
  });

  it("a started trial still counts down", () => {
    ent = { ...evaluateEntitlement(null, "2026-12-08T10:00:00.000Z", T("2026-12-10")), enforcement: LICENSE_ENFORCEMENT };
    expect(render()).toContain("Pro trial — 5 days left.");
  });
});

describe("the under-header slot", () => {
  it("with a header: ONE band, inside the sticky header, after the bar", () => {
    ent = { ...evaluateEntitlement(null, "2026-12-08T10:00:00.000Z", T("2026-12-10")), enforcement: LICENSE_ENFORCEMENT };
    const html = render({ title: "Atlas" });
    expect(html.match(/data-testid="trial-banner"/g)?.length).toBe(1);
    const h1 = html.indexOf("<h1");
    const band = html.indexOf('data-testid="trial-banner"');
    const body = html.indexOf('id="body"');
    expect(html.startsWith('<div class="sticky top-0')).toBe(true);
    expect(h1).toBeGreaterThan(-1);
    expect(band).toBeGreaterThan(h1);
    expect(body).toBeGreaterThan(band);
  });

  it("without a header: unchanged — the band above the body, no header rendered", () => {
    const html = render();
    expect(html).not.toContain("<h1");
    expect(html.indexOf('data-testid="trial-banner"')).toBeLessThan(html.indexOf('id="body"'));
  });

  it("licensed: the header has no band slot at all", () => {
    ent = { state: "licensed", pro: true, payload: null, trialDaysLeft: 0, enforcement: LICENSE_ENFORCEMENT };
    const html = render({ title: "Atlas" });
    expect(html).not.toContain("trial-banner");
    expect(html).toContain("BODY");
  });
});
