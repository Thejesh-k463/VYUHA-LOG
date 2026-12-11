import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK, openTwoTenants, seedDistinctBooks, type SeededIds, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W1 (lane B-LEAK) — process-wide state that carries one tenant's data into another's
 * request (R1 §4 rows 1, 2, 6, 7a-7d; §5.2 "search / clinic / quotes cache / jobs").
 *
 * Two web-edition tenants, BOTH with account id 1, in one process. Each breaker is
 * first-writer-wins, so every case PRIMES one tenant first and observes from the other,
 * once per direction (one `it` per direction: a throw in the first must not hide the second).
 *
 * LIFECYCLE (R1 §5.3): W1 wrote each leak as `it.fails`; v5.0 W2 (lane C-STATE) fixed them
 * (tenant-keyed state in lib/platform/storage/tenant-memo.ts) and flipped all 18 to `it`, titled
 * `[FIXED-W2 C-STATE]`, adding the §5.2 "NSE fetch counted once" cases and the review-R1-revision-7
 * timer case. Setup and positive controls are plain `it` / hooks, so a broken fixture is loud.
 */

let t: TwoTenants;
let ids: SeededIds;

beforeAll(async () => {
  t = await openTwoTenants("state");
  ids = await seedDistinctBooks(t);
  const { sqlite } = await import("@/lib/db");
  const rows = (tag: string) => () => {
    sqlite.prepare("INSERT INTO ledger_entries (account_id, date, type, amount_paise, note) VALUES (1, '2026-11-03', 'deposit', 100, ?)").run(`${tag}-LEDGER`);
    sqlite.prepare("INSERT INTO audit_log (entity, action, summary) VALUES ('settings', 'update', ?)").run(`${tag}-AUDIT`);
  };
  await t.a.run(rows("ALPHA"));
  await t.b.run(rows("BRAVO"));
  // Pay the module-load cost here, not inside a case (AGENTS "Testing": ≤ 300 ms per it).
  await Promise.all([
    import("@/lib/queries/search"),
    import("@/lib/queries/edge-clinic"),
    import("@/lib/quotes/registry"),
    import("@/lib/jobs/telegram-alerts"),
    import("@/lib/jobs/fo-ban"),
    import("@/lib/jobs/bhavcopy-backfill"),
    import("@/lib/quotes/openalgo-stream"),
  ]);
});

afterAll(() => t?.cleanup());

// ── §2 row 1 — lib/queries/search.ts: statements prepared once against the FIRST connection ──

// ORDER-DEPENDENT on purpose (rows 1 and 7b): the breakers are first-writer-wins and expose no reset
// seam, so each control case primes the statement / slot for the tenant the next case observes from.
describe("§2 row 1 — search statements (registry: search.ts let tradeStmt / ledgerStmt / auditStmt → C-STATE)", () => {
  const search = () => import("@/lib/queries/search");

  it("control: A searching ALPHA finds A's trade (primes tradeStmt on A's connection)", async () => {
    const { searchTradeIds } = await search();
    expect(await t.a.run(() => searchTradeIds("ALPHA", 1))).toEqual([ids.a.tradeId]);
  });

  it("§2 row 1 A→B — search.ts tradeStmt: B searching BRAVO finds B's own trade, not A's FTS [FIXED-W2 C-STATE]", async () => {
    const { searchTradeIds } = await search();
    expect(await t.b.run(() => searchTradeIds("BRAVO", 1))).toEqual([ids.b.tradeId]);
  });

  it("§2 row 1 A→B — search.ts tradeStmt: B searching ALPHA gets 0 hits, never A's trade [FIXED-W2 C-STATE]", async () => {
    const { searchTradeIds } = await search();
    expect(await t.b.run(() => searchTradeIds("ALPHA", 1))).toEqual([]);
  });

  it("control: B searching its ledger finds BRAVO-LEDGER (primes ledgerStmt on B's connection)", async () => {
    const { SOURCE_READERS } = await search();
    const notes = await t.b.run(() => SOURCE_READERS.ledger("BRAVO", 1).map((r) => r.subtitle ?? ""));
    expect(notes.join()).toContain("BRAVO-LEDGER");
  });

  it("§2 row 1 B→A — search.ts ledgerStmt: A's ledger search finds ALPHA-LEDGER and never BRAVO-LEDGER [FIXED-W2 C-STATE]", async () => {
    const { SOURCE_READERS } = await search();
    const alpha = await t.a.run(() => SOURCE_READERS.ledger("ALPHA", 1).map((r) => r.subtitle ?? ""));
    const bravo = await t.a.run(() => SOURCE_READERS.ledger("BRAVO", 1));
    expect({ alpha: alpha.join().includes("ALPHA-LEDGER"), bravo: bravo.length }).toEqual({ alpha: true, bravo: 0 });
  });

  it("control: A searching its audit log finds ALPHA-AUDIT (primes auditStmt on A's connection)", async () => {
    const { SOURCE_READERS } = await search();
    const s = await t.a.run(() => SOURCE_READERS.audit("ALPHA", 1).map((r) => r.subtitle ?? ""));
    expect(s.join()).toContain("ALPHA-AUDIT");
  });

  it("§2 row 1 A→B — search.ts auditStmt: B's audit search finds BRAVO-AUDIT and never ALPHA-AUDIT [FIXED-W2 C-STATE]", async () => {
    const { SOURCE_READERS } = await search();
    const bravo = await t.b.run(() => SOURCE_READERS.audit("BRAVO", 1).map((r) => r.subtitle ?? ""));
    const alpha = await t.b.run(() => SOURCE_READERS.audit("ALPHA", 1));
    expect({ bravo: bravo.join().includes("BRAVO-AUDIT"), alpha: alpha.length }).toEqual({ bravo: true, alpha: 0 });
  });
});

