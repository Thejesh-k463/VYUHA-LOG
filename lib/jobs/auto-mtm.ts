import "server-only";
import { inflateRawSync } from "node:zlib";
import { db } from "@/lib/db";
import { settings as settingsTable, trades as tradesTable } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { getSelectedAccountId } from "@/lib/queries/accounts";
import { applyBhavcopyMtm, type BhavcopyMtmResult } from "@/lib/import/mtm-bhavcopy";
import { toDdmmyyyy } from "@/lib/domain/trading-day";
import { latestBhavcopyDate, previousTradingDay } from "@/lib/domain/market-calendar";
import { getMtmMap } from "@/lib/queries/mtm";
import { getContractMarkMap } from "@/lib/queries/fo-marks";
import { detectBreaches, type AlertPositionInput, type Breach } from "@/lib/risk/alerts";
import { storedMarkFor } from "@/lib/analytics/positions";
import { sideOf } from "@/lib/domain/side";
import { edition } from "@/lib/platform/edition";
import { sharedState } from "@/lib/platform/storage/tenant-memo";

// T3.8 — opt-in EOD auto-MTM. The user's toggle in Settings is the ONLY thing
// that allows a network fetch; everything fails silently offline (offline-first
// app, NSE blocks aggressively). Runs at most once per bhavcopy date.
//
// User-control contract:
//   - disabled by default; nothing fetches until the user turns it on
//   - overwrites MTM ONLY for symbols present in the file (manual marks for
//     unmatched symbols stay untouched) — stated in the Settings caution copy
//   - every run lands in the audit log via applyBhavcopyMtm

export interface AutoMtmOutcome {
  ran: boolean;
  reason: string; // why it ran / didn't — surfaced in the UI status line
  date: string | null; // bhavcopy date applied
  priced: number;
  equityHeld: number;
  breaches: Breach[]; // SL/TSL/target breaches detected on the fresh marks (T3.9)
}

const NSE_ARCHIVE = "https://nsearchives.nseindia.com/products/content";
/** UDiFF lives on the SAME host, under a different path. No new host — see
 *  docs/client/PRIVACY.md item 2 and tests/egress-guard.test.ts. */
const NSE_UDIFF = "https://nsearchives.nseindia.com/content/cm";

/** Browser-shaped headers: NSE 403s default fetch UAs. */
const NSE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Accept: "text/csv,*/*",
  Referer: "https://www.nseindia.com/",
} as const;

/**
 * One attempt's budget. Exported because the bhavcopy walkers' dead-run rule
 * (`BACKFILL_DEAD_AFTER_MS` in bhavcopy-backfill.ts) must exceed the longest
 * silence one `fetchBhavcopyForDate` can legitimately go: TWO attempts (UDiFF,
 * then legacy) of this each. A threshold shorter than that read a live run as
 * dead and started a second walker on the same host (W5 skeptic item 1).
 */
export const FETCH_TIMEOUT_MS = 15_000;

/** Which of the two files answered. Surfaced so a run can be audited. */
export type BhavcopySource = "udiff" | "legacy";

export interface BhavcopyFetch {
  text: string;
  source: BhavcopySource;
  url: string;
}

/**
 * Extract the single CSV member of an NSE `.csv.zip`, with `node:zlib` only.
 *
 * NSE's UDiFF archive is one deflated member, no encryption, no data
 * descriptor (verified 2026-09-06 against BhavCopy_NSE_CM_0_0_0_20260904_F_0000
 * .csv.zip: local header at offset 0, method 8, csize 204,132 → 629,901 bytes).
 * A dependency for that would be a `package-lock.json` rewrite, which AGENTS.md
 * forbids casually, so the ~20 lines live here. Anything unexpected returns
 * `null` and the caller falls back to the legacy CSV rather than throwing.
 */
