import "server-only";
import { fetchBhavcopyForDate, runAutoMtm, unzipSingleCsv } from "@/lib/jobs/auto-mtm";
import { isAutoMtmEnabled, runBhavcopyCatchup } from "@/lib/jobs/bhavcopy-catchup";
import { foBhavcopyUrl, getNseArchive, parseFoBhavcopy, refuseNseArchive, runFoMarks, type FetchDeps, type FoFetch } from "@/lib/jobs/fo-bhavcopy";
import { foBanUrl, readBanFile, runFoBan } from "@/lib/jobs/fo-ban";
import { runSnapshotJob } from "@/lib/jobs/snapshots";
import { runTelegramAlerts } from "@/lib/jobs/telegram-alerts";
import { runTelegramDigest } from "@/lib/jobs/telegram-digest";
import { sendTelegram } from "@/lib/telegram/send";
import { istClock, isTradingDay, latestBhavcopyDate, minutesOf } from "@/lib/domain/market-calendar";
import { toDdmmyyyy } from "@/lib/domain/trading-day";
import { sharedState } from "@/lib/platform/storage/tenant-memo";
import type { TenantId } from "@/lib/platform/storage/port";
import type { JobName } from "./port";

/**
 * v5.0 W3a (D-SCHED, R2 §4.1 steps 2-3) — what the web server tick runs: ONE shared NSE prefetch per tick, then the
 * per-book jobs of one tenant (called inside `runWithTenant` by server-tick.ts).
 *
 * The prefetch is an OPTIMISATION (R2-REVIEW "Verified by the reviewer"): every job already validates its own copy and
 * drops a refused body (`refuseNseArchive`). What it adds: the public file is downloaded once per process BEFORE any
 * book runs, and the tick carries the verdict into the fan-out — a file the prefetch could not validate this tick is
 * not requested again by every book in turn (one bad body would otherwise cost N downloads).
 */

/**
 * The F&O publication hour and the ban file's posting time. MIRRORS of `FO_PUBLISH_HOUR_IST` (lib/jobs/fo-bhavcopy.ts)
 * and `BAN_PUBLISH_IST` (lib/jobs/fo-ban.ts), which those files do not export; the drift pin is tests/server-tick.test.ts
 * (it reads both constants from the job sources). A drift would make the prefetch warm a URL the jobs never ask for.
 */
export const FO_PUBLISH_HOUR_IST = 20;
export const BAN_PUBLISH_IST = "19:30";

export type PrefetchStatus = "ok" | "refused" | "absent" | "failed";

/** url → this tick's verdict on the shared copy. A url absent from the map was not prefetched (the job runs as usual). */
export interface PrefetchVerdict {
  foMarksUrl: string;
  banUrls: string[];
  byUrl: Map<string, PrefetchStatus>;
  /** Network requests this prefetch caused (0 when every file was already validated earlier today). */
  requested: number;
}

/** The NSE functions the prefetch calls — injectable so a test can count or refuse without the network. */
export interface PrefetchDeps {
  getNseArchive: (url: string, deps?: FetchDeps) => Promise<FoFetch>;
  refuseNseArchive: (url: string, got: FoFetch) => void;
  fetchBhavcopyForDate: typeof fetchBhavcopyForDate;
  parseFoBhavcopy: typeof parseFoBhavcopy;
  readBanFile: typeof readBanFile;
  unzipSingleCsv: typeof unzipSingleCsv;
  fetchDeps?: FetchDeps;
}

export const realPrefetchDeps: PrefetchDeps = { getNseArchive, refuseNseArchive, fetchBhavcopyForDate, parseFoBhavcopy, readBanFile, unzipSingleCsv };

/** The next NSE session strictly after `isoDate` — the same bounded walk as fo-ban.ts's private `nextSession`. */
function nextSession(isoDate: string): string | null {
  const d = new Date(isoDate + "T00:00:00Z");
  for (let i = 0; i < 14; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    const iso = d.toISOString().slice(0, 10);
    if (isTradingDay(iso)) return iso;
  }
  return null;
}

/** The ban days runFoBan would ask for at `now` (today when a session; the next session after the evening posting). */
export function banTargets(now: Date): string[] {
  const { date: today, minutes } = istClock(now);
  const out: string[] = [];
  if (isTradingDay(today)) out.push(today);
  const next = minutes >= (minutesOf(BAN_PUBLISH_IST) ?? Infinity) ? nextSession(today) : null;
  if (next) out.push(next);
  return out;
}

const KEEP_DONE = 16;
/** Process-wide, public data only: the urls / dates already validated, so a later tick does not download them again. */
const prefetched = () => sharedState("scheduler.prefetched", () => ({ urls: new Set<string>(), equityDates: new Set<string>() }));
const remember = (set: Set<string>, key: string) => {
  set.add(key);
  while (set.size > KEEP_DONE) set.delete(set.values().next().value as string);
};

/**
 * Step 2: download each public NSE file of the session ONCE for the whole process and VALIDATE it with the jobs' own
 * parsers before any tenant runs; a refused body is dropped from the shared copy (`refuseNseArchive`). The equity
 * bhavcopy goes through `fetchBhavcopyForDate` (validated before it is kept, through the 1.5 s process pacer).
 */