// ── §2 row 2 — lib/queries/edge-clinic.ts: the in-flight map is keyed `acct:<id>` only ──

describe("§2 row 2 — clinic in-flight map (registry: edge-clinic.ts globalThis g@inflight → C-STATE)", () => {
  const clinicRows = async () => {
    const { sqlite } = await import("@/lib/db");
    return () => (sqlite.prepare("SELECT count(*) AS n FROM clinic_cache").get() as { n: number }).n;
  };
  const clearCache = async () => {
    const { sqlite } = await import("@/lib/db");
    const del = () => void sqlite.prepare("DELETE FROM clinic_cache").run();
    await t.a.run(del);
    await t.b.run(del);
  };

  /** Start `first` then `second` in the same tick (both scopes entered before either awaits). */
  const concurrent = async (first: TwoTenants["a"], second: TwoTenants["a"]) => {
    const { computeClinic } = await import("@/lib/queries/edge-clinic");
    const p: Promise<unknown>[] = [];
    const r1 = first.run(() => {
      p[0] = computeClinic();
      return p[0];
    });
    const r2 = second.run(() => {
      p[1] = computeClinic();
      return p[1];
    });
    await Promise.all([r1, r2]);
    return p;
  };

  it("control: A alone computes and stores A's clinic report in A's file", async () => {
    await clearCache();
    const { computeClinic } = await import("@/lib/queries/edge-clinic");
    await t.a.run(() => computeClinic());
    const n = await clinicRows();
    expect(await t.a.run(n)).toBe(1);
    expect(await t.b.run(n)).toBe(0);
  });

  it("§2 row 2 A→B — edge-clinic.ts g@inflight: B computing while A's compute is in flight stores B's OWN report [FIXED-W2 C-STATE]", async () => {
    await clearCache();
    const p = await concurrent(t.a, t.b);
    const n = await clinicRows();
    expect({ sameRun: p[0] === p[1], bRows: await t.b.run(n) }).toEqual({ sameRun: false, bRows: 1 });
  });

  it("§2 row 2 B→A — edge-clinic.ts g@inflight: A computing while B's compute is in flight stores A's OWN report [FIXED-W2 C-STATE]", async () => {
    await clearCache();
    const p = await concurrent(t.b, t.a);
    const n = await clinicRows();
    expect({ sameRun: p[0] === p[1], aRows: await t.a.run(n) }).toEqual({ sameRun: false, aRows: 1 });
  });
});

// ── §2 row 6 — lib/quotes/registry.ts: the cached live-feed provider ──

