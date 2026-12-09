import { describe, expect, it } from "vitest";
import { neutraliseCsvCell, rowsToCsv, type ExportColumn } from "@/lib/export";

/**
 * v4.9.0 W0 SE-03 (41-AUDIT-SECURITY F3): CSV export neutralises formula cells.
 * A cell starting `= + - @` / tab / CR opens as a formula in a spreadsheet; text
 * from an imported file could reach a CSV sent to a CA. Plain signed numbers
 * (typed or written as text) must still sum.
 */

type Row = { sym: string; note: string; pnl: number | string };
const COLS: ExportColumn<Row>[] = [
  { key: "sym", label: "Symbol" },
  { key: "note", label: "Note" },
  { key: "pnl", label: "P&L" },
];

describe("neutraliseCsvCell", () => {
  it.each(["=1+1", "@x", "+cmd|' /C calc'!A0", "-2+3", "=HYPERLINK(\"http://x\")", "\t=1", "\r=1", "-"])("prefixes %j", (v) => {
    expect(neutraliseCsvCell(v)).toBe(`'${v}`);
  });

  it.each(["-443.14", "-5", "+5", "-1,234.50", "-5%", "1e3", "RELIANCE", "", "a=b"])("leaves %j", (v) => {
    expect(neutraliseCsvCell(v)).toBe(v);
  });

  it("never touches a typed number or null", () => {
    expect(neutraliseCsvCell(-5)).toBe(-5);
    expect(neutraliseCsvCell(null)).toBeNull();
  });
});

describe("rowsToCsv — the CSV branch of exportRows", () => {
  it("neutralises cells and the note line; numbers stay numbers", async () => {
    const csv = await rowsToCsv(
      COLS,
      [
        { sym: "=1+1", note: "@x", pnl: -5 },
        { sym: "INFY", note: "fine", pnl: "-443.14" },
      ],
      "=cmd()",
    );
    const lines = csv.split("\n");
    expect(lines[0]).toBe("'=cmd(),,"); // sheet_to_csv pads the note row to the sheet width
    expect(lines[1]).toBe("Symbol,Note,P&L");
    expect(lines[2]).toBe("'=1+1,'@x,-5");
    expect(lines[3]).toBe("INFY,fine,-443.14");
  });

  it("without a note the header is the first line", async () => {
    const csv = await rowsToCsv(COLS, [{ sym: "+SUM(A1)", note: "", pnl: 1 }]);
    expect(csv.split("\n")).toEqual(["Symbol,Note,P&L", "'+SUM(A1),,1"]);
  });
});
