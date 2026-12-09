import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * v4.9.0 W1 B-FIRST (W0-ADDENDUM) — the onboarding hydration mismatch on a
 * fresh journal: `<Dialog open>` on the wizard's first client render let
 * Radix's hideOthers put `aria-hidden` on the dashboard's not-yet-hydrated
 * server HTML. The wizard now opens only after DashboardClient's mount effect
 * says the page boundary has hydrated. vitest has no DOM here (node env), so
 * this pins the STRUCTURE; the behaviour is proven in the browser by the
 * session (VYUHA_SEED_CLEAN=1, wizard open, zero hydration warnings).
 */
const wizard = readFileSync("components/system/onboarding-wizard.tsx", "utf8");
const dash = readFileSync("components/dashboard/dashboard-client.tsx", "utf8");

describe("the first-run wizard opens only after the dashboard hydrated", () => {
  it("open is gated on the hydration store, read with a false server snapshot", () => {
    expect(wizard).toMatch(/const open = hydrated && show && !closed && pathname === "\/";/);
    expect(wizard).toMatch(/useSyncExternalStore\(subscribeDashboardHydrated, \(\) => dashboardHydrated, \(\) => false\)/);
  });

  it("DashboardClient announces its hydration from a mount effect — no setState in an effect", () => {
    expect(dash).toMatch(/React\.useEffect\(\(\) => \{\s*markDashboardHydrated\(\);\s*\}, \[\]\);/);
    expect(wizard).not.toMatch(/eslint-disable[^\n]*set-state-in-effect/);
  });
});