describe("§2 row 6 — cached live-feed provider (registry: quotes/registry.ts let cachedLiveFeedProvider → C-STATE)", () => {
  const prevEnv = process.env.VYUHA_QUOTE_PROVIDER;
  // The web edition refuses credentialed feeds (PLATFORM D48 — the gate cases below); these cases
  // exercise the per-tenant cache that would hold one, so they lift the gate for their own duration.
  beforeEach(async () => (await import("@/lib/quotes/registry")).__allowWebLiveFeedsForTests(true));
  afterEach(async () => {
    const { resetLiveFeedProviderCache, __allowWebLiveFeedsForTests } = await import("@/lib/quotes/registry");
    resetLiveFeedProviderCache();
    __allowWebLiveFeedsForTests(false);
    if (prevEnv === undefined) delete process.env.VYUHA_QUOTE_PROVIDER;
    else process.env.VYUHA_QUOTE_PROVIDER = prevEnv;
  });

  it("control: within one tenant, a peek returns the instance that tenant's desk built", async () => {
    process.env.VYUHA_QUOTE_PROVIDER = "openalgo";
    const { getLiveFeedProvider, peekLiveFeedProvider } = await import("@/lib/quotes/registry");
    const built = await t.a.run(() => getLiveFeedProvider());
    expect(await t.a.run(() => peekLiveFeedProvider())).toBe(built);
  });

  it("§2 row 6 A→B — registry.ts cachedLiveFeedProvider: B's alert-job peek never returns the instance A's desk built (A's key-A session) [FIXED-W2 C-STATE]", async () => {
    process.env.VYUHA_QUOTE_PROVIDER = "openalgo";
    const { getLiveFeedProvider, peekLiveFeedProvider } = await import("@/lib/quotes/registry");
    const builtForA = await t.a.run(() => getLiveFeedProvider());
    const peekedByB = await t.b.run(() => peekLiveFeedProvider());
    expect(peekedByB).not.toBe(builtForA);
  });

  it("§2 row 6 B→A — registry.ts cachedLiveFeedProvider: A's alert-job peek never returns the instance B's desk built (B's key-B session) [FIXED-W2 C-STATE]", async () => {
    process.env.VYUHA_QUOTE_PROVIDER = "openalgo";
    const { getLiveFeedProvider, peekLiveFeedProvider } = await import("@/lib/quotes/registry");
    const builtForB = await t.b.run(() => getLiveFeedProvider());
    const peekedByA = await t.a.run(() => peekLiveFeedProvider());
    expect(peekedByA).not.toBe(builtForB);
  });

  it("§2 row 6 A→B→A — registry.ts: B building its own instance never replaces (disposes) A's — A's next peek is still A's instance [FIXED-W2 C-STATE]", async () => {
    process.env.VYUHA_QUOTE_PROVIDER = "openalgo";
    const { getLiveFeedProvider, peekLiveFeedProvider } = await import("@/lib/quotes/registry");
    const builtForA = await t.a.run(() => getLiveFeedProvider());
    const builtForB = await t.b.run(() => getLiveFeedProvider());
    expect(builtForB).not.toBe(builtForA);
    expect(await t.a.run(() => peekLiveFeedProvider())).toBe(builtForA);
    expect(await t.b.run(() => peekLiveFeedProvider())).toBe(builtForB);
  });
});

// ── §2 row 7a — lib/jobs/telegram-alerts.ts: one in-flight run per process ──

describe("§2 row 7a — telegram alert run (registry: telegram-alerts.ts let inFlight → C-STATE)", () => {
  const feed = { stored: "eod", effective: "eod" };
  /** `first` is held open inside its feed read; `second` starts meanwhile. Did `second` run at all? */
  const overlap = async (first: TwoTenants["a"], second: TwoTenants["a"]) => {
    const { runTelegramAlerts } = await import("@/lib/jobs/telegram-alerts");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let secondRan = 0;
    const r1 = first.run(() =>
      runTelegramAlerts(new Date(), { isPro: () => false, envOverride: null, resolveFeed: async () => (await held, feed) }),
    );
    try {
      const r2 = second.run(() =>
        runTelegramAlerts(new Date(), { isPro: () => false, envOverride: null, resolveFeed: async () => ((secondRan += 1), feed) }),
      );
      // Give the second run every chance to reach its own feed read before the first finishes.
      for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r));
      const ranWhileFirstHeld = secondRan;
      release();
      await Promise.all([r1, r2]);
      return ranWhileFirstHeld;
    } finally {
      release();
      await r1.catch(() => undefined);
    }
  };

  it("control: one tenant's run reads its own feed (the seam the leak cases observe)", async () => {
    const { runTelegramAlerts } = await import("@/lib/jobs/telegram-alerts");
    let reads = 0;
    await t.a.run(() => runTelegramAlerts(new Date(), { isPro: () => false, envOverride: null, resolveFeed: async () => ((reads += 1), feed) }));
    expect(reads).toBe(1);
  });

  it("§2 row 7a A→B — telegram-alerts.ts inFlight: B's alert run is not deduped into A's in-flight run [FIXED-W2 C-STATE]", async () => {
    expect(await overlap(t.a, t.b)).toBe(1);
  });

  it("§2 row 7a B→A — telegram-alerts.ts inFlight: A's alert run is not deduped into B's in-flight run [FIXED-W2 C-STATE]", async () => {
    expect(await overlap(t.b, t.a)).toBe(1);
  });
});

// ── §2 row 7b — lib/jobs/fo-ban.ts pendingRun + lib/jobs/fo-bhavcopy.ts lastNseDataRuns ──

