import "server-only";
import { createHash } from "node:crypto";
import { desc, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { foContractMarks, settings as settingsTable, trades as tradesTable } from "@/lib/db/schema";
import { unzipSingleCsv } from "@/lib/jobs/auto-mtm";
import { latestBhavcopyDate } from "@/lib/domain/market-calendar";
import { nseDataGate } from "@/lib/domain/nse-data-disclosure";
import { strikeToPaise } from "@/lib/domain/contract-key";
import { edition } from "@/lib/platform/edition";
import { sharedState, tenantState } from "@/lib/platform/storage/tenant-memo";

// v4.9.0 W2 FE-02 — the opt-in NSE F&O bhavcopy job. OFF by default: nothing
// is requested until the user switches "F&O marks" on in Settings AND has
// acknowledged the current NSE data disclosure (lib/domain/nse-data-disclosure.ts).
//
// EGRESS: ONE host, nsearchives.nseindia.com (the host the end-of-day prices
// already use; docs/client/PRIVACY.md item 2, tests/egress-guard.test.ts).
// www.nseindia.com appears ONLY as a Referer header value — no request, no
// cookie warm-up, is ever made to it (SENTINEL's warm-up would break the guard).
//
// What is stored (fo_contract_marks, migration 0085): every STO/IDO/STF/IDF row
// of the file, upserted on the W2.0 unique key (the strike and option side fold
// their NULLs with coalesce, so a future never duplicates on a re-fetch). The
// MARK is chosen at READ time by `foMarkOfRow` (lib/domain/contract-key.ts):
// an option's ClsPric, a future's SttlmPric — every price column is kept as a
// REAL per-unit level (invariant 1), the strike as integer paise (the key).

export const NSE_FO_ARCHIVE = "https://nsearchives.nseindia.com/content/fo";

/** Same browser-shaped headers as lib/jobs/auto-mtm.ts (not exported there). */
const NSE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Accept: "*/*",
  Referer: "https://www.nseindia.com/",
} as const;

/** The file's 34 columns, in NSE's order (2026-12-08 file, MANIFEST). */
export const FO_BHAV_COLUMNS = [
  "TradDt", "BizDt", "Sgmt", "Src", "FinInstrmTp", "FinInstrmId", "ISIN", "TckrSymb", "SctySrs", "XpryDt",
  "FininstrmActlXpryDt", "StrkPric", "OptnTp", "FinInstrmNm", "OpnPric", "HghPric", "LwPric", "ClsPric", "LastPric",
  "PrvsClsgPric", "UndrlygPric", "SttlmPric", "OpnIntrst", "ChngInOpnIntrst", "TtlTradgVol", "TtlTrfVal",
  "TtlNbOfTxsExctd", "SsnId", "NewBrdLotQty", "Rmks", "Rsvd1", "Rsvd2", "Rsvd3", "Rsvd4",
] as const;

/** A real F&O file has ~40,000 rows; fewer than this is a truncated or wrong file. */
export const FO_MIN_ROWS = 1000;
/** Spacing between two requests to the host (FO-SCRAPER-RESEARCH). */
export const FO_REQUEST_GAP_MS = 2000;
/** Attempts per file on a retryable answer (network error, 403, 429, 5xx). */
export const FO_MAX_ATTEMPTS = 3;
const FETCH_TIMEOUT_MS = 30_000;

export interface FoMarkInsert {
  tradDt: string;
  tckrSymb: string;
  instr: "STO" | "IDO" | "STF" | "IDF";
  xpryDt: string;
  actlXpryDt: string;
  strikePaise: number | null;
  optnTp: "CE" | "PE" | null;
  clsPric: number | null;
  sttlmPric: number | null;
  opnPric: number | null;
  prvsClsgPric: number | null;
  ttlTradgVol: number | null;
  newBrdLotQty: number | null;
}

export type FoParse = { ok: true; rows: FoMarkInsert[] } | { ok: false; reason: string };

