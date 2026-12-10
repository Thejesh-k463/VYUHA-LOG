import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { VIRTUAL_THRESHOLD } from "@/components/live/tracker-client";
import { DESK_CHART_BARS, DESK_CHART_SYMBOLS, SPARK_SESSIONS } from "@/components/live/load-desk";

/**
 * `/live` against the render budget, in the family of `tests/render-windowing.test.ts`.
 *
 * The v3.4.0 pass found six routes over budget, and fixed five of them by
 * refusing to put rows nobody looks at into the DOM. `/live` is the first new
 * table since, and its spec §8 budget is 50 and 100 open positions — with a
 * detail pane, a sparkline per row and (Pro) a chart. Every one of those
 * mechanisms is a single prop or a single call that a refactor can delete with
 * nothing going red: `perf:sweep` is not in CI and `/live` has no e2e spec.
 *
 * So these are SOURCE guards, deliberately shallow: they assert the mechanism
 * is still wired, not that it is fast. What proves it is fast is
 * `npm run perf:seed && npm run perf:sweep`.
 *
 * Every match runs on comment-stripped source (v3.7.0 found three guards in
 * this family passing against reverted code because prose describing a
 * mechanism stood in for the mechanism).
 */

const root = path.resolve(__dirname, "..");
const stripComments = (src: string) =>
  src.replace(/(?<![\w,*])\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const read = (p: string) => stripComments(readFileSync(path.join(root, p), "utf8"));

const TRACKER = "components/live/tracker-client.tsx";
const PAGE = "app/(app)/live/page.tsx";

describe("the /live table is windowed beyond the threshold", () => {
  it("windows at 40 rows — under both budget sizes in spec §8", () => {
    expect(VIRTUAL_THRESHOLD).toBe(40);
    expect(VIRTUAL_THRESHOLD).toBeLessThan(50);
    expect(VIRTUAL_THRESHOLD).toBeLessThan(100);
  });

  it("the virtualiser is wired to the visible rows and to a scroll element", () => {
    const src = read(TRACKER);
    expect(src).toContain("useVirtualizer({");
    expect(src).toContain("count: visible.length");
    expect(src).toContain("getScrollElement:");
    expect(src).toContain("visible.length > VIRTUAL_THRESHOLD");
  });

  it("renders the virtual items, not the whole list, once windowed", () => {
    const src = read(TRACKER);
    expect(src).toContain("virtualizer.getVirtualItems()");
    // The windowed branch must be the one that decides what is rendered — a
    // `windowed` flag that only draws spacer rows is the exact bug this catches.
    expect(src).toMatch(/windowed\s*\?\s*virtualizer\.getVirtualItems\(\)/);
    expect(src).toContain("virtualizer.getTotalSize()");
  });

  it("the guard can fire: a de-windowed render fails the same predicate", () => {
    // A guard nobody has seen go red is a guard nobody has tested.
    const reverted = "{visible.map((r) => (<Row key={r.id} row={r} />))}";
    expect(/windowed\s*\?\s*virtualizer\.getVirtualItems\(\)/.test(reverted)).toBe(false);
    expect(reverted.includes("useVirtualizer({")).toBe(false);
  });
});

/**
 * U2 — the keyboard is useless if the row it focuses is off screen.
 *
 * The table lives in a `max-h-[60vh] overflow-auto` box and windows past 40
 * rows, so `j`/`k` moving an INDEX moves nothing the user can see: on the
 * windowed path the focused row is not even mounted. Both paths need their own
 * scroll call, and a refactor that keeps one and drops the other looks fine on
 * a 10-row book and is broken on a 100-row one — which is the budget size.
 */
describe("j / k bring the focused row into view on both paths", () => {
  it("the windowed path asks the virtualiser to scroll to the index", () => {
    const src = read(TRACKER);
    expect(src, "a focused row that is not mounted cannot be scrolled to by the DOM").toMatch(
      /virtualizer\.scrollToIndex\(/,
    );
  });

  it("the plain path scrolls the row element itself, nearest-edge", () => {
    const src = read(TRACKER);
    expect(src).toMatch(/scrollIntoView\(\{\s*block:\s*"nearest"/);
  });

  it("both live on the row-move action, not on a click handler", () => {
    const src = read(TRACKER);
    const move = src.slice(src.indexOf('action === "row-down"'), src.indexOf('action === "focus-filter"'));
    expect(move, "the scroll must happen where j/k are handled").toContain("scrollToIndex");
    expect(move).toContain("scrollIntoView");
  });

  it("the guard can fire: a handler that only moves the index fails it", () => {
    const reverted = 'if (action === "row-down" || action === "row-up") { setFocusIdx((i) => nextIndex(i, n, 1)); }';
    expect(/virtualizer\.scrollToIndex\(/.test(reverted)).toBe(false);
    expect(/scrollIntoView\(\{\s*block:\s*"nearest"/.test(reverted)).toBe(false);
  });
});

describe("nothing on the route maps over every position unbounded", () => {
  it("the server page hands the payload over whole — it does not render a row", () => {
    const src = read(PAGE);
    expect(src).toContain("<TrackerClient");
    // One `.map` here is one server-rendered node per position, outside the
    // window and impossible to virtualise from the client.
    expect(src).not.toMatch(/\.map\(/);
    expect(src).not.toMatch(/data\.rows/);
  });

  it("the client's unwindowed maps are over identity and summary lists, never rows", () => {
    const src = read(TRACKER);
    const maps = [...src.matchAll(/([A-Za-z0-9_.]+)\.map\(/g)].map((m) => m[1]);
    // `rows.map` is allowed only to derive the account-id set; every other
    // list-of-positions map must go through `visible` in the windowed branch.
    const overRows = maps.filter((m) => /^(rows|data\.rows|visible)$/.test(m));
    expect(overRows.sort(), `maps found: ${maps.join(", ")}`).toEqual(["rows", "visible"]);
    expect(src).toContain("new Set(rows.map((r) => r.accountId))");
    // The one `visible.map` is the un-windowed branch's index list, guarded by
    // `windowed` — i.e. at most VIRTUAL_THRESHOLD rows.
    expect(src).toMatch(/:\s*visible\.map\(\(_, i\) => i\)/);
  });

  it("the sector rail states a cap instead of listing every sector", () => {
    expect(read(TRACKER)).toContain("concentration.slice(0, 5)");
  });
});

/**
 * v4.8.0 P1 — the POSITIONS tab's ledger.
 *
 * Measured on the perf book (3,460 open positions, production build):
 * `/live?tab=positions` was a 12.1 MB document with 3,462 `<tr>`, against 741
 * nodes for the Charts tab above. The ledger was a plain `order.map(<PositionRow>)`.
 * It is now the `/risk` pattern — `useRowWindow` + a stated `<ShowMore>` — and
 * the behaviour is asserted in `tests/positions-window.test.ts`; these are the
 * wiring guards a refactor would otherwise delete in silence.
 */
describe("the Positions ledger renders a stated window, not the book", () => {
  const TAB = "components/live/positions-tab.tsx";
  /** The `<PositionRow … />` call site, opening tag to self-close. */
  const callSite = (src: string): string => {
    const at = src.indexOf("<PositionRow");
    return at < 0 ? "" : src.slice(at, src.indexOf("/>", at) + 2);
  };

  it("uses the repo's row window and its Show more control", () => {
    const src = read(TAB);
    expect(src).toContain("useRowWindow(order)");
    expect(src).toMatch(/<ShowMore\s[^>]*hidden=\{hidden\}/);
    expect(src, "the note must count the FILTERED book").toMatch(/<ShowMore\s[^>]*total=\{order\.length\}/);
  });

  it("maps the window into rows — `order` is never mapped into a <PositionRow>", () => {
    const src = read(TAB);
    expect(src).toMatch(/\bshown\.map\(\(r, i\) => \(\s*<PositionRow/);
    expect(src).not.toMatch(/\border\.map\([^)]*\)\s*=>\s*\(?\s*<PositionRow/);
    // The window is derived from the focused row and the open card's row.
    expect(src).toMatch(/windowLimit\(asked\.length, order\.length, Math\.max\(focusIdx, cardIdx\), WINDOW_STEP\)/);
  });

  it("j / k past the window's edge defer the scroll — never scrollIntoView on a row that is not rendered", () => {
    const src = read(TAB);
    const move = src.slice(src.indexOf('action === "row-down"'), src.indexOf('action === "expand"'));
    expect(move).toContain("nextFocusIndex(focusIdx, shown.length, order.length");
    expect(move).toMatch(/if \(next < shown\.length\) \{\s*document\.querySelector\([^)]*\)\?\.scrollIntoView/);
    expect(move).toContain("pendingScroll.current = next");
    // v4.8.0 FIX-B U-2: the mark is raised on every move (the width on screen, or the row past the edge) —
    // tests/positions-window-hold.test.ts replays it; `askFor(next + 1)` past the edge alone let the window shrink.
    expect(move).toContain("askFor(markAfterMove(shown.length, next))");
  });

  it("hands the memoised row nothing that defeats the memo", () => {
    const src = read(TAB);
    expect(src).toContain("export const PositionRow = React.memo(function PositionRow(");
    const call = callSite(src);
    expect(call).not.toBe("");
    // An inline closure or an object built at the call site is a new identity per render.
    expect(call, "an inline arrow reached <PositionRow>").not.toContain("=>");
    expect(call, "the whole payload reached <PositionRow>").not.toMatch(/\bdata=\{data\}/);
    expect(call).toContain("onOpen={openRow}");
    expect(call).toContain("onLab={onLab}");
    expect(src).toMatch(/const openRow = React\.useCallback\(/);
  });

  it("the guards can fire: the pre-window ledger fails every one of them", () => {
    const reverted = `{order.map((r, i) => (
      <PositionRow key={r.id} row={r} index={i} data={data} onOpen={() => { setFocusId(r.id); }} onLab={() => onLab(r)} />
    ))}`;
    expect(/\bshown\.map\(\(r, i\) => \(\s*<PositionRow/.test(reverted)).toBe(false);
    expect(/\border\.map\([^)]*\)\s*=>\s*\(?\s*<PositionRow/.test(reverted)).toBe(true);
    const call = callSite(reverted);
    expect(call.includes("=>")).toBe(true);
    expect(/\bdata=\{data\}/.test(call)).toBe(true);
  });
});

describe("the desk loader does its Positions-only work once per load, not once per row", () => {
  const LOADER = "components/live/load-desk.ts";

  it("corporate actions are indexed by symbol once and read per row from the index", () => {
    const src = read(LOADER);
    const loop = src.indexOf("for (const [i, p] of positions.entries())");
    expect(loop).toBeGreaterThan(-1);
    const index = src.indexOf("indexCorpActions(getCorporateActions(), today)");
    expect(index, "the index is no longer built").toBeGreaterThan(-1);
    expect(index, "the index is built inside the row loop").toBeLessThan(loop);
    expect(src.slice(loop)).toContain("corpActionsOf(corpActionIndex, p.symbol)");
    // The per-row scan: positions × actions, with a trim().toUpperCase() per comparison.
    expect(src).not.toMatch(/\bcorpActionsFor\(/);
  });

  it("the sector and classification chains share one `instruments` read", () => {
    const src = read(LOADER);
    expect(src).toContain("getSectorAndClassificationResolution()");
    expect(src).not.toMatch(/\bgetSectorResolution\(\)/);
    expect(src).not.toMatch(/\bgetClassificationResolution\(\)/);
  });

  it("the guards can fire: the v4.7.0 loader fails them", () => {
    const reverted = "const sectors = getSectorResolution(); const classes = getClassificationResolution(); corpActions: corpActionsFor(corporateActions, p.symbol, today),";
    expect(/\bcorpActionsFor\(/.test(reverted)).toBe(true);
    expect(/\bgetSectorResolution\(\)/.test(reverted)).toBe(true);
    expect(reverted.includes("getSectorAndClassificationResolution()")).toBe(false);
  });
});

describe("the payload itself is capped, and the cap is stated", () => {
  it("bars ship per symbol under a declared ceiling", () => {
    expect(DESK_CHART_BARS).toBe(120);
    expect(DESK_CHART_SYMBOLS).toBe(60);
    expect(SPARK_SESSIONS).toBe(30);
    expect(SPARK_SESSIONS).toBeLessThan(DESK_CHART_BARS);
  });

  it("the loader trims to those caps and reports that it trimmed (invariant 6)", () => {
    const src = read("components/live/load-desk.ts");
    expect(src).toContain("chartSymbols.slice(0, DESK_CHART_SYMBOLS)");
    expect(src).toContain("all.slice(-DESK_CHART_BARS)");
    expect(src).toContain("trimmed");
  });

  it("the chart panel is code-split and never server-rendered", () => {
    const src = read(TRACKER);
    // A 20 KB canvas panel in the first payload is paid for by every user who
    // never opens a row.
    expect(src).toMatch(/dynamic\(\s*\(\) => import\("\.\/position-chart-panel"\)/);
    expect(src).toContain("ssr: false");
    expect(src).not.toContain("position-chart-panel.placeholder");
  });
});
