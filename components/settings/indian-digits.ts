/**
 * v4.9.0 UX-13 (research 46 E12b): Settings' capital inputs showed "1300000"
 * beside a "₹13.00L" display — an invitation to mis-key a zero. The input now
 * SHOWS Indian grouping (13,00,000) while the form state keeps the plain
 * amount the route already parses (`z.coerce.number()`), so nothing about what
 * is saved changes. Rupees at runtime (invariant 1): this never scales a value.
 */

/** Keep digits and the FIRST decimal point; drop grouping commas, spaces, ₹. */
export function cleanAmount(s: string): string {
  let out = "";
  let dot = false;
  for (const ch of s) {
    if (ch >= "0" && ch <= "9") out += ch;
    else if (ch === "." && !dot) {
      dot = true;
      out += ch;
    }
  }
  return out;
}

/** "1300000" → "13,00,000"; "1234567.5" → "12,34,567.5". Input is a cleaned amount. */
export function groupIndian(clean: string): string {
  const [int, frac] = clean.split(".");
  let grouped = int;
  if (int.length > 3) {
    const head = int.slice(0, -3);
    const tail = int.slice(-3);
    grouped = `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${tail}`;
  }
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}