export function unzipSingleCsv(buf: Buffer): string | null {
  try {
    if (buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) return null;
    const flags = buf.readUInt16LE(6);
    if (flags & 0x1) return null; // encrypted
    const method = buf.readUInt16LE(8);
    const csize = buf.readUInt32LE(18);
    const nameLen = buf.readUInt16LE(26);
    const extraLen = buf.readUInt16LE(28);
    const start = 30 + nameLen + extraLen;
    // csize 0 means the sizes are in a trailing data descriptor; inflate stops
    // at the end of the deflate stream either way, so hand it the remainder.
    const body = csize > 0 ? buf.subarray(start, start + csize) : buf.subarray(start);
    if (method === 0) return body.toString("utf8");
    if (method !== 8) return null;
    return inflateRawSync(body).toString("utf8");
  } catch {
    return null; // truncated, encrypted, or not a zip at all
  }
}

async function getBytes(url: string): Promise<Buffer | null> {
  try {
    // SCA-C18: never follow a redirect (a 3xx to another host is a request the
    // egress guard never saw) — any 3xx is a failed fetch, like any other non-2xx.
    const res = await fetch(url, { headers: { ...NSE_HEADERS }, redirect: "manual", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok || res.type === "opaqueredirect") return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null; // offline / blocked / timeout → caller walks back or skips
  }
}

/** Does this look like a cash bhavcopy rather than a holiday HTML error page? */
function looksLikeBhavcopy(text: string): boolean {
  return text.includes("SYMBOL") || text.includes("TckrSymb");
}

/**
 * One session's bhavcopy — UDiFF FIRST, legacy `sec_bhavdata_full` second
 * (research answer Q48).
 *
 * UDiFF is NSE's current publication and the legacy full file is the one NSE
 * has been signalling it will retire; taking UDiFF first means the app keeps
 * working the day the old path stops answering, and the fallback means nothing
 * breaks today if UDiFF 404s for a session. The legacy file is also the only
 * one carrying DELIV_QTY, which is why `parseBhavcopy` keeps that column when
 * the fallback is what answered.
 */
export async function fetchBhavcopyForDate(isoDate: string): Promise<BhavcopyFetch | null> {
  if (edition() !== "web") return fetchBhavcopyOnce(isoDate, getBytes);
  // v5.0 W2 (C-STATE fix round): on WEB many books share one process and one IP. The session's file is
  // PUBLIC market data, so a date is fetched ONCE — callers in flight together share the request, and a
  // VALIDATED file (fetchBhavcopyOnce returned it) is kept for NSE_BHAV_KEEP_MS — and every request to
  // NSE goes through ONE process-wide queue at BACKFILL's stated pace (one at a time, NSE_PACE_MS
  // apart), however many books walk at once. The per-book lock still guards each book's envelope and
  // its writes. Desktop (one book, its own lock and pace): unchanged.
  const shared = sharedState("auto-mtm.bhavcopy-files", () => ({
    inflight: new Map<string, Promise<BhavcopyFetch | null>>(),
    kept: new Map<string, { at: number; got: BhavcopyFetch }>(),
  }));
  const kept = shared.kept.get(isoDate);
  if (kept && Date.now() - kept.at < NSE_BHAV_KEEP_MS) return kept.got;
  if (kept) shared.kept.delete(isoDate);
  const running = shared.inflight.get(isoDate);
  if (running) return running;
  const p = fetchBhavcopyOnce(isoDate, (url) => pacedNse(() => getBytes(url)))
    .then((got) => {
      if (got) {
        shared.kept.set(isoDate, { at: Date.now(), got });
        while (shared.kept.size > NSE_BHAV_KEEP) shared.kept.delete(shared.kept.keys().next().value as string);
      }
      return got;
    })
    .finally(() => {
      if (shared.inflight.get(isoDate) === p) shared.inflight.delete(isoDate);
    });
  shared.inflight.set(isoDate, p);
  return p;
}

/** Web: the gap between two NSE requests from this process (BACKFILL_RATE_LIMIT_MS's 1.5 s). */
export const NSE_PACE_MS = 1_500;
/** Web: how long / how many validated session files are kept for the next book. */
export const NSE_BHAV_KEEP_MS = 900_000; // 15 minutes
export const NSE_BHAV_KEEP = 4;

const nsePacer = () =>
  sharedState("auto-mtm.nse-pacer", () => ({ tail: Promise.resolve() as Promise<unknown>, lastStart: 0, paceMs: NSE_PACE_MS }));

/** Tests only: shorten the process-wide pace (returns the previous value). */
export function __setNsePaceMsForTests(ms: number): number {
  const q = nsePacer();
  const prev = q.paceMs;
  q.paceMs = ms;
  return prev;
}

/** Web: ONE process-wide sequential queue for NSE requests, at least `paceMs` between their starts. */
function pacedNse<T>(fn: () => Promise<T>): Promise<T> {
  const q = nsePacer();
  const run = q.tail.then(async () => {
    const wait = q.lastStart + q.paceMs - Date.now();
    if (wait > 0) await new Promise<void>((r) => setTimeout(r, wait));
    q.lastStart = Date.now();
    return fn();
  });
  q.tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function fetchBhavcopyOnce(isoDate: string, getBytes: (url: string) => Promise<Buffer | null>): Promise<BhavcopyFetch | null> {
  const udiffUrl = `${NSE_UDIFF}/BhavCopy_NSE_CM_0_0_0_${isoDate.replace(/-/g, "")}_F_0000.csv.zip`;
  const zip = await getBytes(udiffUrl);
  if (zip) {
    const csv = unzipSingleCsv(zip);
    if (csv && looksLikeBhavcopy(csv)) return { text: csv, source: "udiff", url: udiffUrl };
  }
  const legacyUrl = `${NSE_ARCHIVE}/sec_bhavdata_full_${toDdmmyyyy(isoDate)}.csv`;
  const bytes = await getBytes(legacyUrl);
  if (!bytes) return null;
  const text = bytes.toString("utf8");
  return looksLikeBhavcopy(text) ? { text, source: "legacy", url: legacyUrl } : null;
}

/** How wide a breach scan reaches. `accountId` follows the house rule
 *  `accountId > 0 ? filter : all` — 0 and null are both "every account", so the
 *  All-accounts VIEW behaves here exactly as it does in every `lib/queries/*`
 *  read (invariant 8). */
export interface BreachScanScope {
  accountId: number | null;
}

/**
 * Breach scan over open positions using the freshest MTM map (T3.9).
 *
 * Projected to the 13 columns `AlertPositionInput` needs — same WHERE, same
 * rows in the same order (perf sweep 2026-08-29: 33 ms → 6 ms at 3.5k open).
 *
 * SCOPE (owner ruling, 2026-09-08). Called with no argument this reads EVERY
 * account, which is what the EOD auto-MTM job needs: it prices every account
 * from one bhavcopy, so it must report on every account it just marked. The two
 * PAGE banners are account-scoped surfaces and must not be — they use
 * `scanBreachesForSelectedAccount()` below, or an explicit scope.
 */
export function scanBreaches(scope?: BreachScanScope): Breach[] {
  const accountId = scope?.accountId ?? 0;
  const isOpen = eq(tradesTable.isOpen, true);
  const open = db
    .select({
      id: tradesTable.id,
      symbol: tradesTable.symbol,
      tradingsymbol: tradesTable.tradingsymbol,
      // `storedMarkFor` needs it: a derivative reads its own contract's mark,
      // never the underlying's (owner ruling A-1).
      instrumentType: tradesTable.instrumentType,
      // v4.9.0 W2 FE-02: the contract key's fields (NSE F&O bhavcopy marks).
      exchange: tradesTable.exchange,
      expiry: tradesTable.expiry,
      strike: tradesTable.strike,
      optionType: tradesTable.optionType,
      buyQty: tradesTable.buyQty,
      sellQty: tradesTable.sellQty,
      avgBuyPrice: tradesTable.avgBuyPrice,
      avgSellPrice: tradesTable.avgSellPrice,
      closingPrice: tradesTable.closingPrice,
      slPlanned: tradesTable.slPlanned,
      trailingSl: tradesTable.trailingSl,
      targetPlanned: tradesTable.targetPlanned,
      riskAmount: tradesTable.riskAmount,
    })
    .from(tradesTable)
    .where(accountId > 0 ? and(isOpen, eq(tradesTable.accountId, accountId)) : isOpen)
    .all();
  const mtm = getMtmMap();
  const contractMarks = getContractMarkMap(open);
  const inputs: AlertPositionInput[] = open.map((t) => {
    const isShort = sideOf(t) === "short";
    return {
      id: t.id,
      symbol: t.symbol,
      side: isShort ? "short" : "long",
      qty: Math.abs(t.buyQty - t.sellQty) || (isShort ? t.sellQty : t.buyQty),
      entry: isShort ? t.avgSellPrice : t.avgBuyPrice,
      // Equity: stored symbol → stored contract → close. Derivative: stored
      // contract → close, NEVER the underlying's cash mark (owner ruling A-1)
      // — that rung raised "NIFTY: mark 23450 has reached your target 150" on
      // an option whose premium had not moved. The 0 tail stays: it is the
      // "no mark at all" signal `detectBreaches` skips on (`!(p.mtm > 0)`).
      mtm: storedMarkFor(t, mtm, contractMarks) ?? t.closingPrice ?? 0,
      slPlanned: t.slPlanned,
      trailingSl: t.trailingSl,
      targetPlanned: t.targetPlanned,
      riskAmount: t.riskAmount,
    };
  });
  return detectBreaches(inputs);
}

/**
 * The scan the two PAGE banners run (app/page.tsx, app/risk/page.tsx).
 *
 * A banner sits on an account-scoped page, so it speaks for the account on
 * screen: with "Personal" selected, the whole-database scan raised a stop
 * breach naming a symbol that is not in the book below it — invariant 8's exact
 * failure mode, where nothing on screen looks broken. `getSelectedAccountId()`
 * resolves the selection and 0 (the All-accounts view) reads every account,
 * the same rule every `lib/queries/*` read applies.
 */
export function scanBreachesForSelectedAccount(): Breach[] {
  return scanBreaches({ accountId: getSelectedAccountId() });
}

export async function runAutoMtm(now = new Date()): Promise<AutoMtmOutcome> {
  const settings = db.select().from(settingsTable).limit(1).all()[0];
  const none = (reason: string): AutoMtmOutcome => ({ ran: false, reason, date: null, priced: 0, equityHeld: 0, breaches: [] });
  if (!settings) return none("No settings row.");
  if (!settings.autoMtmEnabled) return none("Auto-MTM is off — enable it in Settings if you want EOD closes fetched automatically.");

  let target = latestBhavcopyDate(now);
  if (settings.lastAutoMtmDate === target) {
    return { ...none(`Already applied the ${target} bhavcopy.`), date: target };
  }

  // Walk back past a missing file (max 3). Since v4.6.0 W1 `latestBhavcopyDate`
  // and `previousTradingDay` read the market calendar — a listed holiday is
  // skipped and a special Sunday session is visited (R4 #11) — but a bhavcopy
  // can still be absent for reasons no calendar knows (a late publication, a
  // blocked network, a year the list does not cover), so the missing-file walk
  // stays. Nothing here writes a mark under a date, so the F1 defect (a mark
  // dated to a non-session day) has no equivalent on this path.
  let got: BhavcopyFetch | null = null;
  for (let i = 0; i < 3 && !got; i++) {
    got = await fetchBhavcopyForDate(target);
    if (!got) {
      if (settings.lastAutoMtmDate === previousTradingDay(target)) {
        return none(`No bhavcopy for ${target} yet (holiday or not published) — already current through ${settings.lastAutoMtmDate}.`);
      }
      if (i < 2) target = previousTradingDay(target);
    }
  }
  if (!got) return none("NSE bhavcopy unreachable (offline, blocked, or holiday run) — skipped silently; manual MTM still works.");

  const result: BhavcopyMtmResult = applyBhavcopyMtm(got.text);
  if (!result.ok) return none(`Bhavcopy fetched but not applied: ${result.message}`);

  db.update(settingsTable)
    .set({ lastAutoMtmDate: result.date ?? target })
    .where(eq(settingsTable.id, settings.id))
    .run();

  return {
    ran: true,
    reason: result.message,
    date: result.date ?? target,
    priced: result.priced,
    equityHeld: result.equityHeld,
    breaches: scanBreaches(),
  };
}