describe("§2 row 7b — NSE data run status (registry: fo-ban.ts let pendingRun, fo-bhavcopy.ts g@lastNseDataRuns → C-STATE)", () => {
  it("§2 row 7b A→B — fo-ban.ts pendingRun: B sees no after-enable run when only A started one [FIXED-W2 C-STATE]", async () => {
    const { runNseDataAfterEnable, pendingNseDataRun } = await import("@/lib/jobs/fo-ban");
    await t.a.run(() => runNseDataAfterEnable({ marks: false, ban: false }));
    // Captured by closure: returning the promise through run() would await it and lose its identity.
    let seen: Promise<void> | null | "unset" = "unset";
    await t.b.run(() => {
      seen = pendingNseDataRun();
    });
    expect(seen).toBeNull();
  });

  it("§2 row 7b B→A — fo-ban.ts pendingRun: after B starts a run, A's pending run is still A's own [FIXED-W2 C-STATE]", async () => {
    const { runNseDataAfterEnable, pendingNseDataRun } = await import("@/lib/jobs/fo-ban");
    let mine: Promise<void> | null = null;
    let theirs: Promise<void> | null = null;
    let seen: Promise<void> | null = null;
    await t.a.run(() => {
      mine = runNseDataAfterEnable({ marks: false, ban: false });
    });
    await t.b.run(() => {
      theirs = runNseDataAfterEnable({ marks: false, ban: false });
    });
    await t.a.run(() => {
      seen = pendingNseDataRun();
    });
    await Promise.all([mine, theirs]);
    expect(mine).not.toBeNull();
    expect(seen).toBe(mine);
  });

  it("§2 row 7b A→B — fo-bhavcopy.ts g@lastNseDataRuns: A's remembered marks run never shows on B's Settings card [FIXED-W2 C-STATE]", async () => {
    const { rememberNseDataRun, lastNseDataRuns } = await import("@/lib/jobs/fo-bhavcopy");
    await t.a.run(() => rememberNseDataRun("marks", { ran: true, reason: "ALPHA-A marks" }));
    expect((await t.b.run(() => lastNseDataRuns())).marks).toBeNull();
  });

  it("§2 row 7b B→A — fo-bhavcopy.ts g@lastNseDataRuns: B's remembered ban run never shows on A's Settings card [FIXED-W2 C-STATE]", async () => {
    const { rememberNseDataRun, lastNseDataRuns } = await import("@/lib/jobs/fo-bhavcopy");
    await t.b.run(() => rememberNseDataRun("ban", { ran: true, reason: "BRAVO-B ban" }));
    expect((await t.a.run(() => lastNseDataRuns())).ban).toBeNull();
  });
});

// ── §2 row 7b (W2, R1 §2.4 / §5.2 "NSE fetch counted once") — the download is SHARED, the write per book ──