const INSTR = new Set(["STO", "IDO", "STF", "IDF"]);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function num(s: string | undefined): number | null {
  if (s == null || s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse and VALIDATE one F&O bhavcopy for the session `isoDate`. Refuses (never
 * partially stores) an HTML page, a file without its terminal newline, a header
 * that is not NSE's 34 columns, a row of another day, an unknown instrument or
 * a malformed contract, and a file of fewer than FO_MIN_ROWS rows.
 */
export function parseFoBhavcopy(text: string, isoDate: string, minRows = FO_MIN_ROWS): FoParse {
  const t = text.replace(/^﻿/, "");
  if (/^\s*</.test(t)) return { ok: false, reason: "not a CSV (an HTML page)" };
  if (!t.endsWith("\n")) return { ok: false, reason: "truncated (no terminal newline)" };
  const lines = t.replace(/\r\n/g, "\n").split("\n").filter((l) => l.length > 0);
  if (lines[0] !== FO_BHAV_COLUMNS.join(",")) return { ok: false, reason: "header is not NSE's 34-column F&O bhavcopy" };
  const rows: FoMarkInsert[] = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(",");
    if (c.length !== FO_BHAV_COLUMNS.length) return { ok: false, reason: `row ${i}: ${c.length} columns` };
    const [tradDt, , , , instr, , , tckrSymb, , xpryDt, actlXpryDt, strk, optnTp] = c;
    if (tradDt !== isoDate) return { ok: false, reason: `row ${i}: TradDt ${tradDt} is not ${isoDate}` };
    if (!INSTR.has(instr)) return { ok: false, reason: `row ${i}: instrument ${instr}` };
    if (!tckrSymb || !ISO_DAY.test(xpryDt) || !ISO_DAY.test(actlXpryDt)) return { ok: false, reason: `row ${i}: contract fields` };
    const option = instr === "STO" || instr === "IDO";
    const strike = num(strk);
    if (option && (strike == null || strike <= 0 || (optnTp !== "CE" && optnTp !== "PE"))) {
      return { ok: false, reason: `row ${i}: option without strike or side` };
    }
    const vol = num(c[24]);
    const lot = num(c[28]);
    rows.push({
      tradDt,
      tckrSymb: tckrSymb.trim().toUpperCase(),
      instr: instr as FoMarkInsert["instr"],
      xpryDt,
      actlXpryDt,
      strikePaise: option ? strikeToPaise(strike!) : null,
      optnTp: option ? (optnTp as "CE" | "PE") : null,
      opnPric: num(c[14]),
      clsPric: num(c[17]),
      prvsClsgPric: num(c[19]),
      sttlmPric: num(c[21]),
      ttlTradgVol: vol == null ? null : Math.trunc(vol),
      newBrdLotQty: lot == null ? null : Math.trunc(lot),
    });
  }
  if (rows.length < minRows) return { ok: false, reason: `${rows.length} rows (fewer than ${minRows})` };
  return { ok: true, rows };
}

export function foBhavcopyUrl(isoDate: string): string {
  return `${NSE_FO_ARCHIVE}/BhavCopy_NSE_FO_0_0_0_${isoDate.replace(/-/g, "")}_F_0000.csv.zip`;
}

export type FoFetch =
  | { status: "ok"; bytes: Buffer; url: string }
  | { status: "absent"; url: string } // 404: a holiday or not yet published
  | { status: "failed"; url: string; detail: string };

export interface FetchDeps {
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Web only: how long one downloaded NSE archive file serves every book, and how many are kept. */
export const NSE_ARCHIVE_TTL_MS = 900_000; // 15 minutes
export const NSE_ARCHIVE_KEEP = 4;

/**
 * GET one nsearchives file. 404 → absent (never retried); network error, 403,
 * 429 and 5xx → retried up to FO_MAX_ATTEMPTS, FO_REQUEST_GAP_MS apart; any
 * other status → failed. Shared by the ban job.
 *
 * v5.0 W2 (C-STATE, §4 row 7b — SHARED, not per book): an NSE archive file is public market data, the
 * same bytes for every book. On WEB the download happens ONCE per process — concurrent callers share the
 * request in flight, and an `ok` file is kept for NSE_ARCHIVE_TTL_MS (at most NSE_ARCHIVE_KEEP files; the
 * F&O zip is megabytes) so a server tick that runs the job book after book fetches it once. Every gate,
 * "already stored" check and WRITE stays per book in the caller. Desktop (one book): unchanged, no memo.
 */
export async function getNseArchive(url: string, deps: FetchDeps = {}): Promise<FoFetch> {
  if (edition() !== "web") return fetchNseArchive(url, deps);
  const shared = sharedState("nse-archive.files", () => ({
    inflight: new Map<string, Promise<FoFetch>>(),
    kept: new Map<string, { at: number; got: FoFetch }>(),
  }));
  const kept = shared.kept.get(url);
  if (kept && Date.now() - kept.at < NSE_ARCHIVE_TTL_MS) return kept.got;
  if (kept) shared.kept.delete(url);
  const running = shared.inflight.get(url);
  if (running) return running;
  const p = fetchNseArchive(url, deps)
    .then((got) => {
      if (got.status === "ok") {
        shared.kept.delete(url);
        shared.kept.set(url, { at: Date.now(), got });
        while (shared.kept.size > NSE_ARCHIVE_KEEP) shared.kept.delete(shared.kept.keys().next().value as string);
      }
      return got;
    })
    .finally(() => {
      if (shared.inflight.get(url) === p) shared.inflight.delete(url);
    });
  shared.inflight.set(url, p);
  return p;
}

/**
 * A caller whose validation REFUSED the body it got (an HTML throttle page, a truncated zip, too few
 * rows) calls this, so the shared copy is dropped and the next book downloads afresh instead of being
 * served the same bad body for NSE_ARCHIVE_TTL_MS. Web only; a no-op on desktop (nothing is kept).
 */
export function refuseNseArchive(url: string, got: FoFetch): void {
  if (edition() !== "web") return;
  const shared = sharedState("nse-archive.files", () => ({
    inflight: new Map<string, Promise<FoFetch>>(),
    kept: new Map<string, { at: number; got: FoFetch }>(),
  }));
  if (shared.kept.get(url)?.got === got) shared.kept.delete(url);
}

async function fetchNseArchive(url: string, deps: FetchDeps): Promise<FoFetch> {
  const sleep = deps.sleep ?? realSleep;
  let detail = "no attempt";
  for (let attempt = 1; attempt <= FO_MAX_ATTEMPTS; attempt++) {
    if (attempt > 1) await sleep(FO_REQUEST_GAP_MS);
    try {
      // SCA-C18: a redirect is NEVER followed — a 3xx to another host would make
      // a request the egress guard never saw. Any 3xx (or an opaque redirect) = failed, not retried.
      const res = await fetch(url, { headers: { ...NSE_HEADERS }, redirect: "manual", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
        return { status: "failed", url, detail: `HTTP ${res.status || "redirect"} — redirect not followed` };
      }
      if (res.status === 404) return { status: "absent", url };
      if (res.ok) return { status: "ok", bytes: Buffer.from(await res.arrayBuffer()), url };
      detail = `HTTP ${res.status}`;
      if (!(res.status === 403 || res.status === 429 || res.status >= 500)) return { status: "failed", url, detail };
    } catch (e) {
      detail = e instanceof Error ? e.message : String(e);
    }
  }
  return { status: "failed", url, detail };
}

export const sha256Hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** Upsert a validated file's rows in ONE transaction (the W2.0 conflict target). */
export function storeFoMarks(rows: readonly FoMarkInsert[], sourceSha256: string): number {
  const t = foContractMarks;
  db.transaction((tx) => {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, sourceSha256 }));
      tx.insert(t)
        .values(chunk)
        .onConflictDoUpdate({
          target: [t.tradDt, t.tckrSymb, t.instr, t.actlXpryDt, sql`coalesce(${t.strikePaise}, -1)`, sql`coalesce(${t.optnTp}, '')`] as never,
          set: {
            xpryDt: sql`excluded.xpry_dt`,
            clsPric: sql`excluded.cls_pric`,
            sttlmPric: sql`excluded.sttlm_pric`,
            opnPric: sql`excluded.opn_pric`,
            prvsClsgPric: sql`excluded.prvs_clsg_pric`,
            ttlTradgVol: sql`excluded.ttl_tradg_vol`,
            newBrdLotQty: sql`excluded.new_brd_lot_qty`,
            sourceSha256: sql`excluded.source_sha256`,
          },
        })
        .run();
    }
  });
  return rows.length;
}

