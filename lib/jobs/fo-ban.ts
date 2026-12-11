import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { tenantStore } from "@/lib/platform/storage/tenant-memo";
import { foBanDays, foBanHistory, restrictedSecurities, settings as settingsTable } from "@/lib/db/schema";
import { parseNseSurveillance } from "@/lib/import/nse-surveillance";
import { replaceRestrictionCategories } from "@/lib/queries/restrictions";
import { istClock, isTradingDay, minutesOf } from "@/lib/domain/market-calendar";
import { toDdmmyyyy } from "@/lib/domain/trading-day";
import { nseDataGate } from "@/lib/domain/nse-data-disclosure";
import { FO_REQUEST_GAP_MS, getNseArchive, refuseNseArchive, rememberNseDataRun, runFoMarks, sha256Hex, type FetchDeps } from "@/lib/jobs/fo-bhavcopy";

// v4.9.0 W2 FE-03 — the opt-in NSE F&O ban-list job and the dated ban HISTORY.
// OFF by default; runs only with "F&O ban list" switched on in Settings AND the
// current NSE data disclosure acknowledged.
//
// ONE PARSER for the job AND the upload (app/api/restrictions/route.ts):
// `parseNseSurveillance` (lib/import/nse-surveillance.ts), wrapped by
// `readBanFile` below, which adds the two refusals a ban HISTORY needs:
//   • a file with no symbols must STATE "NIL" — an empty body without it is a
//     truncated or failed download, and writing it would erase the ban;
//   • the trade date must come from the file's own header.
// A day with a fo_ban_days row was read and validated ('listed' | 'nil'); a
// day with NO row is UNKNOWN — never "not banned" (fetch failed, 404, refused).
//
// EGRESS: nsearchives.nseindia.com only (never archives.nseindia.com, which is
// not on the allowlist; nsearchives serves byte-identical files — checked for
// two dates, FO-SCRAPER-RESEARCH). The request is made by `getNseArchive` in
// lib/jobs/fo-bhavcopy.ts (the one fetch site, registered in egress-guard).

export const NSE_FO_BAN_ARCHIVE = "https://nsearchives.nseindia.com/archives/fo/sec_ban";

export function foBanUrl(isoDate: string): string {
  return `${NSE_FO_BAN_ARCHIVE}/fo_secban_${toDdmmyyyy(isoDate)}.csv`;
}

const NIL_STATED = /Securities\s+in\s+Ban\s+For\s+Trade\s+Date\s+\d{2}-[A-Za-z]{3}-\d{4}\s*:\s*NIL\s*$/i;

export type BanFile =
  | { ok: true; tradeDate: string; status: "listed" | "nil"; symbols: string[] }
  | { ok: false; reason: string };

/** Read one fo_secban file through THE shared parser; refuse what a history must not store. */
export function readBanFile(text: string, fileName?: string): BanFile {
  const parsed = parseNseSurveillance(text, fileName);
  if ("refused" in parsed) return { ok: false, reason: parsed.refused };
  if (parsed.kind !== "fo_ban") return { ok: false, reason: "not an F&O ban list" };
  if (!parsed.asOf) return { ok: false, reason: "the ban list states no trade date" };
  if (parsed.rows.length === 0) {
    const first = (text.replace(/^﻿/, "").split(/\r?\n/)[0] ?? "").trim();
    if (!NIL_STATED.test(first)) {
      return { ok: false, reason: "the ban list has no symbols and does not state NIL — a truncated or failed file, not an empty ban day" };
    }
    return { ok: true, tradeDate: parsed.asOf, status: "nil", symbols: [] };
  }
  return { ok: true, tradeDate: parsed.asOf, status: "listed", symbols: [...new Set(parsed.rows.map((r) => r.symbol))] };
}

/**
 * Store one validated ban day (replacing that day's history) and, when it is the
 * NEWEST day known, replace the `fno_ban` category of restricted_securities —
 * ONLY that category, ONLY from a validated file.
 */
export function storeBanDay(day: Extract<BanFile, { ok: true }>, sourceSha256: string): { appliedToList: boolean } {
  let applied = false;
  recordBanHistory(day, sourceSha256);
  const newest = db.select({ d: foBanDays.tradeDate }).from(foBanDays).orderBy(desc(foBanDays.tradeDate)).limit(1).get();
  const listed = db
    .select({ d: restrictedSecurities.asOfDate })
    .from(restrictedSecurities)
    .where(eq(restrictedSecurities.category, "fno_ban"))
    .orderBy(desc(restrictedSecurities.asOfDate))
    .limit(1)
    .get();
  if (newest?.d === day.tradeDate && (!listed || listed.d <= day.tradeDate)) {
    replaceRestrictionCategories(
      ["fno_ban"],
      day.symbols.map((symbol) => ({ symbol, category: "fno_ban" as const, stage: null, note: null, asOfDate: day.tradeDate, source: "NSE" })),
    );
    applied = true;
  }
  return { appliedToList: applied };
}

/**
 * The HISTORY half only: replace that day's fo_ban_history rows and upsert its
 * fo_ban_days row, in one transaction. The upload route calls this beside its
 * own list replacement; the job calls it through `storeBanDay`.
 */