describe("§2 row 7b — NSE ban file fetched ONCE per process, written into each book (fo-bhavcopy.ts getNseArchive, web)", () => {
  const BAN = readFileSync("tests/fixtures/fo/fo_secban_08122026.csv", "utf8").replace(/\r\n/g, "\n");
  const URL_0812 = "https://nsearchives.nseindia.com/archives/fo/sec_ban/fo_secban_08122026.csv";
  // Tue 2026-12-08 10:00 IST: one target day, before the evening post (tests/fo-ban-job.test.ts).
  const NOW = new Date("2026-12-08T04:30:00Z");
  const noSleep = async () => {};
  let calls: string[] = [];

  beforeEach(async () => {
    const { sqlite } = await import("@/lib/db");
    const { __forgetSharedStateForTests } = await import("@/lib/platform/storage/tenant-memo");
    __forgetSharedStateForTests("nse-archive.files");
    const reset = () => {
      sqlite.prepare("UPDATE settings SET fo_ban_enabled = 1, nse_data_ack_version = 1").run();
      sqlite.prepare("DELETE FROM fo_ban_history").run();
      sqlite.prepare("DELETE FROM fo_ban_days").run();
    };
    await t.a.run(reset);
    await t.b.run(reset);
    calls = [];
    vi.stubGlobal("fetch", (async (url: string) => {
      calls.push(String(url));
      await new Promise<void>((r) => setImmediate(r));
      return new Response(BAN);
    }) as typeof fetch);
  });
  afterEach(() => vi.unstubAllGlobals());

  const storedDays = async () => {
    const { sqlite } = await import("@/lib/db");
    return () => sqlite.prepare("SELECT trade_date AS d, status FROM fo_ban_days").all();
  };

  it("§2 row 7b A→B — fo-ban.ts: A's run then B's run make ONE NSE request, and EACH book stores the day [FIXED-W2 C-STATE]", async () => {
    const { runFoBan } = await import("@/lib/jobs/fo-ban");
    const a = await t.a.run(() => runFoBan({ sleep: noSleep, now: NOW }));
    const b = await t.b.run(() => runFoBan({ sleep: noSleep, now: NOW }));
    const days = await storedDays();
    expect({ calls, a: a.stored, b: b.stored }).toEqual({ calls: [URL_0812], a: ["2026-12-08"], b: ["2026-12-08"] });
    expect(await t.a.run(days)).toEqual([{ d: "2026-12-08", status: "listed" }]);
    expect(await t.b.run(days)).toEqual([{ d: "2026-12-08", status: "listed" }]);
  });

  it("§2 row 7b B→A — fo-ban.ts: B's and A's runs IN FLIGHT TOGETHER share one request, and each book stores the day [FIXED-W2 C-STATE]", async () => {
    const { runFoBan } = await import("@/lib/jobs/fo-ban");
    const [b, a] = await Promise.all([
      t.b.run(() => runFoBan({ sleep: noSleep, now: NOW })),
      t.a.run(() => runFoBan({ sleep: noSleep, now: NOW })),
    ]);
    const days = await storedDays();
    expect({ calls, a: a.stored, b: b.stored }).toEqual({ calls: [URL_0812], a: ["2026-12-08"], b: ["2026-12-08"] });
    expect(await t.b.run(days)).toEqual([{ d: "2026-12-08", status: "listed" }]);
    expect(await t.a.run(days)).toEqual([{ d: "2026-12-08", status: "listed" }]);
  });

  it("W2 fix — a body ONE book refuses (an HTML throttle page) is dropped from the shared copy: the next book downloads afresh and stores the day", async () => {
    const { runFoBan } = await import("@/lib/jobs/fo-ban");
    let n = 0;
    vi.stubGlobal("fetch", (async (url: string) => {
      calls.push(String(url));
      n += 1;
      return new Response(n === 1 ? "<html><body>Access throttled</body></html>" : BAN);
    }) as typeof fetch);
    const a = await t.a.run(() => runFoBan({ sleep: noSleep, now: NOW }));
    const b = await t.b.run(() => runFoBan({ sleep: noSleep, now: NOW }));
    expect({ calls: calls.length, a: a.stored, aUnknown: a.unknown, b: b.stored }).toEqual({
      calls: 2,
      a: [],
      aUnknown: ["2026-12-08"],
      b: ["2026-12-08"],
    });
  });

  it("control: a book whose ban job is OFF makes no request and stores nothing, beside one that is ON", async () => {
    const { sqlite } = await import("@/lib/db");
    const { runFoBan } = await import("@/lib/jobs/fo-ban");
    await t.b.run(() => void sqlite.prepare("UPDATE settings SET fo_ban_enabled = 0").run());
    const b = await t.b.run(() => runFoBan({ sleep: noSleep, now: NOW }));
    expect({ calls, ran: b.ran }).toEqual({ calls: [], ran: false });
    await t.a.run(() => runFoBan({ sleep: noSleep, now: NOW }));
    const days = await storedDays();
    expect({ calls: calls.length, a: (await t.a.run(days)).length, b: (await t.b.run(days)).length }).toEqual({ calls: 1, a: 1, b: 0 });
  });
});

// ── §2 row 7c — lib/jobs/bhavcopy-backfill.ts: one global job lock ──

describe("§2 row 7c — bhavcopy job lock (registry: bhavcopy-backfill.ts g@takeBhavcopyJobLock / <expr>@releaseBhavcopyJobLock → C-STATE)", () => {
  afterEach(async () => {
    const { releaseBhavcopyJobLock } = await import("@/lib/jobs/bhavcopy-backfill");
    await t.a.run(() => releaseBhavcopyJobLock());
    await t.b.run(() => releaseBhavcopyJobLock());
  });

  it("control: within one tenant the lock still excludes a second taker", async () => {
    const { takeBhavcopyJobLock } = await import("@/lib/jobs/bhavcopy-backfill");
    expect(await t.a.run(() => takeBhavcopyJobLock())).toBe(true);
    expect(await t.a.run(() => takeBhavcopyJobLock())).toBe(false);
  });

  it("§2 row 7c A→B — bhavcopy-backfill.ts g@takeBhavcopyJobLock: A's running backfill does not block B's [FIXED-W2 C-STATE]", async () => {
    const { takeBhavcopyJobLock } = await import("@/lib/jobs/bhavcopy-backfill");
    expect(await t.a.run(() => takeBhavcopyJobLock())).toBe(true);
    expect(await t.b.run(() => takeBhavcopyJobLock())).toBe(true);
  });

  it("§2 row 7c B→A — bhavcopy-backfill.ts <expr>@releaseBhavcopyJobLock: B's release never frees A's held lock [FIXED-W2 C-STATE]", async () => {
    const { takeBhavcopyJobLock, releaseBhavcopyJobLock } = await import("@/lib/jobs/bhavcopy-backfill");
    expect(await t.a.run(() => takeBhavcopyJobLock())).toBe(true);
    await t.b.run(() => releaseBhavcopyJobLock());
    expect(await t.a.run(() => takeBhavcopyJobLock())).toBe(false);
  });
});

// ── §2 row 7d — lib/quotes/openalgo-stream.ts: ONE socket slot per process ──

