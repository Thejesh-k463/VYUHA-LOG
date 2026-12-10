import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * v4.9.0 release-audit fix lane FX-UI-a (screens, no money) — the pure and
 * source-level pins. The page renders (calculator key, /atlas header slot)
 * live in tests/fx-ui-a-pages.test.ts (their module mocks would leak here).
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("UB-F5 / UA-F2 — the Trade Ticket panel", () => {
  it("act() releases busy in a finally and says so when the request throws", () => {
    const src = read("components/calculator/trade-ticket-panel.tsx");
    const act = src.slice(src.indexOf("async function act("), src.indexOf("function save()"));
    expect(act).toMatch(/try \{[\s\S]*await post\(body\)[\s\S]*\} catch \{\s*setMessage\(ACT_FAILED\);\s*\} finally \{\s*setBusy\(false\);\s*\}/);
  });

  it("the list window is one constant, stated on screen only when it hides tickets", async () => {
    const m = await import("@/components/calculator/trade-ticket-panel");
    expect(m.TICKET_WINDOW).toBe(20);
    expect(m.ticketWindowLine(20)).toBeNull();
    expect(m.ticketWindowLine(23)).toBe("Showing the latest 20 of 23.");
    const src = read("components/calculator/trade-ticket-panel.tsx");
    expect(src).toContain(".slice(0, TICKET_WINDOW)");
    expect(src).not.toMatch(/\.slice\(0,\s*20\)/);
  });

  it("the grade note has its own Save — for any closed ticket with a changed note, graded or not", async () => {
    const { noteSavable } = await import("@/components/calculator/trade-ticket-panel");
    expect(noteSavable("late entry", null)).toBe(true);
    expect(noteSavable("same", "same")).toBe(false);
    expect(noteSavable(undefined, "x")).toBe(false);
    // Owner 2026-12-10 ("Yes, allow it"): the "note" action saves a note with no grade.
    expect(noteSavable("a note", null)).toBe(true);
    const src = read("components/calculator/trade-ticket-panel.tsx");
    expect(src).toMatch(/data-testid="ticket-note-save"[\s\S]{0,200}action: "note", id: k\.id, note:/);
    expect(src).not.toContain("Pick a grade to save the note.");
  });
});

describe("UB-F3 / DB-F11 — the review queue's informative order", () => {
  it("'Most informative first' is the default and a stored older choice is honoured", async () => {
    const p = await import("@/components/review/review-prefs");
    expect(p.DEFAULT_REVIEW_PREFS.sort).toBe("informative");
    expect(p.REVIEW_SORT_LABELS.informative).toBe("Most informative first");
    expect(p.reviewPrefsOrDefault(null).sort).toBe("informative");
    expect(p.reviewPrefsOrDefault(JSON.stringify({ v: 1, scope: "all" })).sort).toBe("informative");
    expect(p.reviewPrefsOrDefault(JSON.stringify({ v: 1, sort: "recent" })).sort).toBe("recent");
    expect(p.reviewPrefsOrDefault(JSON.stringify({ v: 1, sort: "worst" })).sort).toBe("worst");
  });

  it("the informative sort keeps the server's order untouched", async () => {
    const { sortRows } = await import("@/components/review/review-queue-panel");
    // Server order (rankReviewQueue): NOT date order, NOT pnl order.
    const rows = [
      { id: 3, sellDate: "2026-11-02", netPnl: -50 },
      { id: 9, sellDate: "2026-12-01", netPnl: 10 },
      { id: 1, sellDate: "2026-10-05", netPnl: -900 },
    ] as unknown as Parameters<typeof sortRows>[0];
    expect(sortRows(rows, "informative").map((r) => r.id)).toEqual([3, 9, 1]);
    expect(sortRows(rows, "recent").map((r) => r.id)).toEqual([9, 3, 1]);
  });

  it("the window copy matches the active sort — never 'ranked first' over a newest-first list", async () => {
    const { queueWindowTail } = await import("@/components/review/review-queue-panel");
    expect(queueWindowTail("informative", 50, 7)).toBe(". The 50 most informative are loaded here, most informative first; 7 more are not on this page.");
    expect(queueWindowTail("recent", 50, 1)).toBe(". The 50 most informative are loaded here, listed newest close first; 1 more is not on this page.");
    expect(queueWindowTail("worst", 50, 0)).toBe(", largest loss first.");
    expect(read("components/review/review-queue-panel.tsx")).not.toContain("ranked first are loaded");
  });

  it("the getting-started pill describes the informative order", async () => {
    const { GETTING_STARTED_STEPS } = await import("@/lib/domain/getting-started");
    const hint = GETTING_STARTED_STEPS.find((s) => s.id === "review")!.hint;
    expect(hint).toContain("most informative first");
    expect(hint).not.toContain("newest first");
  });
});

