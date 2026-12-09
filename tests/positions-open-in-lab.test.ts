import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { POSITIONS_COPY } from "@/components/live/desk-copy";

/**
 * v4.9.0 W1 IN-08 RC-2 (STATE §0.4 item 24): the Positions card's "Open in Lab"
 * was unpinned. There is no DOM under vitest (no jsdom / happy-dom in the tree,
 * and none may be installed), so the click cannot be fired here; the chain is
 * pinned from SOURCE, hop by hop — the seams-v47-c6 pattern. No e2e spec clicks
 * "Open in Lab" today (e2e/z-live-positions.spec.ts does not), so the browser
 * half is UNPINNED. Each hop is the one place a
 * refactor could silently drop the row or its `side`:
 *
 *   calculator button  onClick={onOpenLab}           (position-calculator.tsx)
 *   card               onOpenLab={onLab}             (position-card.tsx)
 *   tab                onLab={() => onLab(cardRow)}  (positions-tab.tsx — the CARD's row)
 *   desk               onLab={openLab}               (tracker-client.tsx)
 *   openLab            side: r.side → /sizing-lab    (tracker-client.tsx)
 */
const root = path.resolve(__dirname, "..");
const src = (f: string) => readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");

describe("the Positions card's Open in Lab reaches the Lab with the card's row and its side", () => {
  it("the calculator's button carries the copy label and fires onOpenLab", () => {
    expect(POSITIONS_COPY.calcOpenLab).toMatch(/Lab/);
    expect(src("components/live/position-calculator.tsx")).toMatch(/onClick=\{onOpenLab\}\s*\n[^\n]*\n\s*>\s*\n\s*\{POSITIONS_COPY\.calcOpenLab\}/);
  });

  it("the card hands its own onLab to the calculator", () => {
    expect(src("components/live/position-card.tsx")).toMatch(/<PositionCalculator\b[^>]*\bonOpenLab=\{onLab\}/);
  });

  it("the tab binds the CARD's row (not the focused table row) into onLab", () => {
    expect(src("components/live/positions-tab.tsx")).toMatch(/onLab=\{\(\) => onLab\(cardRow\)\}/);
  });

  it("the desk passes openLab, and openLab sends side explicitly to /sizing-lab", () => {
    const desk = src("components/live/tracker-client.tsx");
    expect(desk).toMatch(/<PositionsTab\b[\s\S]{0,2000}?onLab=\{openLab\}/);
    const body = /const openLab = React\.useCallback\(([\s\S]*?)\n {2}\);/.exec(desk)?.[1] ?? "";
    expect(body).toMatch(/side: r\.side/);
    expect(body).toMatch(/router\.push\(`\/sizing-lab\?\$\{params\.toString\(\)\}`\)/);
  });
});