describe("§2 row 7d — OpenAlgo socket slot (registry: openalgo-stream.ts globalThis processSlot → C-STATE)", () => {
  class FakeSocket {
    static made: FakeSocket[] = [];
    readyState = 0;
    closedByClient = false;
    constructor(readonly url: string) {
      FakeSocket.made.push(this);
    }
    addEventListener() {}
    send() {}
    close() {
      this.closedByClient = true;
      this.readyState = 3;
    }
  }
  const ref = { id: "NSE:RELIANCE", key: { symbol: "RELIANCE", exchange: "NSE" as const }, symbol: "RELIANCE", exchange: "NSE" };
  const streams: { dispose(): void }[] = [];
  afterEach(() => {
    for (const s of streams.splice(0)) s.dispose();
    FakeSocket.made = [];
  });

  /** Open a stream for `book` with its own broker key; returns its socket. */
  const open = async (book: TwoTenants["a"], apiKey: string) => {
    const { createOpenAlgoStream } = await import("@/lib/quotes/openalgo-stream");
    return book.run(() => {
      const s = createOpenAlgoStream({
        onQuote: () => {},
        isLiveWindow: () => true,
        webSocketImpl: FakeSocket as unknown as import("@/lib/quotes/openalgo-stream").StreamSocketCtor,
      });
      streams.push(s);
      s.setTarget({ apiKey, host: "http://127.0.0.1:5000" });
      s.hold([ref as never]);
      return FakeSocket.made[FakeSocket.made.length - 1];
    });
  };

  it("control: a tenant's stream opens its own socket", async () => {
    const s = await open(t.a, BOOK.a.apiKey);
    expect(s).toBeInstanceOf(FakeSocket);
    expect(s.closedByClient).toBe(false);
  });

  it("§2 row 7d A→B — openalgo-stream.ts processSlot: B opening its stream never closes A's socket (A's broker credentials) [FIXED-W2 C-STATE]", async () => {
    const sa = await open(t.a, BOOK.a.apiKey);
    await open(t.b, BOOK.b.apiKey);
    expect(sa.closedByClient).toBe(false);
  });

  it("§2 row 7d B→A — openalgo-stream.ts processSlot: A opening its stream never closes B's socket [FIXED-W2 C-STATE]", async () => {
    const sb = await open(t.b, BOOK.b.apiKey);
    await open(t.a, BOOK.a.apiKey);
    expect(sb.closedByClient).toBe(false);
  });
});

// ── W2 review R1 revision 7 — a provider's timer reads the database in its CREATOR's book ──

describe("§2 row 7d / R1 revision 7 — provider pump bound to the creator's tenant (quotes/openalgo.ts, tenant-memo tenantBinder)", () => {
  /** Build an OpenAlgo provider inside `book`; subscribe OUTSIDE every tenant scope; report whose account 1 its gate read saw. */
  const gateReadFrom = async (book: TwoTenants["a"]) => {
    const { sqlite } = await import("@/lib/db");
    const { createOpenAlgoProvider } = await import("@/lib/quotes/openalgo");
    const seen: string[] = [];
    const readGate = async () => {
      try {
        seen.push((sqlite.prepare("SELECT name FROM accounts WHERE id = 1").get() as { name: string }).name);
      } catch (e) {
        seen.push(String((e as { code?: string }).code ?? e));
      }
      return { state: "disabled" as const, reason: "test" };
    };
    const p = await book.run(() => createOpenAlgoProvider({ readGate, isLiveWindow: () => false }));
    const stop = p.subscribe([{ symbol: "RELIANCE", exchange: "NSE" } as never], () => {});
    for (let i = 0; i < 3 && seen.length === 0; i++) await new Promise<void>((r) => setImmediate(r));
    stop();
    p.dispose?.();
    return seen;
  };

  it("§2 row 7d A — a pump started from no tenant scope reads A's book, the one that built the provider [FIXED-W2 C-STATE]", async () => {
    expect(await gateReadFrom(t.a)).toEqual([BOOK.a.account]);
  });

  it("§2 row 7d B — a pump started from no tenant scope reads B's book, the one that built the provider [FIXED-W2 C-STATE]", async () => {
    expect(await gateReadFrom(t.b)).toEqual([BOOK.b.account]);
  });

  /** Upstox / Angel One: subscribe AND fire the poll interval from no tenant scope (fake interval); whose book did the tick read? */
  const tickReadFrom = async (book: TwoTenants["a"], which: "upstox" | "angelone") => {
    const { sqlite } = await import("@/lib/db");
    const seen: string[] = [];
    const readGate = async () => {
      try {
        seen.push((sqlite.prepare("SELECT name FROM accounts WHERE id = 1").get() as { name: string }).name);
      } catch (e) {
        seen.push(String((e as { code?: string }).code ?? e));
      }
      return { state: "disabled", reason: "test" } as never;
    };
    const make =
      which === "upstox"
        ? (await import("@/lib/quotes/upstox")).createUpstoxProvider
        : (await import("@/lib/quotes/angelone")).createAngelOneProvider;
    const p = await book.run(() => make({ readGate } as never));
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const stop = p.subscribe([{ symbol: "RELIANCE", exchange: "NSE" } as never], () => {});
      vi.advanceTimersByTime(60_000);
      for (let i = 0; i < 5 && seen.length === 0; i++) await new Promise<void>((r) => setImmediate(r));
      stop();
    } finally {
      vi.useRealTimers();
    }
    return seen[0];
  };

  it("§2 row 7d upstox.ts poll timer — a tick fired from no tenant scope reads A's book, then B's for B's provider [FIXED-W2 C-STATE]", async () => {
    expect([await tickReadFrom(t.a, "upstox"), await tickReadFrom(t.b, "upstox")]).toEqual([BOOK.a.account, BOOK.b.account]);
  });

  it("§2 row 7d angelone.ts poll timer — a tick fired from no tenant scope reads B's book, then A's for A's provider [FIXED-W2 C-STATE]", async () => {
    expect([await tickReadFrom(t.b, "angelone"), await tickReadFrom(t.a, "angelone")]).toEqual([BOOK.b.account, BOOK.a.account]);
  });
});

