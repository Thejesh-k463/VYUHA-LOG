import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { UNVERIFIED_PULL_BROKERS } from "@/lib/domain/broker-pull-disclosure";

/**
 * v3.9.1 — positioning guard.
 *
 * Owner directive 2026-09-05: Vyuha is no longer sold as "100% local & offline".
 * The positioning is "Desktop or Web: the trader chooses" — one platform for a
 * trader, from trading to journaling. Vyuha Desktop keeps every technical
 * guarantee it had (serverless Ed25519 licence check, a 7-day trial with no
 * signup, one download-only launch check, the journal in a single SQLite file
 * on the user's PC) but they are stated as FACTS about the desktop app, never
 * as a brand promise about the product.
 *
 * This test guards the buyer-facing SOURCE files. It does not police the word
 * "offline" — that word is still true and still used for technical facts (a
 * licence that verifies with no server, a check that skips silently when the
 * machine has no network). It bans the nine SLOGANS that carried the retired
 * positioning, so a future edit cannot quietly restore it.
 *
 * History files (CHANGELOG.md, docs/DECISIONS.md, docs/prompts/**,
 * docs/V3x0_BUILD_PLAN.md) are deliberately NOT scanned: they record what was
 * once true and are never rewritten.
 *
 * docs/sales/landing-page.standalone.html is GENERATED from landing-page.html
 * by scripts/build-landing.mjs and is .gitignore(d) (:32), so a fresh clone does
 * not have it. When it IS present it is scanned, so a stale 5.7 MB file cannot
 * be emailed to a buyer carrying copy the source no longer says.
 */

const ROOT = path.resolve(__dirname, "..");

/** Every phrase that carried the retired positioning. Matched case-insensitively. */
const STRUCK = [
  "local-first",
  "100% local",
  "offline-first",
  "fully local",
  "never sends a single trade",
  "zero cloud",
  "offline by design",
  "LOCAL · OFFLINE",
  "local & offline",
  // "the app runs offline" is the retired brand promise in a verb. It is not
  // the same claim as "the licence check works offline", which is a fact about
  // one code path and stays sayable.
  "runs offline",
] as const;

/** Buyer-facing surfaces. Every one of these is read by someone deciding whether to buy. */
const SURFACES = [
  "README.md",
  "docs/index.html",
  // The VyuhaLens company pages (2026-10-09) are served on vyuhalens.com beside the landing page.
  "docs/about.html",
  "docs/contact.html",
  "docs/privacy.html",
  "docs/terms.html",
  "docs/sales/landing-page.html",
  "docs/sales/brochure.html",
  "docs/client/README.md",
  "docs/client/INSTALLATION_GUIDE.md",
  "docs/client/PRIVACY.md",
  "docs/client/TERMS.md",
  "docs/client/REFUND_POLICY.md",
  "docs/client/GETTING_STARTED_DECK.html",
  // Ships in the installer AND in the client ZIP, so a buyer reads it.
  "docs/client/THIRD-PARTY-NOTICES.txt",
  "docs/client/OPENALGO_SETUP_GUIDE.html",
  "docs/client/BROKER_API_SETUP_GUIDE.html",
  "src-tauri/tauri.conf.json",
  "src-tauri/loading/index.html",
  "app/(app)/layout.tsx",
  "components/layout/sidebar.tsx",
  "lib/domain/help-content.ts",
  "lib/domain/pricing-comparison.ts",
];

/** `Local &amp; offline` in HTML is the same slogan as `Local & offline`. Decode the
 *  three entities that can hide one before matching. */
function decode(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&#183;|&middot;/g, "·");
}

/** Generated, .gitignore(d) at .gitignore:32 — scanned only when it has been built. */
const GENERATED = ["docs/sales/landing-page.standalone.html"];

function read(rel: string): string {
  return decode(fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

/** All line numbers (1-based) on which `phrase` appears, case-insensitively. */
function hits(text: string, phrase: string): string[] {
  const needle = phrase.toLowerCase();
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.toLowerCase().includes(needle)) out.push(`:${i + 1}  ${line.trim().slice(0, 140)}`);
  });
  return out;
}

