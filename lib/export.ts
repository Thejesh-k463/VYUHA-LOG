// xlsx is 399 KB and was statically imported here — which put it in the
// client bundle of EVERY screen mounting ExportButtons (dashboard, /risk,
// six reports…), for a function that only ever runs inside an onClick. The
// dynamic import below defers it to the click; the await is imperceptible
// against the file-save dialog that follows.

export interface ExportColumn<T> {
  key: keyof T | string;
  label: string;
  value?: (row: T) => string | number | null;
}

function toMatrix<T>(columns: ExportColumn<T>[], rows: T[]) {
  return rows.map((row) => {
    const o: Record<string, string | number | null> = {};
    const rec = row as Record<string, unknown>;
    for (const c of columns) {
      o[c.label] = c.value ? c.value(row) : ((rec[c.key as string] as unknown) as string | number | null) ?? "";
    }
    return o;
  });
}

type Xlsx = typeof import("xlsx");
type Cell = string | number | null;

function toSheet(XLSX: Xlsx, data: Record<string, Cell>[], header: string[], note?: string) {
  if (!note) return XLSX.utils.json_to_sheet(data, { header });
  const sheet = XLSX.utils.aoa_to_sheet([[note]]);
  XLSX.utils.sheet_add_json(sheet, data, { header, origin: "A2" });
  return sheet;
}

/** A plain signed number written as text (`"-443.14"`, `"+5"`, `"-1,234.5"`, `"-5%"`) — a CA's sums must still work. */
const PLAIN_NUMBER = /^[+-]?(?:\d[\d,]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?%?$/;

/**
 * v4.9.0 W0 SE-03 — CSV formula neutralisation (41-AUDIT-SECURITY F3). A
 * spreadsheet opens a CSV cell starting `= + - @` (or a leading tab / CR) as a
 * FORMULA, so text that arrived from an imported file could run on a CA's
 * machine. Such a STRING cell gets a leading `'` — unless it is a plain signed
 * number. Numbers (typed) pass untouched. CSV only: the XLSX export stores
 * strings as text and is left byte-identical.
 */
export function neutraliseCsvCell<T extends Cell>(v: T): T {
  if (typeof v !== "string" || v === "") return v;
  if (!/^[=+\-@\t\r]/.test(v)) return v;
  if (PLAIN_NUMBER.test(v)) return v;
  return `'${v}` as T;
}

/** The CSV text `exportRows` downloads — header labels, cells and the note line all neutralised. */
export async function rowsToCsv<T>(columns: ExportColumn<T>[], rows: T[], note?: string): Promise<string> {
  const XLSX = await import("xlsx");
  const data = toMatrix(columns, rows).map((o) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [neutraliseCsvCell(k), neutraliseCsvCell(v)])),
  );
  const header = columns.map((c) => neutraliseCsvCell(c.label));
  return XLSX.utils.sheet_to_csv(toSheet(XLSX, data, header, note === undefined ? undefined : neutraliseCsvCell(note)));
}

/** Download the rows as CSV or XLSX (respects whatever filtered rows you pass). */
export async function exportRows<T>(
  filename: string,
  columns: ExportColumn<T>[],
  rows: T[],
  format: "csv" | "xlsx",
  /**
   * An optional single line ABOVE the header row (v4.5.0 wave TP): the tax
   * surfaces pass "Tax person: <label> — accounts: A, B", because a tax file
   * that names no person is a figure nobody can attribute (owner ruling T1).
   * Omitted everywhere else, and the sheet is then byte-identical to before.
   */
  note?: string,
) {
  const XLSX = await import("xlsx");
  if (format === "csv") {
    const csv = await rowsToCsv(columns, rows, note);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    triggerDownload(blob, `${filename}.csv`);
  } else {
    const ws = toSheet(XLSX, toMatrix(columns, rows), columns.map((c) => c.label), note);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Vyuha");
    XLSX.writeFile(wb, `${filename}.xlsx`);
  }
}

function triggerDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
