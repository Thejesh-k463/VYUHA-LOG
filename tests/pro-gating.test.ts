import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PRO_FEATURES, ENTITLEMENT_PATHS } from "@/lib/license";

/**
 * PRO_FEATURES is the list the upsell card shows; <ProGate> is what actually
 * gates. Nothing in the type system ties them together, and they DID drift:
 * the registry advertised six screens while several substantive analytics
 * pages rendered free. These tests are the coupling — they read the real page
 * files, so a page listed as Pro but left ungated fails here.
 */

const ROOT = path.resolve(__dirname, "..");

/**
 * "/reports/edge-clinic?tab=setups" → app/reports/edge-clinic/page.tsx — the
 * PATH's page.
 *
 * v4.6.0 W3: this used to return null for any href carrying a query string, on
 * the reasoning that such an href is an action on an otherwise-free page
 * (`/trades?add=open`). That reasoning belongs to PARTIAL entries, which the
 * caller already skips on `f.partial` before it gets here. A whole-page entry
 * keyed by a hub TAB URL is a real Pro page, and returning null for it would
 * mean seven Pro screens were never checked for a <ProGate> at all.
 */
/** v5.0 W1: pages sit under a route group ((app) / (public)); the URL drops the group. */
function routeDir(pathname: string): string {
  const rel = pathname === "/" ? "" : pathname;
  const dirs = ["(app)", "(public)"].map((g) => path.join(ROOT, "app", g, rel));
  return dirs.find((d) => fs.existsSync(path.join(d, "page.tsx"))) ?? dirs[0];
}

function pageFileFor(href: string): string | null {
  const pathname = href.split("?")[0].split("#")[0];
  const p = path.join(routeDir(pathname), "page.tsx");
  return fs.existsSync(p) ? p : null;
}

/**
 * "/reports/edge-clinic?tab=setups" → app/reports/edge-clinic/_tabs/setups.tsx —
 * the hub TAB's own body file, or null when the href names no `?tab=` or the
 * file does not exist.
 *
 * v4.7.0 C2: a hub may gate PER TAB. The Edge Clinic's Clinic tab is partial (a
 * free teaser), so its page holds no <ProGate> and each whole-page tab wraps its
 * own body. A whole-page tab entry is gated when its page OR its tab body holds
 * the gate; a partial tab entry is checked against the tab body and the page.
 */
/**
 * A `<ProGate` opening tag in a source file — bare (`<ProGate>`) OR with props
 * (`<ProGate header={…} bodyClassName=…>`, v4.9.0 FX-UI-c / owner ruling C6).
 * Matching only the bare literal would read a header-carrying gate as "ungated"
 * and silently pass every not-gated pin below on a gated page.
 */
const hasGate = (src: string) => /<ProGate[\s>]/.test(src);

function tabFileFor(href: string): string | null {
  const [pathname, query] = href.split("#")[0].split("?");
  if (!query) return null;
  const tab = new URLSearchParams(query).get("tab");
  if (!tab) return null;
  const p = path.join(ROOT, "app", pathname, "_tabs", `${tab}.tsx`);
  return fs.existsSync(p) ? p : null;
}

/** Every `_tabs/<id>.tsx` under app/, as [file, "<hub>?tab=<id>"]. */
function allTabFiles(): [string, string][] {
  return allPageFiles().flatMap((page) => {
    const dir = path.join(path.dirname(page), "_tabs");
    if (!fs.existsSync(dir)) return [];
    const hub = hrefForPageFile(page);
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".tsx"))
      .map((f) => [path.join(dir, f), `${hub}?tab=${f.replace(/\.tsx$/, "")}`] as [string, string]);
  });
}

/** app/(app)/reports/edge/page.tsx → /reports/edge (v5.0 W1: the route group segment is not part of the URL). */
function hrefForPageFile(file: string): string {
  return file
    .slice(path.join(ROOT, "app").length)
    .replace(/\\/g, "/")
    .replace(/\/\([^/)]+\)/g, "")
    .replace(/\/page\.tsx$/, "") || "/";
}

/** Every page.tsx under app/, skipping api/. */
function allPageFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "api") continue;
        walk(full);
      } else if (e.name === "page.tsx") out.push(full);
    }
  };
  walk(path.join(ROOT, "app"));
  return out;
}

const read = (p: string) => fs.readFileSync(p, "utf8");