export function recordBanHistory(day: Extract<BanFile, { ok: true }>, sourceSha256: string): void {
  db.transaction((tx) => {
    tx.delete(foBanHistory).where(eq(foBanHistory.tradeDate, day.tradeDate)).run();
    for (const symbol of day.symbols) tx.insert(foBanHistory).values({ tradeDate: day.tradeDate, symbol, sourceSha256 }).run();
    tx.insert(foBanDays)
      .values({ tradeDate: day.tradeDate, status: day.status, sourceSha256 })
      .onConflictDoUpdate({ target: foBanDays.tradeDate, set: { status: day.status, sourceSha256, fetchedAt: sql`(datetime('now'))` } })
      .run();
  });
}

/** The next NSE session strictly after `isoDate` (bounded walk; null past the calendar). */
function nextSession(isoDate: string): string | null {
  const d = new Date(isoDate + "T00:00:00Z");
  for (let i = 0; i < 14; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    const iso = d.toISOString().slice(0, 10);
    if (isTradingDay(iso)) return iso;
  }
  return null;
}

/** NSE posts file D on the evening of D-1 (Last-Modified ~19:02 IST observed). */
const BAN_PUBLISH_IST = "19:30";

export interface FoBanOutcome {
  ran: boolean;
  reason: string;
  stored: string[];
  unknown: string[];
}

/** The ban job; its outcome is remembered for the Settings card (UB-F4). */
export async function runFoBan(deps: FetchDeps & { now?: Date } = {}): Promise<FoBanOutcome> {
  try {
    const o = await runFoBanOnce(deps);
    rememberNseDataRun("ban", o);
    return o;
  } catch (e) {
    rememberNseDataRun("ban", { ran: false, reason: `failed (${e instanceof Error ? e.message : String(e)})` });
    throw e;
  }
}

/** v5.0 W2 (C-STATE, §4 row 7b): the after-enable run is per BOOK — one tenant's save never reports another's run. */
const pendingByTenant = tenantStore((): { run: Promise<void> | null } => ({ run: null }));
const pendingSlot = () => pendingByTenant.get();

/**
 * UB-F4: run the job(s) a Settings save has just switched ON, once, right away —
 * marks first, then the ban list (the host sees one request at a time, as the
 * app-open runner does). Never throws; the caller fires it with `void` so a
 * hanging host (3 attempts × 30 s per file) never holds the save's response.
 */
export function runNseDataAfterEnable(on: { marks: boolean; ban: boolean }, deps: FetchDeps & { now?: Date } = {}): Promise<void> {
  const run = (async () => {
    if (on.marks) await runFoMarks(deps).catch(() => null);
    if (on.ban) await runFoBan(deps).catch(() => null);
  })();
  pendingSlot().run = run;
  return run;
}

/** The most recent after-enable run in THIS book (tests await it; null before any). */
export function pendingNseDataRun(): Promise<void> | null {
  return pendingSlot().run;
}

async function runFoBanOnce(deps: FetchDeps & { now?: Date }): Promise<FoBanOutcome> {
  const s = db
    .select({ id: settingsTable.id, enabled: settingsTable.foBanEnabled, ack: settingsTable.nseDataAckVersion })
    .from(settingsTable)
    .get();
  if (!s || !nseDataGate({ enabled: s.enabled, ackVersion: s.ack })) {
    return { ran: false, reason: "the F&O ban list is switched off", stored: [], unknown: [] };
  }
  const { date: today, minutes } = istClock(deps.now ?? new Date());
  const targets: string[] = [];
  if (isTradingDay(today)) targets.push(today);
  const next = minutes >= (minutesOf(BAN_PUBLISH_IST) ?? Infinity) ? nextSession(today) : null;
  if (next) targets.push(next);
  const stored: string[] = [];
  const unknown: string[] = [];
  let requested = false;
  for (const day of targets) {
    if (db.select({ d: foBanDays.tradeDate }).from(foBanDays).where(eq(foBanDays.tradeDate, day)).get()) continue;
    if (requested) await (deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(FO_REQUEST_GAP_MS);
    requested = true;
    const got = await getNseArchive(foBanUrl(day), deps);
    if (got.status !== "ok") {
      unknown.push(day);
      continue;
    }
    const text = got.bytes.toString("utf8");
    const file = readBanFile(text, `fo_secban_${toDdmmyyyy(day)}.csv`);
    if (!file.ok || file.tradeDate !== day) {
      refuseNseArchive(got.url, got); // web: never serve a refused body to the next book
      unknown.push(day);
      continue;
    }
    storeBanDay(file, sha256Hex(got.bytes));
    stored.push(day);
  }
  if (stored.length) db.update(settingsTable).set({ lastFoBanDate: stored[stored.length - 1] }).where(eq(settingsTable.id, s.id)).run();
  return {
    ran: stored.length > 0,
    reason: stored.length ? `stored ${stored.join(", ")}` : unknown.length ? `unknown: ${unknown.join(", ")}` : "nothing new",
    stored,
    unknown,
  };
}
