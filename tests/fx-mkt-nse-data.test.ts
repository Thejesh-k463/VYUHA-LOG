import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";
import { foBanRunLine, foMarksStatusLines } from "@/components/settings/nse-data-card";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

/**
 * v4.9.0 release-audit fix lane FX-MKT, item 3 (ui-B UB-F4 + design review D6's
 * card note). Switching F&O marks / the ban list ON in Settings runs the job once
 * right after the enabling save — fired in the background, never holding the
 * save — and the card reads the newest STORED trad_dt plus each job's last
 * outcome (GET), never the job's stamp. `fetch` is STUBBED (no network); one
 * temp DB per file.
 */

let t: TempDb;
let route: typeof import("@/app/api/settings/nse-data/route");
let ban: typeof import("@/lib/jobs/fo-ban");

beforeAll(async () => {
  t = await openTempDb("fx-mkt-nse-data", { seed: true });
  route = await import("@/app/api/settings/nse-data/route");
  ban = await import("@/lib/jobs/fo-ban");
  // An F&O underlying, so the marks job reaches its download.
  t.db.insert(t.schema.trades).values(tradeRow({ symbol: "NIFTY", tradingsymbol: "NIFTY26DEC26000CE", accountId: 1, bucket: "active", segment: "index_option", instrumentType: "option", isOpen: true }) as never).run();
});
afterAll(() => t.cleanup());
afterEach(() => vi.unstubAllGlobals());

const post = async (body: unknown) => {
  const res = await route.POST(new Request("http://x/api/settings/nse-data", { method: "POST", body: JSON.stringify(body) }));
  return (await res.json()) as { ok: boolean; message: string; started?: string[] };
};
const get = async () => (await (await route.GET()).json()) as { ok: boolean; newestFoMarksDate: string | null; runs: { marks: { reason: string } | null; ban: { reason: string } | null } };

describe("UB-F4 — an enabling save runs the job once, in the background", () => {
  it("the save answers while NSE is still pending; the run then records its outcome for the card", async () => {
    t.sqlite.prepare("UPDATE settings SET fo_marks_enabled = 0, fo_ban_enabled = 0, nse_data_ack_version = NULL, last_fo_marks_date = NULL").run();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const urls: string[] = [];
    vi.stubGlobal("fetch", (async (url: string) => {
      urls.push(String(url));
      await gate; // NSE hangs until the test lets it answer
      return new Response("", { status: 404 });
    }) as typeof fetch);

    const saved = await post({ foMarksEnabled: true, foBanEnabled: true, acknowledge: true });
    expect(saved.ok).toBe(true);
    expect(saved.started).toEqual(["marks", "ban"]);
    // The save came back with the download still in flight — it never waited on NSE.
    await Promise.resolve();
    expect(urls.length).toBeGreaterThanOrEqual(1);
    expect(urls[0]).toContain("nsearchives.nseindia.com");

    release();
    await ban.pendingNseDataRun();
    const s = await get();
    expect(s.runs.marks?.reason).toMatch(/NSE has no F&O file for/);
    expect(s.runs.ban).not.toBeNull();
  });

  it("a save that turns nothing NEW on starts nothing", async () => {
    vi.stubGlobal("fetch", (async () => {
      throw new Error("no request expected");
    }) as typeof fetch);
    const before = ban.pendingNseDataRun();
    const saved = await post({ foMarksEnabled: true, foBanEnabled: true });
    expect(saved.started).toEqual([]);
    expect(ban.pendingNseDataRun()).toBe(before);
  });
});

describe("D6 — the card shows the newest STORED session, not the stamp", () => {
  it("GET newestFoMarksDate = max(trad_dt), even when last_fo_marks_date says a later day", async () => {
    t.sqlite
      .prepare(
        "INSERT INTO fo_contract_marks (trad_dt, tckr_symb, instr, xpry_dt, actl_xpry_dt, source_sha256) VALUES ('2026-12-05','NIFTY','IDF','2026-12-29','2026-12-29','x'), ('2026-12-04','NIFTY','IDF','2026-12-29','2026-12-29','x')",
      )
      .run();
    t.sqlite.prepare("UPDATE settings SET last_fo_marks_date = '2026-12-09'").run();
    expect((await get()).newestFoMarksDate).toBe("2026-12-05");
  });

  it("the card's lines: stored session first, then the last run; nothing before the status loads", () => {
    expect(foMarksStatusLines(null)).toEqual([]);
    const runs = { marks: { at: "x", ran: false, reason: "NSE has no F&O file for 2026-12-09" }, ban: null };
    expect(foMarksStatusLines({ newestFoMarksDate: "2026-12-05", runs })).toEqual([
      "Newest stored session: 2026-12-05",
      "Last run: NSE has no F&O file for 2026-12-09",
    ]);
    expect(foMarksStatusLines({ newestFoMarksDate: null, runs: { marks: null, ban: null } })).toEqual(["No F&O marks stored yet."]);
    expect(foBanRunLine({ newestFoMarksDate: null, runs: { marks: null, ban: { at: "x", ran: true, reason: "stored 2026-12-10" } } })).toBe(
      "Last run: stored 2026-12-10",
    );
  });
});