describe("Pro gating — the registry and the real gates agree", () => {
  it("every advertised Pro page is actually wrapped in <ProGate>", () => {
    const ungated: string[] = [];
    for (const f of PRO_FEATURES) {
      // `partial` entries are Pro capabilities inside FREE pages — they must
      // NOT be page-gated; their own test below checks the entitlement read.
      if (f.partial) continue;
      const file = pageFileFor(f.href);
      // v4.6.0 W3: a Pro entry whose page does not exist is not "nothing to
      // check" — it is an entry pointing nowhere.
      expect(file, `${f.href} names no page.tsx`).not.toBeNull();
      if (!file) continue;
      const src = read(file);
      // v4.7.0 C2: a tab entry may be gated by its own body instead of its page.
      const tab = tabFileFor(f.href);
      const gated = hasGate(src) || (tab != null && hasGate(read(tab)));
      if (!gated) ungated.push(f.href);
    }
    expect(ungated, `advertised as Pro but rendering free: ${ungated.join(", ")}`).toEqual([]);
  });

  it("every page wrapped in <ProGate> is advertised in PRO_FEATURES — the direction that was missing", () => {
    // /trades/report was gated for releases without ever appearing on the
    // upsell card: a user was blocked by something they were never told they
    // would get. This direction makes that class of drift fail CI.
    const advertised = new Set(PRO_FEATURES.filter((f) => !f.partial).map((f) => f.href.split("?")[0]));
    const unadvertised = allPageFiles()
      .filter((p) => hasGate(read(p)))
      .map(hrefForPageFile)
      .filter((h) => !advertised.has(h));
    expect(
      unadvertised,
      `gated but never advertised — blocked by something the upsell card does not mention: ${unadvertised.join(", ")}`,
    ).toEqual([]);
    // v4.7.0 C2: the same direction for a hub TAB body that carries its own gate —
    // its tab URL must be on the upsell card (whole-page, or partial when the gate
    // wraps only the tab's Pro half).
    const allHrefs = new Set(PRO_FEATURES.map((f) => f.href));
    const tabUnadvertised = allTabFiles()
      .filter(([file]) => hasGate(read(file)))
      .map(([, href]) => href)
      .filter((h) => !allHrefs.has(h));
    expect(tabUnadvertised, `tab bodies gated but never advertised: ${tabUnadvertised.join(", ")}`).toEqual([]);
  });

  it("a partially-gated screen really checks entitlement, and is not page-gated", () => {
    for (const f of PRO_FEATURES.filter((x) => x.partial)) {
      const pathname = f.href.split("?")[0];
      const page = path.join(routeDir(pathname), "page.tsx");
      const src = read(page);
      expect(src, `${f.href} must read getEntitlement`).toContain("getEntitlement");
      expect(hasGate(src), `${f.href} is partial — a whole-page <ProGate> would gate the free part`).toBe(false);
      // v4.7.0 C2: a partial hub TAB (`?tab=x`) resolves to `_tabs/x.tsx`, and that
      // tab must see its data THROUGH the entitlement — either it reads
      // getEntitlement itself, or the page hands it a value cut by
      // `getEntitlement().pro` (the Clinic: `clinicStateFor(getClinicState(),
      // getEntitlement().pro)`, so a free copy's payload never carries the report).
      if (/[?&]tab=/.test(f.href)) {
        const tab = tabFileFor(f.href);
        expect(tab, `${f.href} names no _tabs/<id>.tsx`).not.toBeNull();
        if (!tab) continue;
        const tabSrc = read(tab);
        const comp = /export function (\w+)/.exec(tabSrc)?.[1];
        expect(comp, `${tab} exports no tab component`).toBeTruthy();
        const handed = new RegExp(`<${comp}\\b[^>]*getEntitlement\\(\\)\\.pro`).test(src);
        expect(tabSrc.includes("getEntitlement(") || handed, `${f.href}: the tab must receive its data through the entitlement`).toBe(true);
      }
    }
  });

  it("the Live Desk label sells what this build ships — since v4.7.0 C5, Telegram stop/target alerts too (INVERTED, not deleted)", () => {
    // History: 4.1 removed "…and alerts" from this label because no alert code
    // existed — a buyer paying on the strength of it got four of five things.
    // v4.7.0 C5 (ruling Q18, design D14) ships the Pro Telegram stop/target
    // alerts, so the guard flips: the label must NOW name them, and name them
    // as TELEGRAM stop/target alerts (the only alerts Pro sells), and the code
    // that makes the promise true must exist and be Pro-gated server-side.
    const live = PRO_FEATURES.find((f) => f.href === "/live")!;
    expect(live.label).toMatch(/alert/i);
    expect(live.label).toMatch(/Telegram stop\/target alerts/);
    expect(read("lib/telegram/alert-gate.ts")).toMatch(/if \(!input\.pro\) return no\("not-pro"\)/);
    expect(read("app/api/telegram/route.ts")).toMatch(/body\.enabled && !getEntitlement\(\)\.pro/);
    // The things it already shipped stay on the label, so this cannot be
    // satisfied by replacing the sentence.
    expect(live.label).toMatch(/risk at stop/i);
    expect(live.label).toMatch(/portfolio heat/i);
    expect(live.label).toMatch(/chart overlay/i);
    // …and the free record stays named as free (invariant 7).
    expect(live.label).toMatch(/positions, marks and P&L stay free/);
  });

  it("PRO_FEATURES labels are unique — two entries with one label is a copy bug", () => {
    const labels = PRO_FEATURES.map((f) => f.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("activation revalidates EVERY entitlement-dependent route, derived — never a hand list", () => {
    // The hand-written list this replaced covered 4 of 17 Pro screens; a
    // paying customer could activate and still meet the upsell panel. Derived
    // from PRO_FEATURES, a new Pro screen registers itself.
    for (const f of PRO_FEATURES) {
      const pathname = f.href.split("?")[0];
      expect(ENTITLEMENT_PATHS, `${pathname} missing from ENTITLEMENT_PATHS`).toContain(pathname);
    }
    for (const p of ["/", "/settings", "/trades", "/lenses"]) {
      expect(ENTITLEMENT_PATHS).toContain(p);
    }
    expect(new Set(ENTITLEMENT_PATHS).size).toBe(ENTITLEMENT_PATHS.length);
    // And the route must actually use the derived list — a literal report path
    // in the file is the hand-written list creeping back.
    const route = read(path.join(ROOT, "app/api/license/route.ts"));
    expect(route).toContain("ENTITLEMENT_PATHS");
    expect(route).not.toMatch(/"\/reports\//);
  });

  it("every in-app #fragment link points at an id that exists", () => {
    // The locked Open-trade button linked to /settings#license for a release
    // in which no element carried id="license" — the one deep link from a
    // locked feature to the buy surface landed at the top of Settings. This
    // guards the CLASS: scan for fragment links, assert each target id exists
    // somewhere under app/ or components/.
    const trees = ["app", "components"].map((d) => path.join(ROOT, d));
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(e.name)) files.push(full);
      }
    };
    trees.forEach(walk);

    const sources = files.map((f) => ({ f, src: read(f) }));
    const wanted = new Set<string>();
    for (const { src } of sources) {
      for (const m of src.matchAll(/(?:href=|location\.href\s*=\s*)"\/[^"#]*#([A-Za-z][\w-]*)"/g)) {
        wanted.add(m[1]);
      }
    }
    const missing = [...wanted].filter((id) => !sources.some(({ src }) => src.includes(`id="${id}"`)));
    expect(missing, `fragment links with no matching id=: #${missing.join(", #")}`).toEqual([]);
  });

  it("the open-trade entry point is entitlement-gated in the trades client", () => {
    const src = read(path.join(ROOT, "components/trades/trades-client.tsx"));
    // The button must be behind the `pro` flag, not merely styled differently.
    expect(src).toMatch(/\{!pro \?/);
    expect(src).toContain("Open trade");
  });

  it("the CORE JOURNAL stays free — recording trades is never held hostage", () => {
    // Invariant 7. These pages must NOT contain a gate.
    const free = [
      "app/(app)/page.tsx", // dashboard
      "app/(app)/trades/page.tsx",
      "app/(app)/import/page.tsx",
      "app/(app)/playbooks/page.tsx",
      "app/(app)/backup/page.tsx",
      "app/(app)/settings/page.tsx", // must stay reachable to enter a licence
      "app/(app)/cash/page.tsx",
      "app/(app)/help/page.tsx",
      // Hybrid: the grouping/delete half is journal hygiene and must stay
      // free; only the edge columns are Pro, gated by field omission in the
      // server page — never by a whole-page <ProGate>.
      "app/(app)/lenses/page.tsx",
      // The buy surface itself obviously renders unlicensed.
      "app/(app)/pricing/page.tsx",
    ];
    const gated = free.filter((rel) => {
      const p = path.join(ROOT, rel);
      return fs.existsSync(p) && hasGate(read(p));
    });
    expect(gated, `core-journal pages must never be gated: ${gated.join(", ")}`).toEqual([]);
  });

  it("no Pro page is advertised twice", () => {
    const hrefs = PRO_FEATURES.map((f) => f.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("the gate SHOWS the entitlement's reason, in both locked branches", () => {
    // `Entitlement.reason` carries the only sentence that tells a blocked user
    // what actually happened: a revocation message (v2.99.91), a key locked to
    // another computer, an unreadable vault. It was produced and never
    // rendered anywhere — a revoked buyer read "Your annual license has
    // expired", which is untrue and unactionable, and the message the vendor
    // wrote with the list never arrived. Both locked branches must surface it.
    const gate = read(path.join(ROOT, "components/system/pro-gate.tsx"));
    const mentions = gate.split("ent.reason").length - 1;
    expect(mentions, "pro-gate.tsx must render ent.reason in the banner AND block branches").toBeGreaterThanOrEqual(3);
    // …and the heading must not assert an expiry story over a reason that says otherwise.
    expect(gate).toMatch(/ent\.reason \? "This licence is no longer active"/);
  });
});