// ── W2 fix round — the web live-feed gate (PLATFORM D48 "the web tier never holds broker credentials"; Q61) ──

describe("W2 fix — web edition refuses every credentialed live feed (registry.ts webLiveFeedRefusal, LIVE_FEED_WEB_OFF)", () => {
  const prevEnv = process.env.VYUHA_QUOTE_PROVIDER;
  const key = { symbol: "RELIANCE", exchange: "NSE" } as never;
  afterEach(async () => {
    (await import("@/lib/quotes/registry")).resetLiveFeedProviderCache();
    if (prevEnv === undefined) delete process.env.VYUHA_QUOTE_PROVIDER;
    else process.env.VYUHA_QUOTE_PROVIDER = prevEnv;
  });

  it("web: OpenAlgo / Angel One / Upstox are refused (403 LIVE_FEED_WEB_OFF); end-of-day, typed marks and the mock stay", async () => {
    const r = await import("@/lib/quotes/registry");
    const refused = (["openalgo", "angelone", "upstox"] as const).map((id) => r.webLiveFeedRefusal(id));
    expect(refused.map((e) => ({ code: e?.code, status: e?.status }))).toEqual(Array(3).fill({ code: "LIVE_FEED_WEB_OFF", status: 403 }));
    expect((["eod", "manual", "mock"] as const).map((id) => r.webLiveFeedRefusal(id))).toEqual([null, null, null]);
    expect(r.createProvider("mock").id).toBe("mock");
  });

  it("web: even the operator override builds no OpenAlgo instance — a refusal stub (no socket, never cached) whose calls answer LIVE_FEED_WEB_OFF", async () => {
    process.env.VYUHA_QUOTE_PROVIDER = "openalgo";
    const r = await import("@/lib/quotes/registry");
    const p = await t.a.run(() => r.getLiveFeedProvider());
    expect({ ok: (await p.health()).ok, dispose: typeof p.dispose, streaming: p.capabilities.streaming }).toEqual({ ok: false, dispose: "undefined", streaming: false });
    await expect(p.snapshot([key])).rejects.toMatchObject({ code: "LIVE_FEED_WEB_OFF", status: 403 });
    expect(() => p.subscribe([key], () => {})).toThrow(/web edition/);
    expect(await t.b.run(() => r.peekLiveFeedProvider())).not.toBe(p);
  });

  it("web: B's stored, CONSENTED OpenAlgo pick runs end-of-day and the card states why; A (no pick) is untouched", async () => {
    const { sqlite } = await import("@/lib/db");
    const { OPENALGO_DISCLOSURE_VERSION } = await import("@/lib/domain/openalgo-disclosure");
    const r = await import("@/lib/quotes/registry");
    const set = (provider: string) => () =>
      void sqlite.prepare("UPDATE settings SET live_feed_provider = ?, openalgo_enabled = 1, openalgo_ack_version = ?").run(provider, OPENALGO_DISCLOSURE_VERSION);
    await t.b.run(set("openalgo"));
    await t.a.run(set("eod"));
    try {
      const b = await t.b.run(() => r.resolveLiveFeed());
      const a = await t.a.run(() => r.resolveLiveFeed());
      expect({ stored: b.stored, effective: b.effective, why: /web edition/.test(b.blockedReason ?? "") }).toEqual({ stored: "openalgo", effective: "eod", why: true });
      expect({ effective: a.effective, blocked: a.blockedReason }).toEqual({ effective: "eod", blocked: undefined });
    } finally {
      await t.b.run(set("eod"));
    }
  });

  it("desktop: the gate never refuses (the same function, desktop edition)", async () => {
    const r = await import("@/lib/quotes/registry");
    expect((["openalgo", "angelone", "upstox", "eod", "mock"] as const).map((id) => r.webLiveFeedRefusal(id, false))).toEqual([null, null, null, null, null]);
  });
});