describe("UA-F3 — hover uses --motion-1", () => {
  // components/risk/risk-cockpit-client.tsx:436 is FX-MKT's (scope correction); not pinned here.
  it("the shared button", () => {
    const btn = read("components/ui/button.tsx");
    expect(btn).toContain("transition-[background-color,border-color,box-shadow,color] duration-[var(--motion-1)]");
    // Re-check (2026-12-10): the class must END there — a glued "duration-[…]focus-visible:…" token is neither class.
    expect(btn).toMatch(/duration-\[var\(--motion-1\)\] focus-visible:outline-none/);
    expect(btn).not.toContain("duration-150");
  });
});

describe("CC-F2 — the CA packet's failure is caught and said", () => {
  it("names what happened on each side of the server's ok", async () => {
    const { caPacketFailureMessage } = await import("@/components/reports/itr-export");
    expect(caPacketFailureMessage(true)).toBe("The packet was generated and recorded, but the file could not be written — generate again.");
    expect(caPacketFailureMessage(false)).toContain("could not be generated");
  });

  it("generate() catches and reports it", () => {
    const src = read("components/reports/itr-export.tsx");
    const gen = src.slice(src.indexOf("async function generate()"));
    expect(gen).toMatch(/recorded = true;[\s\S]*\} catch \{\s*setMessage\(caPacketFailureMessage\(recorded\)\);/);
  });
});

describe("DB-F14 (UX-13 remainder) — Costs scope labels and table overflow", () => {
  it("every Costs figure says which trades it counts", () => {
    const src = read("app/reports/costs/_tabs/charges.tsx");
    expect(src).toContain('const SCOPE_ALL = "Every trade in this view, open positions included.";');
    expect(src).toMatch(/const SCOPE_MONTH =\s*"Closed trades only, by the month they closed/);
    expect(src).toContain('data-testid="costs-scope">{SCOPE_ALL}');
    expect(src).toContain('<ChargeTable title="By segment" scope={SCOPE_ALL}');
    expect(src).toContain('<ChargeTable title="By month" scope={SCOPE_MONTH}');
    // The labels state what the code counts: month rows are sell-dated trades only.
    expect(read("lib/analytics/charges-report.ts")).toMatch(/chargesByMonth[\s\S]{0,120}trades\.filter\(\(t\) => t\.sellDate\)/);
  });

  it("a table can scroll inside its box rather than widen the page (source level; no browser)", () => {
    // ReportTable — the shared table chrome — scrolls its own overflow.
    expect(read("components/ui/report-table.tsx")).toMatch(/"table-luxe overflow-auto /);
    // Every file that hand-rolls a <table> either uses ReportTable or sets an
    // overflow container. File-level, so a second unwrapped table in a file that
    // wraps one is not caught. KNOWN (outside FX-UI-a's set, listed for the
    // session — not verified either way in a browser):
    const KNOWN = new Set([
      "app/(app)/trades/report/page.tsx",
      "components/sizing/lab-client.tsx",
      "components/sizing/write-back-dialog.tsx",
      "components/system/snapshot-card.tsx",
    ]);
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const rel = `${d}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (rel.endsWith(".tsx")) files.push(rel);
      }
    };
    walk("app");
    walk("components");
    const bad = files.filter((f) => {
      const s = read(f);
      return s.includes("<table") && !/overflow-x-auto|overflow-auto|ReportTable/.test(s) && !KNOWN.has(f);
    });
    expect(bad).toEqual([]);
  });
});