export interface FoMarksOutcome {
  ran: boolean;
  reason: string;
  date: string | null;
  stored: number;
}

/** F&O bhavcopy is published about 19:25 IST (GAMMA measured); wait for 20:00. */
const FO_PUBLISH_HOUR_IST = 20;

/**
 * UB-F4 (fix lane FX-MKT): the LAST outcome of each NSE F&O job, whichever
 * trigger ran it (the app-open runner or the Settings enabling save), so the
 * Settings card can say what happened instead of a silent switch. Held in
 * PROCESS memory on `globalThis` (one desktop server process; a restart forgets
 * it and the card falls back to the newest stored session) — persisting it would
 * need a settings column, which this lane does not own.
 */
export interface NseDataRun {
  /** ISO timestamp the run finished. */
  at: string;
  ran: boolean;
  reason: string;
}
export interface NseDataRuns {
  marks: NseDataRun | null;
  ban: NseDataRun | null;
}
// v5.0 W2 (C-STATE, §4 row 7b): the remembered outcome is PER BOOK (each book's gate, its own write);
// only the NSE download itself is shared (`getNseArchive`, web).
export function lastNseDataRuns(): NseDataRuns {
  return tenantState("nse-data.last-runs", (): NseDataRuns => ({ marks: null, ban: null }));
}
export function rememberNseDataRun(kind: keyof NseDataRuns, outcome: { ran: boolean; reason: string }): void {
  lastNseDataRuns()[kind] = { at: new Date().toISOString(), ran: outcome.ran, reason: outcome.reason };
}