// ── W2 fix round — the 64-tenant live-feed bound is least-recently-USED and never drops a streaming desk ──

describe("W2 fix — live-feed bound (registry.ts feedEvictionVictims)", () => {
  type Slot = { cached: { provider: { activeSubscriptions?: () => number } } | null };
  const live = (subs = 0): Slot => ({ cached: { provider: { activeSubscriptions: () => subs } } });
  const id = (i: number) => `t${i}` as never;

  it("65 live tenants, cap 64: the least recently used IDLE one goes — a streaming one and null slots are skipped, the caller never", async () => {
    const { feedEvictionVictims } = await import("@/lib/quotes/registry");
    const table = new Map<never, Slot>();
    table.set(id(0), live(2)); // oldest, but a desk is streaming from it
    table.set(id(99), { cached: null }); // holds nothing, does not count
    for (let i = 1; i <= 64; i++) table.set(id(i), live());
    expect(feedEvictionVictims(table as never, id(64), 64)).toEqual([id(1)]);
  });

  it("64 live tenants plus empty slots: nothing is evicted (null slots never count toward the bound)", async () => {
    const { feedEvictionVictims } = await import("@/lib/quotes/registry");
    const table = new Map<never, Slot>();
    for (let i = 0; i < 10; i++) table.set(id(100 + i), { cached: null });
    for (let i = 1; i <= 64; i++) table.set(id(i), live());
    expect(feedEvictionVictims(table as never, id(64), 64)).toEqual([]);
  });

  it("every older tenant streaming: none is disposed (the bound yields rather than drop a live desk)", async () => {
    const { feedEvictionVictims } = await import("@/lib/quotes/registry");
    const table = new Map<never, Slot>();
    for (let i = 0; i <= 64; i++) table.set(id(i), live(i === 64 ? 0 : 1));
    expect(feedEvictionVictims(table as never, id(64), 64)).toEqual([]);
  });
});

// ── W2 fix round — bhavcopy backfill on web: ONE paced process-wide queue, ONE request per date ──

describe("W2 fix — two books backfilling at once (auto-mtm.ts fetchBhavcopyForDate, web)", () => {
  const NOW = new Date("2026-12-08T14:00:00Z"); // 19:30 IST, after the evening publication
  let prevPace = 0;
  beforeEach(async () => {
    const { sqlite } = await import("@/lib/db");
    const m = await import("@/lib/jobs/auto-mtm");
    (await import("@/lib/platform/storage/tenant-memo")).__forgetSharedStateForTests("auto-mtm.bhavcopy-files");
    prevPace = m.__setNsePaceMsForTests(25);
    const reset = () =>
      void sqlite
        .prepare("UPDATE settings SET bhavcopy_backfill_ack = '2026-12-08T00:00:00Z', bhavcopy_backfill_progress = NULL, auto_mtm_enabled = 0")
        .run();
    await t.a.run(reset);
    await t.b.run(reset);
  });
  afterEach(async () => {
    (await import("@/lib/jobs/auto-mtm")).__setNsePaceMsForTests(prevPace);
    vi.unstubAllGlobals();
  });

  it("A and B walk 3 sessions together: each NSE URL is requested ONCE, never two at a time, at least the pace apart", async () => {
    const { runBhavcopyBackfill } = await import("@/lib/jobs/bhavcopy-backfill");
    const urls: string[] = [];
    const starts: number[] = [];
    let active = 0;
    let maxActive = 0;
    vi.stubGlobal("fetch", (async (url: string) => {
      urls.push(String(url));
      starts.push(Date.now());
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise<void>((r) => setTimeout(r, 2));
      active -= 1;
      // UDiFF absent → the legacy file, which looks like a bhavcopy.
      return String(url).endsWith(".zip") ? new Response("", { status: 404 }) : new Response("SYMBOL, SERIES, CLOSE_PRICE\nTCS, EQ, 4000\n");
    }) as typeof fetch);
    const noSleep = async () => {};
    const [a, b] = await Promise.all([
      t.a.run(() => runBhavcopyBackfill({ days: 3, now: NOW, sleep: noSleep })),
      t.b.run(() => runBhavcopyBackfill({ days: 3, now: NOW, sleep: noSleep })),
    ]);
    const gaps = starts.slice(1).map((s, i) => s - starts[i]);
    expect({ a: a.ok, b: b.ok, requests: urls.length, distinct: new Set(urls).size, maxActive }).toEqual({
      a: true,
      b: true,
      requests: 6,
      distinct: 6,
      maxActive: 1,
    });
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(20);
  });
});
