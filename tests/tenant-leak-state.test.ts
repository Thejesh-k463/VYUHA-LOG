import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BOOK, openTwoTenants, seedDistinctBooks, type SeededIds, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W1 (lane B-LEAK) — process-wide state that carries one tenant's data into another's
 * request (R1 §4 rows 1, 2, 6, 7a-7d; §5.2 "search / clinic / quotes cache / jobs").
 *
 * Two web-edition tenants, BOTH with account id 1, in one process. Each breaker is
 * first-writer-wins, so every case PRIMES one tenant first and observes from the other,
 * once per direction (one `it` per direction: a throw in the first must not hide the second).
 *
 * RECORDED-W2 LIFECYCLE (R1 §5.3): each leak is `it.fails` and its title names the
 * `tests/helpers/tenant-state-registry.ts` entry and the W2 lane that flips it (C-STATE owns
 * every case in this file). In W2 the owning lane flips `it.fails` → `it` IN THE SAME COMMIT as
 * the fix; C-SEAM asserts no `[RECORDED-W2]` title remains. Setup and positive controls are
 * plain `it` / hooks, so a broken fixture is loud, never an `it.fails` passing for the wrong reason.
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

  it.fails("§2 row 1 A→B — search.ts tradeStmt: B searching BRAVO finds B's own trade, not A's FTS [RECORDED-W2 C-STATE]", async () => {
    const { searchTradeIds } = await search();
    expect(await t.b.run(() => searchTradeIds("BRAVO", 1))).toEqual([ids.b.tradeId]);
  });

  it.fails("§2 row 1 A→B — search.ts tradeStmt: B searching ALPHA gets 0 hits, never A's trade [RECORDED-W2 C-STATE]", async () => {
    const { searchTradeIds } = await search();
    expect(await t.b.run(() => searchTradeIds("ALPHA", 1))).toEqual([]);
  });

  it("control: B searching its ledger finds BRAVO-LEDGER (primes ledgerStmt on B's connection)", async () => {
    const { SOURCE_READERS } = await search();
    const notes = await t.b.run(() => SOURCE_READERS.ledger("BRAVO", 1).map((r) => r.subtitle ?? ""));
    expect(notes.join()).toContain("BRAVO-LEDGER");
  });

  it.fails("§2 row 1 B→A — search.ts ledgerStmt: A's ledger search finds ALPHA-LEDGER and never BRAVO-LEDGER [RECORDED-W2 C-STATE]", async () => {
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

  it.fails("§2 row 1 A→B — search.ts auditStmt: B's audit search finds BRAVO-AUDIT and never ALPHA-AUDIT [RECORDED-W2 C-STATE]", async () => {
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

  it.fails("§2 row 2 A→B — edge-clinic.ts g@inflight: B computing while A's compute is in flight stores B's OWN report [RECORDED-W2 C-STATE]", async () => {
    await clearCache();
    const p = await concurrent(t.a, t.b);
    const n = await clinicRows();
    expect({ sameRun: p[0] === p[1], bRows: await t.b.run(n) }).toEqual({ sameRun: false, bRows: 1 });
  });

  it.fails("§2 row 2 B→A — edge-clinic.ts g@inflight: A computing while B's compute is in flight stores A's OWN report [RECORDED-W2 C-STATE]", async () => {
    await clearCache();
    const p = await concurrent(t.b, t.a);
    const n = await clinicRows();
    expect({ sameRun: p[0] === p[1], aRows: await t.a.run(n) }).toEqual({ sameRun: false, aRows: 1 });
  });
});

// ── §2 row 6 — lib/quotes/registry.ts: the cached live-feed provider ──

describe("§2 row 6 — cached live-feed provider (registry: quotes/registry.ts let cachedLiveFeedProvider → C-STATE)", () => {
  const prevEnv = process.env.VYUHA_QUOTE_PROVIDER;
  afterEach(async () => {
    const { resetLiveFeedProviderCache } = await import("@/lib/quotes/registry");
    resetLiveFeedProviderCache();
    if (prevEnv === undefined) delete process.env.VYUHA_QUOTE_PROVIDER;
    else process.env.VYUHA_QUOTE_PROVIDER = prevEnv;
  });

  it("control: within one tenant, a peek returns the instance that tenant's desk built", async () => {
    process.env.VYUHA_QUOTE_PROVIDER = "openalgo";
    const { getLiveFeedProvider, peekLiveFeedProvider } = await import("@/lib/quotes/registry");
    const built = await t.a.run(() => getLiveFeedProvider());
    expect(await t.a.run(() => peekLiveFeedProvider())).toBe(built);
  });

  it.fails("§2 row 6 A→B — registry.ts cachedLiveFeedProvider: B's alert-job peek never returns the instance A's desk built (A's key-A session) [RECORDED-W2 C-STATE]", async () => {
    process.env.VYUHA_QUOTE_PROVIDER = "openalgo";
    const { getLiveFeedProvider, peekLiveFeedProvider } = await import("@/lib/quotes/registry");
    const builtForA = await t.a.run(() => getLiveFeedProvider());
    const peekedByB = await t.b.run(() => peekLiveFeedProvider());
    expect(peekedByB).not.toBe(builtForA);
  });

  it.fails("§2 row 6 B→A — registry.ts cachedLiveFeedProvider: A's alert-job peek never returns the instance B's desk built (B's key-B session) [RECORDED-W2 C-STATE]", async () => {
    process.env.VYUHA_QUOTE_PROVIDER = "openalgo";
    const { getLiveFeedProvider, peekLiveFeedProvider } = await import("@/lib/quotes/registry");
    const builtForB = await t.b.run(() => getLiveFeedProvider());
    const peekedByA = await t.a.run(() => peekLiveFeedProvider());
    expect(peekedByA).not.toBe(builtForB);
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

  it.fails("§2 row 7a A→B — telegram-alerts.ts inFlight: B's alert run is not deduped into A's in-flight run [RECORDED-W2 C-STATE]", async () => {
    expect(await overlap(t.a, t.b)).toBe(1);
  });

  it.fails("§2 row 7a B→A — telegram-alerts.ts inFlight: A's alert run is not deduped into B's in-flight run [RECORDED-W2 C-STATE]", async () => {
    expect(await overlap(t.b, t.a)).toBe(1);
  });
});

// ── §2 row 7b — lib/jobs/fo-ban.ts pendingRun + lib/jobs/fo-bhavcopy.ts lastNseDataRuns ──

describe("§2 row 7b — NSE data run status (registry: fo-ban.ts let pendingRun, fo-bhavcopy.ts g@lastNseDataRuns → C-STATE)", () => {
  it.fails("§2 row 7b A→B — fo-ban.ts pendingRun: B sees no after-enable run when only A started one [RECORDED-W2 C-STATE]", async () => {
    const { runNseDataAfterEnable, pendingNseDataRun } = await import("@/lib/jobs/fo-ban");
    await t.a.run(() => runNseDataAfterEnable({ marks: false, ban: false }));
    // Captured by closure: returning the promise through run() would await it and lose its identity.
    let seen: Promise<void> | null | "unset" = "unset";
    await t.b.run(() => {
      seen = pendingNseDataRun();
    });
    expect(seen).toBeNull();
  });

  it.fails("§2 row 7b B→A — fo-ban.ts pendingRun: after B starts a run, A's pending run is still A's own [RECORDED-W2 C-STATE]", async () => {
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

  it.fails("§2 row 7b A→B — fo-bhavcopy.ts g@lastNseDataRuns: A's remembered marks run never shows on B's Settings card [RECORDED-W2 C-STATE]", async () => {
    const { rememberNseDataRun, lastNseDataRuns } = await import("@/lib/jobs/fo-bhavcopy");
    await t.a.run(() => rememberNseDataRun("marks", { ran: true, reason: "ALPHA-A marks" }));
    expect((await t.b.run(() => lastNseDataRuns())).marks).toBeNull();
  });

  it.fails("§2 row 7b B→A — fo-bhavcopy.ts g@lastNseDataRuns: B's remembered ban run never shows on A's Settings card [RECORDED-W2 C-STATE]", async () => {
    const { rememberNseDataRun, lastNseDataRuns } = await import("@/lib/jobs/fo-bhavcopy");
    await t.b.run(() => rememberNseDataRun("ban", { ran: true, reason: "BRAVO-B ban" }));
    expect((await t.a.run(() => lastNseDataRuns())).ban).toBeNull();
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

  it.fails("§2 row 7c A→B — bhavcopy-backfill.ts g@takeBhavcopyJobLock: A's running backfill does not block B's [RECORDED-W2 C-STATE]", async () => {
    const { takeBhavcopyJobLock } = await import("@/lib/jobs/bhavcopy-backfill");
    expect(await t.a.run(() => takeBhavcopyJobLock())).toBe(true);
    expect(await t.b.run(() => takeBhavcopyJobLock())).toBe(true);
  });

  it.fails("§2 row 7c B→A — bhavcopy-backfill.ts <expr>@releaseBhavcopyJobLock: B's release never frees A's held lock [RECORDED-W2 C-STATE]", async () => {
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

  it.fails("§2 row 7d A→B — openalgo-stream.ts processSlot: B opening its stream never closes A's socket (A's broker credentials) [RECORDED-W2 C-STATE]", async () => {
    const sa = await open(t.a, BOOK.a.apiKey);
    await open(t.b, BOOK.b.apiKey);
    expect(sa.closedByClient).toBe(false);
  });

  it.fails("§2 row 7d B→A — openalgo-stream.ts processSlot: A opening its stream never closes B's socket [RECORDED-W2 C-STATE]", async () => {
    const sb = await open(t.b, BOOK.b.apiKey);
    await open(t.a, BOOK.a.apiKey);
    expect(sb.closedByClient).toBe(false);
  });
});