/**
 * Run once for the latest published session. Gated (switch + current ack),
 * at most once per session (`last_fo_marks_date`), never throws. The outcome
 * is remembered for the Settings card (UB-F4).
 */
export async function runFoMarks(deps: FetchDeps & { now?: Date } = {}): Promise<FoMarksOutcome> {
  try {
    const o = await runFoMarksOnce(deps);
    rememberNseDataRun("marks", o);
    return o;
  } catch (e) {
    rememberNseDataRun("marks", { ran: false, reason: `failed (${e instanceof Error ? e.message : String(e)})` });
    throw e;
  }
}

async function runFoMarksOnce(deps: FetchDeps & { now?: Date }): Promise<FoMarksOutcome> {
  const s = db
    .select({ id: settingsTable.id, enabled: settingsTable.foMarksEnabled, ack: settingsTable.nseDataAckVersion, last: settingsTable.lastFoMarksDate })
    .from(settingsTable)
    .get();
  if (!s || !nseDataGate({ enabled: s.enabled, ackVersion: s.ack })) {
    return { ran: false, reason: "F&O marks are switched off", date: null, stored: 0 };
  }
  const date = latestBhavcopyDate(deps.now ?? new Date(), FO_PUBLISH_HOUR_IST);
  if (s.last === date) return { ran: false, reason: `already stored for ${date}`, date, stored: 0 };
  // SESSION RULING (W2 box 2): store ONLY the underlyings the journal has ever
  // traded in F&O. No such underlying → no download at all, and the result says why.
  const underlyings = tradedFoUnderlyings();
  if (underlyings.size === 0) {
    return { ran: false, reason: "no F&O trade in the journal yet — nothing to store", date, stored: 0 };
  }
  const got = await getNseArchive(foBhavcopyUrl(date), deps);
  if (got.status === "absent") return { ran: false, reason: `NSE has no F&O file for ${date}`, date, stored: 0 };
  if (got.status === "failed") return { ran: false, reason: `download failed (${got.detail})`, date, stored: 0 };
  const csv = unzipSingleCsv(got.bytes);
  if (!csv) {
    refuseNseArchive(got.url, got);
    return { ran: false, reason: "the download is not NSE's zip", date, stored: 0 };
  }
  const parsed = parseFoBhavcopy(csv, date);
  if (!parsed.ok) {
    refuseNseArchive(got.url, got);
    return { ran: false, reason: `refused: ${parsed.reason}`, date, stored: 0 };
  }
  const mine = parsed.rows.filter((r) => underlyings.has(r.tckrSymb));
  const stored = storeFoMarks(mine, sha256Hex(got.bytes));
  const pruned = pruneFoMarks();
  db.update(settingsTable).set({ lastFoMarksDate: date }).where(eq(settingsTable.id, s.id)).run();
  return {
    ran: true,
    reason: `stored ${stored} of ${parsed.rows.length} contracts for ${date} (${underlyings.size} underlying${underlyings.size === 1 ? "" : "s"} you trade)${pruned ? `; pruned ${pruned} older rows` : ""}`,
    date,
    stored,
  };
}

/**
 * Every underlying the journal has EVER traded as an option or future, in ANY
 * account. A deliberate whole-database read: this is a download filter for
 * account-less market data (the job prices every account from one file, as the
 * auto-MTM job does), never a figure shown for one book.
 */
export function tradedFoUnderlyings(): Set<string> {
  const rows = db
    .selectDistinct({ symbol: sql<string>`upper(trim(${tradesTable.symbol}))` })
    .from(tradesTable)
    .where(inArray(tradesTable.instrumentType, ["option", "future"]))
    .all();
  return new Set(rows.map((r) => r.symbol).filter(Boolean));
}

/** Sessions of contract marks kept (session ruling): heat's gaps need ≥ 20. */
export const FO_KEEP_SESSIONS = 60;

/** Drop every stored session older than the newest FO_KEEP_SESSIONS trad_dt. Returns rows deleted. */
export function pruneFoMarks(keep = FO_KEEP_SESSIONS): number {
  const cutoff = db
    .selectDistinct({ d: foContractMarks.tradDt })
    .from(foContractMarks)
    .orderBy(desc(foContractMarks.tradDt))
    .limit(1)
    .offset(keep - 1)
    .get()?.d;
  if (!cutoff) return 0;
  return db.delete(foContractMarks).where(lt(foContractMarks.tradDt, cutoff)).run().changes;
}