export async function prefetchNseFiles(now: Date, deps: PrefetchDeps = realPrefetchDeps): Promise<PrefetchVerdict> {
  const done = prefetched();
  const byUrl = new Map<string, PrefetchStatus>();
  let requested = 0;
  const archive = async (url: string, validate: (got: Extract<FoFetch, { status: "ok" }>) => boolean) => {
    if (done.urls.has(url)) return void byUrl.set(url, "ok");
    requested++;
    const got = await deps.getNseArchive(url, deps.fetchDeps);
    if (got.status !== "ok") return void byUrl.set(url, got.status);
    if (!validate(got)) {
      deps.refuseNseArchive(got.url, got);
      return void byUrl.set(url, "refused");
    }
    remember(done.urls, url);
    byUrl.set(url, "ok");
  };

  const foDate = latestBhavcopyDate(now, FO_PUBLISH_HOUR_IST);
  const foMarksUrl = foBhavcopyUrl(foDate);
  await archive(foMarksUrl, (got) => {
    const csv = deps.unzipSingleCsv(got.bytes);
    return !!csv && deps.parseFoBhavcopy(csv, foDate).ok;
  });

  const days = banTargets(now);
  const banUrls = days.map(foBanUrl);
  for (const day of days) {
    await archive(foBanUrl(day), (got) => {
      const file = deps.readBanFile(got.bytes.toString("utf8"), `fo_secban_${toDdmmyyyy(day)}.csv`);
      return file.ok && file.tradeDate === day;
    });
  }

  const equityDate = latestBhavcopyDate(now);
  if (!done.equityDates.has(equityDate)) {
    requested++;
    // Kept by fetchBhavcopyForDate only when it validated; null = absent / unreachable — auto-MTM walks back itself.
    if (await deps.fetchBhavcopyForDate(equityDate)) remember(done.equityDates, equityDate);
  }
  return { foMarksUrl, banUrls, byUrl, requested };
}

/** The day-30 line (R2-REVIEW open point 4): the digest says the alerts pause — never a silent stop. */
export const ALERTS_PAUSED_NOTE =
  "Alerts paused after today: you have not signed in to Vyuha for 30 days. Sign in to resume alerts and this digest.";

/** The digest's sender on a tenant's last active day: the same send, with ALERTS_PAUSED_NOTE appended. */
export function withPauseNote(send: typeof sendTelegram): typeof sendTelegram {
  return (token, chatId, html) => send(token, chatId, `${html}\n\n<i>${ALERTS_PAUSED_NOTE}</i>`);
}

export interface DueJobContext {
  now: Date;
  /** This tick's prefetch verdict; undefined = no prefetch ran (every job fetches for itself). */
  verdict?: PrefetchVerdict;
  /** The tenant's last active day (it drops out of listActiveTenants tomorrow) → the digest carries ALERTS_PAUSED_NOTE. */
  lastActiveDay?: boolean;
  /** Tests only: run a subset (default: every per-book job). */
  only?: readonly JobName[];
  fetchDeps?: FetchDeps;
}

export type DueJobResults = Partial<Record<JobName | "bhavcopy-catchup" | "fo-marks" | "fo-ban", unknown>>;

const usable = (v: PrefetchVerdict | undefined, url: string) => !v || !v.byUrl.has(url) || v.byUrl.get(url) === "ok";

/**
 * Step 3, per tenant (the caller holds the tenant scope): each job keeps its own per-book gate (toggle on? already
 * stamped today?). `runAutoPull` is NEVER here — broker pulls are desktop-only (PLATFORM D48). One job throwing is
 * recorded and the next job still runs.
 */
export async function runDueJobs(_tenant: TenantId, ctx: DueJobContext): Promise<{ results: DueJobResults; errors: string[] }> {
  const results: DueJobResults = {};
  const errors: string[] = [];
  const want = (j: JobName) => !ctx.only || ctx.only.includes(j);
  const step = async (name: keyof DueJobResults, fn: () => Promise<unknown>) => {
    try {
      results[name] = await fn();
    } catch (e) {
      errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const fd = { ...ctx.fetchDeps, now: ctx.now };
  if (want("nse-data")) {
    const v = ctx.verdict;
    // A file the prefetch refused / could not get THIS tick is not re-requested book after book; the next tick retries.
    if (!v || usable(v, v.foMarksUrl)) await step("fo-marks", () => runFoMarks(fd));
    // Ban: an ABSENT target (tomorrow's file not posted yet) does not stop the job storing the other day; a refused or
    // failed one does (the job would re-request it book after book).
    const banBlocked = !!v && v.banUrls.some((u) => v.byUrl.get(u) === "refused" || v.byUrl.get(u) === "failed");
    if (!banBlocked) await step("fo-ban", () => runFoBan(fd));
  }
  if (want("auto-mtm")) {
    await step("auto-mtm", () => runAutoMtm(ctx.now));
    if (isAutoMtmEnabled()) await step("bhavcopy-catchup", () => runBhavcopyCatchup());
  }
  if (want("telegram-alerts")) await step("telegram-alerts", () => runTelegramAlerts(ctx.now));
  if (want("telegram-digest")) {
    await step("telegram-digest", () => runTelegramDigest(ctx.now, ctx.lastActiveDay ? withPauseNote(sendTelegram) : sendTelegram));
  }
  if (want("snapshot")) await step("snapshot", () => runSnapshotJob());
  return { results, errors };
}
