// THE F&O BAN DAY LINE (PURE, client-safe) — v4.9.0 W2 FE-03.
//
// One day's ban-list state as `fo_ban_days` (migration 0086) records it. A day
// with a row was read and validated; a day with NO row is UNKNOWN — the
// consent text promises "A day it could not download is shown as unknown, never
// as no ban" (lib/domain/nse-data-disclosure.ts), and this is where it is shown.

export type FoBanDayStatus =
  | { day: string; status: "listed"; count: number }
  | { day: string; status: "nil" }
  | { day: string; status: "unknown" };

export function foBanDayLine(s: FoBanDayStatus): string {
  if (s.status === "listed") return `F&O ban list for ${s.day}: ${s.count} ${s.count === 1 ? "security" : "securities"} in ban (NSE file).`;
  if (s.status === "nil") return `F&O ban list for ${s.day}: NSE states NIL — nothing in ban.`;
  return `F&O ban list for ${s.day}: unknown — not downloaded or not readable. Never read this as "no ban".`;
}