describe("positioning copy — 'local-first / 100% local & offline' is retired", () => {
  it.each([...SURFACES, ...GENERATED])("%s carries no struck positioning phrase", (rel) => {
    if (!fs.existsSync(path.join(ROOT, rel))) return; // generated artefact, not in a fresh clone
    const text = read(rel);
    const found: string[] = [];
    for (const phrase of STRUCK) {
      for (const line of hits(text, phrase)) found.push(`${phrase} -> ${rel}${line}`);
    }
    expect(found, `struck positioning phrase in ${rel}:\n${found.join("\n")}`).toEqual([]);
  });

  it("every scanned surface exists and is non-empty", () => {
    for (const rel of SURFACES) {
      expect(fs.existsSync(path.join(ROOT, rel)), `${rel} missing`).toBe(true);
      expect(read(rel).length, `${rel} empty`).toBeGreaterThan(0);
    }
  });

  it("the README anchor the badges point at exists", () => {
    const readme = read("README.md");
    // Renaming the section without renaming the three inbound links leaves dead
    // anchors on the first screen a buyer sees.
    expect(readme).toContain("## 🔒 Your data, your choice of home");
    expect(readme).not.toContain("#-local-first-by-design");
    expect(hits(readme, "#-your-data-your-choice-of-home")).toHaveLength(3);
  });

  it("the sidebar footer and the bump-version regex still agree", () => {
    // scripts/bump-version.mjs rewrites the footer on every release. If the
    // footer text and the regex's capture group drift apart, version bumping
    // silently stops touching the footer and the app shows a stale version.
    const sidebar = read("components/layout/sidebar.tsx");
    const bump = fs.readFileSync(path.join(ROOT, "scripts/bump-version.mjs"), "utf8");
    expect(sidebar).toContain("Vyuha Desktop · v");
    expect(bump).toContain("(Desktop · v)");
    const m = /\/\((Desktop · v)\)\\d\+\\\.\\d\+/.exec(bump);
    expect(m, "bump-version.mjs:79 regex prefix").not.toBeNull();
    expect(sidebar).toContain(m![1]);
  });

  it("the 'where your data lives' cell is word-identical everywhere it is published", () => {
    const CELL = "Your own PC with Vyuha Desktop; a web platform is in development";
    expect(read("lib/domain/pricing-comparison.ts")).toContain(CELL);
    expect(read("docs/sales/landing-page.html")).toContain(CELL);
    const gen = path.join(ROOT, "docs/sales/landing-page.standalone.html");
    if (fs.existsSync(gen)) expect(decode(fs.readFileSync(gen, "utf8"))).toContain(CELL);
  });

  it("the landing page's broker-API pull count agrees with itself, the route and the pricing comparison", () => {
    // v4.3.0 R22: the summary row said "4 broker-API pulls" while the full
    // comparison table's Vyuha row said "3 API pulls" — one page, two numbers.
    // The truth is the API_BROKERS table in the pull route: every native broker
    // API it lists, minus OpenAlgo, which is a bridge TO a broker rather than a
    // broker's own API (README.md:21 names the same four). The import registry
    // carries no API-pull entry, so it cannot be the source for this count.
    const route = fs.readFileSync(path.join(ROOT, "app/api/import/broker/route.ts"), "utf8");
    const block = /const API_BROKERS[^=]*=\s*\{([\s\S]*?)\n\};/.exec(route);
    expect(block, "API_BROKERS object literal not found in app/api/import/broker/route.ts").not.toBeNull();
    const keys = [...block![1].matchAll(/^ {2}([a-z0-9]+): \{/gm)].map((m) => m[1]);
    expect(keys, "API_BROKERS must still list OpenAlgo for the subtraction to mean anything").toContain("openalgo");
    // v4.7.0 C6: a pull still labelled "documented, not yet verified" is offered
    // in the app but never advertised — the marketed count is the VERIFIED ones
    // (DECISIONS 2026-10-04 "v4.7.0 wave C6 BUILT").
    for (const u of UNVERIFIED_PULL_BROKERS) expect(keys, `${u} must be a route API broker for the subtraction to mean anything`).toContain(u);
    const brokerApis = keys.filter((k) => k !== "openalgo" && !UNVERIFIED_PULL_BROKERS.includes(k)).length;

    const pricing = /indianBrokers: ["`][^"`]*?(\d+) broker-API pulls["`]/.exec(read("lib/domain/pricing-comparison.ts"));
    expect(pricing, "pricing-comparison.ts indianBrokers no longer states a broker-API pull count").not.toBeNull();

    const pages: [string, string][] = [["docs/sales/landing-page.html", read("docs/sales/landing-page.html")]];
    const gen = path.join(ROOT, "docs/sales/landing-page.standalone.html");
    if (fs.existsSync(gen)) pages.push(["docs/sales/landing-page.standalone.html", decode(fs.readFileSync(gen, "utf8"))]);
    for (const [rel, html] of pages) {
      const summary = /<td>Indian broker imports<\/td><td class="vy">[^<]*?(\d+) broker-API pulls<\/td>/.exec(html);
      const table = /<tr class="vy"><td>Vyuha<\/td>(?:<td>[^<]*<\/td>)*?<td>[^<]*?(\d+) API pulls<\/td>/.exec(html);
      expect(summary, `${rel}: summary row "Indian broker imports" no longer states N broker-API pulls`).not.toBeNull();
      expect(table, `${rel}: full comparison table's Vyuha row no longer states M API pulls`).not.toBeNull();
      expect(
        { summary: Number(summary![1]), table: Number(table![1]) },
        `${rel}: summary N and table M must both equal the route's broker-API count`,
      ).toEqual({ summary: brokerApis, table: brokerApis });
    }
    expect(Number(pricing![1]), "pricing-comparison.ts broker-API pull count").toBe(brokerApis);
  });

  it("PRIVACY keeps the four-kinds list, scoped to the desktop app", () => {
    // docs/DECISIONS.md :2318, :2560 and :2958 are anchored to this sentence.
    const privacy = read("docs/client/PRIVACY.md");
    expect(privacy).toContain("Exactly four kinds, and only one of them is automatic:");
    expect(privacy).toContain("There is no fifth thing.");
    expect(privacy).toContain("## The network requests Vyuha Desktop makes");
  });

  it("PRIVACY item 3 still discloses the v4.1 Live Desk price poll", () => {
    // v4.1 widened kind 3 rather than adding a fifth: the poll is the SAME kind
    // of request as the pull — the user's own broker bridge, only when they
    // switched it on — which is why the two sentences pinned above are still
    // literally true. The disclosure itself is not self-evident from them,
    // though: a future copy edit could tidy the paragraph away and leave a
    // privacy sheet that never mentions a request made every 1–5 seconds. This
    // pins the cadence sentence so that edit goes red.
    //
    // Whitespace-normalised because the file is hard-wrapped at ~78 columns and
    // the sentence spans three source lines.
    const privacy = read("docs/client/PRIVACY.md").replace(/\s+/g, " ");
    expect(
      privacy,
      "PRIVACY.md no longer states the Live Desk price poll's cadence and where the user sets it",
    ).toContain(
      // v4.7.0 C7: the stream is the primary path in market hours and the
      // slider is the FALLBACK interval — "asks it once every 1–5 seconds" as
      // the primary cadence is gone (design §4: never claimed anywhere).
      "while the Live Desk is open and in the foreground during market hours, Vyuha holds one streaming connection to it and receives prices as they change, and asks it at the interval you set in Settings → Live feed (1–5 seconds) only for a symbol the stream has not priced for 30 seconds",
    );
    expect(privacy, "PRIVACY.md still states the 1–5 s poll as the primary cadence").not.toContain(
      "Vyuha asks it once every 1–5 seconds",
    );
    // …and what it may carry, which is the half a buyer actually worries about.
    expect(privacy, "PRIVACY.md no longer says what the poll does NOT send").toContain(
      "no quantity, no entry price, no P&L, no account",
    );
  });

  it("the web platform is only ever described as in development, never dated", () => {
    // Only lines that talk about OUR web platform are judged — the comparison
    // table quotes a competitor's own "coming soon" and that is reportage.
    const offenders: string[] = [];
    for (const rel of SURFACES) {
      read(rel)
        .split("\n")
        .forEach((line, i) => {
          if (!/web platform/i.test(line)) return;
          if (/coming soon|web platform is (now )?(available|live|here)|web platform launch|by Q[1-4]|in 20\d\d/i.test(line)) {
            offenders.push(`${rel}:${i + 1}  ${line.trim().slice(0, 140)}`);
          }
        });
    }
    expect(offenders, `web platform promised rather than described:\n${offenders.join("\n")}`).toEqual([]);
  });
});

/**
 * v4.6.0 audit DC-1 / DA-3 / UI (instrument-manager): every in-app COUNT of
 * what can be imported is derived, never hand-written. The pricing row read "6"
 * while the registry held 8 brokers; Broker Truth's help said "seven statement
 * files" after four more feeds landed; the instrument panel said "~1,150 NSE
 * symbols" over a 1,379-symbol map. The sources: `brokersWithNativeParser()`
 * (lib/import/registry-meta.ts, AGENTS: the ONLY source of truth for imports)
 * and `RECONCILE_FEEDS` (lib/analytics/reconcile.ts, "the ONE list").
 */
describe("import counts in the app derive from the registry", () => {
  const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

  it("the in-app pricing row states the registry's broker count", async () => {
    const { brokersWithNativeParser } = await import("@/lib/import/registry-meta");
    const { VYUHA_ROW } = await import("@/lib/domain/pricing-comparison");
    expect(VYUHA_ROW.indianBrokers).toMatch(new RegExp(`^${brokersWithNativeParser().length} brokers auto-detected \\+ column mapper`));
  });

  it("the dashboard's empty-state hint counts the registry, and hand-writes no broker count", async () => {
    const src = read("components/dashboard/dashboard-client.tsx");
    expect(src).toContain("${brokersWithNativeParser().length} brokers auto-detect");
    const words = NUMBER_WORDS.join("|");
    expect(src).not.toMatch(new RegExp(`\\b(\\d+|${words}) brokers auto-detect`, "i"));
  });

  it("Broker Truth's help counts and names RECONCILE_FEEDS", async () => {
    const { RECONCILE_FEEDS } = await import("@/lib/analytics/reconcile");
    const { HELP_TOPICS } = await import("@/lib/domain/help-content");
    const topic = HELP_TOPICS.find((t) => t.href === "/reports/reconcile")!;
    expect(topic.steps[0]).toBe(`Import one of the ${RECONCILE_FEEDS.length} statement files, such as a Dhan Realised P&L.`);
    const para = topic.body.find((b) => b.includes("files fill it in"))!;
    expect(para.startsWith(`${RECONCILE_FEEDS.length} files fill it in: `)).toBe(true);
    for (const f of RECONCILE_FEEDS) expect(para).toContain(f.label.split(/ \(| — /)[0]);
  });

  it("the Import help's 'N brokers auto-detected (…)' names exactly the registry's brokers", async () => {
    const { brokersWithNativeParser } = await import("@/lib/import/registry-meta");
    const { BROKER_LABELS } = await import("@/lib/domain/constants");
    const { HELP_ENTRIES } = await import("@/lib/domain/help-content");
    const brokers = brokersWithNativeParser();
    const line = HELP_ENTRIES.flatMap((e) => e.body).find((b) => / brokers auto-detected \(/.test(b));
    expect(line, "help-content.ts no longer states 'N brokers auto-detected (…)'").toBeDefined();
    const m = /^(\w+) brokers auto-detected \(([^)]*)\)/.exec(line!)!;
    expect(NUMBER_WORDS.indexOf(m[1].toLowerCase())).toBe(brokers.length);
    expect(m[2].split(", ").sort()).toEqual(brokers.map((b) => BROKER_LABELS[b]).sort());
  });

  it("the instrument panel hand-writes no NSE symbol count", () => {
    expect(read("components/system/instrument-manager.tsx")).not.toMatch(/~?\d[\d,]* NSE symbols/);
  });
});
