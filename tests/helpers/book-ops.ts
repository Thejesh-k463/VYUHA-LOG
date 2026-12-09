/**
 * THE BOOK-SEQUENCE HARNESS — the operation table and the invariant checks.
 * (v4.3.0, builder G2; the harness itself is `tests/harness-book-sequences.test.ts`.)
 *
 * WHY THIS EXISTS. Every finding in this release's re-checks was one of two
 * shapes (wave2h-recheck.json / wave2i-recheck.json):
 *
 *   (a) a value WRITTEN in one file and READ differently in another — the
 *       counted-once split (`getIpoRealisedNet`'s scoped join beside
 *       `ipoIdsCountedThroughTrades`'s unscoped link read), the stated MTF
 *       `funded 0` that three readers took for "unstated";
 *   (b) a STATEFUL SEQUENCE nobody enumerated — delete → restore → merge →
 *       un-merge, sync → rate edit → exit edit, a Trash envelope written by one
 *       version and restored by the next.
 *
 * A seam test pins (a). Nothing pinned (b): each wave tested its own operation
 * from a clean book, and the combinations were left to the audit's imagination.
 * This file is the bounded model of (b): a table of the REAL operations the
 * identity subsystem exposes, and six invariants that must hold after EVERY one
 * of them, in EVERY order.
 *
 * NOTHING HERE RE-IMPLEMENTS PRODUCT LOGIC. Every operation is the shipped code
 * path — `deleteTradesByIds`, `restoreTrashSnapshot`, `closeStaleLot` through
 * its own route, `updateManualTrade`, `closePosition` through `/api/positions/
 * close`, `deleteAccount` (merge and purge), `commitParsedFile`, `/api/ipos`
 * POST, `runDataFixes` — and every invariant reads the product's own answers
 * (`getCapitalSummary`, `getTaxBase`, `/api/ais`, `heldIdentityHashes`,
 * `parentAggregate`) rather than a second opinion written here.
 *
 * ── THE OPERATION TABLE ──────────────────────────────────────────────────────
 * Each op is TOTAL: when its precondition is absent it records `skipped` and
 * writes nothing, so any ordering of any two ops is runnable. Each op declares
 * the quantity delta it INTENDS, measured from the rows it names BEFORE the
 * call (a delete: the legs those rows state; a restore: the legs its own
 * envelope states, less the rows the restore reported as skipped). I3 then
 * asserts the journal moved by exactly that and by nothing else — a cascade, a
 * phantom short, a row silently left behind or moved to another book all break
 * it.
 *
 * ── ONE TEMPLATE, MANY SCENARIOS ─────────────────────────────────────────────
 * AGENTS.md asks a scenario sweep to build its book ONCE and give each scenario
 * its own copy. The usual form of that (`tpl.serialize()` → `new Database(buf)`)
 * cannot be used here: every op runs through PRODUCT code, which reads the one
 * connection `lib/db` caches on `globalThis`, so a second connection would be a
 * database nothing under test can see. The same economy is reached the other way
 * the note allows — a template FILE, ATTACHed to the live connection, its tables
 * copied back over `main` between scenarios (`resetToTemplate`, measured at
 * ~4 ms) together with the Trash directory the fixture wrote. One migrate, one
 * seed, one fixture build for the whole file.
 */

import fs from "node:fs";
import path from "node:path";
import { tradeRow, type TempDb } from "./temp-db";
import type { NormalizedTrade } from "@/lib/engine/types";
import type { ParsedFile } from "@/lib/import/types";
import type { PreviewResult } from "@/lib/import/commit";
// Pure (no DB): the note an overnight F&O short carries (v4.6.0 W6).
import { OVERNIGHT_SHORT_NOTE } from "@/lib/domain/side";
// Pure (no DB): the ONE pairing key (v4.8.0 X1 D1) — I3's statement sum and I8
// read it; the phantom-short check and `mayReadShort` stay on the RAW name.
import { pairKeyOf, pairLevel } from "@/lib/import/contract-key";

// ─────────────────────────────────────────────────────────────────────────────
// Modules — ALL loaded dynamically. A static import of anything that reaches
// `@/lib/db` binds the connection before `openTempDb` sets VYUHA_DB_PATH, and
// the helper throws rather than assert against the wrong database (AGENTS.md).
// ─────────────────────────────────────────────────────────────────────────────

export interface BookMods {
  commit: typeof import("@/lib/import/commit");
  del: typeof import("@/lib/queries/delete");
  trash: typeof import("@/lib/trash");
  accountDelete: typeof import("@/lib/queries/account-delete");
  capital: typeof import("@/lib/queries/capital");
  taxItr: typeof import("@/lib/queries/tax-itr");
  ipoQ: typeof import("@/lib/queries/ipos");
  dq: typeof import("@/lib/queries/data-quality");
  dataFixes: typeof import("@/lib/db/data-fixes");
  backup: typeof import("@/lib/backup");
  lots: typeof import("@/lib/import/close-open-lots");
  staged: typeof import("@/lib/domain/staged");
  ipoRoute: typeof import("@/app/api/ipos/route");
  aisRoute: typeof import("@/app/api/ais/route");
  closeRoute: typeof import("@/app/api/positions/close/route");
  staleRoute: typeof import("@/app/api/data-quality/close-stale/route");
  /** v4.8.0 FIX-A (J-3): the un-join door. */
  unjoinRoute: typeof import("@/app/api/data-quality/unjoin-stale/route");
  settingsRoute: typeof import("@/app/api/settings/route");
  riskRoute: typeof import("@/app/api/positions/risk/route");
  riskCap: typeof import("@/lib/queries/risk-cap");
  limits: typeof import("@/lib/risk/limits");
  edgeClinic: typeof import("@/lib/queries/edge-clinic");
  /** v4.9.0 W2 (FE-01): trade tickets — the query layer and the post-commit seam the matcher rides. */
  tickets: typeof import("@/lib/queries/trade-tickets");
  afterCommit: typeof import("@/lib/import/after-commit");
  trashDir: string;
}

export async function loadBookMods(): Promise<BookMods> {
  return {
    commit: await import("@/lib/import/commit"),
    del: await import("@/lib/queries/delete"),
    trash: await import("@/lib/trash"),
    accountDelete: await import("@/lib/queries/account-delete"),
    capital: await import("@/lib/queries/capital"),
    taxItr: await import("@/lib/queries/tax-itr"),
    ipoQ: await import("@/lib/queries/ipos"),
    dq: await import("@/lib/queries/data-quality"),
    dataFixes: await import("@/lib/db/data-fixes"),
    backup: await import("@/lib/backup"),
    lots: await import("@/lib/import/close-open-lots"),
    staged: await import("@/lib/domain/staged"),
    ipoRoute: await import("@/app/api/ipos/route"),
    aisRoute: await import("@/app/api/ais/route"),
    closeRoute: await import("@/app/api/positions/close/route"),
    staleRoute: await import("@/app/api/data-quality/close-stale/route"),
    unjoinRoute: await import("@/app/api/data-quality/unjoin-stale/route"),
    settingsRoute: await import("@/app/api/settings/route"),
    riskRoute: await import("@/app/api/positions/risk/route"),
    riskCap: await import("@/lib/queries/risk-cap"),
    limits: await import("@/lib/risk/limits"),
    edgeClinic: await import("@/lib/queries/edge-clinic"),
    tickets: await import("@/lib/queries/trade-tickets"),
    afterCommit: await import("@/lib/import/after-commit"),
    trashDir: (await import("@/lib/db")).trashDir,
  };
}

export type BookDb = TempDb["db"];

// ─────────────────────────────────────────────────────────────────────────────
// The fixture
// ─────────────────────────────────────────────────────────────────────────────

/** A1's and A2's symbols, and the quantities the broker statement states. */
export const SYM = {
  dup: "GDUP", //  the genuine cross-account duplicate (same dedup hash, both books)
  dq: "GDQ", //    the Data Quality close shape: a lot + the sale its alias names
  ipo: "GIPO", //  the IPO-linked closed holding
  mtf: "GMTF", //  a partly sold open MTF row
  fresh: "GNEW", // whatever `reimportOtherHash` brings in
  // v4.6.0 W6 — two F&O contracts (classify reads them as index options):
  ovn: "NIFTY26OCT25000PE", //  an overnight short, paired by a post-W6 parser
  legacy: "NIFTY26OCT25100CE", // the same shape as a PRE-W6 import stored it: two rows
  // Fix wave (finding 1) — the two shapes a per-leg check cannot see:
  legacyPartial: "NIFTY26OCT25200PE", //  sold 100, bought back 60 (pre-W6: opening sale 100 + open long 60)
  legacyTwoSells: "NIFTY26OCT25300PE", // sold 50 + 50, bought 130 (pre-W6: two opening sales + open long 130)
} as const;

/**
 * What each fix-wave legacy contract's FILE sold and bought, per book — the
 * counted-once statement for I1. A post-W6 re-import that lets any row of the
 * group in states more than the file did.
 */
export const LEGACY_GROUP_STATEMENT: Record<string, { sold: number; bought: number }> = {
  [SYM.legacyPartial]: { sold: 100, bought: 60 },
  [SYM.legacyTwoSells]: { sold: 100, bought: 130 },
};

/** Every quantity the fixture states, in one place — no op derives one. */
export const QTY = {
  dup: 10, //  bought and sold, so the position is flat in BOTH books
  dq: 100, //  bought, sold in a separate row, joined by the Data Quality one-click
  ipo: 10, //  the allotment, and the holding it became
  mtfBuy: 100,
  mtfSold: 40, // partly sold: 60 still open (the H1 shape)
  ovn: 75, //    sold 01 Sep, bought back 02 Sep
  fresh: 50,
} as const;

export const IPO_NAME = "G2-SEQ-IPO";
/**
 * The `tax_identity` BOTH books carry (v4.5.0 wave TP) — one trader, two
 * broking accounts, so one tax person and one return. See `seedSequenceBook`.
 */
export const SEQUENCE_TAX_PERSON = "G2 Sequence Holder";
/** The net the fixture's closed round trip states, in rupees. */
const DUP_NET = 490.25;

export interface SeedIds {
  acctA: number; //  the seeded default book (the merge target)
  acctB: number; //  the second book (the merge source / purge victim)
  dupA: number; //   A1's copy of the duplicate round trip
  dupB: number; //   A2's copy — the SAME dedup hash
  dupHash: string;
  dqLot: number; //  the lot, closed by the Data Quality one-click
  dqSaleHash: string; // the sale now in Trash, named by the lot's `dedup-alias:`
  dqBuyHash: string;
  ipoTrade: number; // the IPO-linked closed holding, in A2
  ipoId: number; //   the `ipos` row that names it
  ipoHash: string;
  mtfTrade: number; // the partly sold open MTF row, in A1
  mtfHash: string;
}

/**
 * `skipped` has ONE meaning in this table and the harness relies on it: the op
 * found its precondition absent and made NO product call at all, so it wrote
 * nothing — not to the database, not to the Trash directory. `refused` means
 * the product WAS called and answered no (a 409, an `ok:false`), which is a
 * state worth re-checking: a refusal that half-wrote is exactly the defect
 * class these refusals exist to prevent.
 */
export type OpStatus = "applied" | "skipped" | "refused";
export interface OpRecord {
  op: string;
  status: OpStatus;
  note: string;
}

export interface BookCtx {
  t: TempDb;
  m: BookMods;
  ids: SeedIds;
  /**
   * The broker statement, as the ops have legitimately moved it: net quantity
   * per symbol ACROSS every book. Seeded by `seedSequenceBook`, adjusted only
   * by an op that declares a delta.
   */
  expectedQty: Record<string, number>;
  /** Every op of the scenario so far, with what it actually did. */
  log: OpRecord[];
  /**
   * Symbols an op has declared the book may legitimately read SHORT in. The
   * only such op is `reimportSameHash`: re-pulling the broker file that carries
   * the Data Quality SALE, after the lot that recorded it has been deleted,
   * genuinely leaves a sale with no purchase beside it — the state the app
   * itself surfaces as the `stale_sale` warning (W2-DQ P2), not a defect. Since
   * v4.8.0 FIX-A a row DELETE declares the same state when it removes an open
   * lot whose stored sale still sits beside it (the un-joined pair, then the
   * lot deleted). Every other op must leave every book flat or long.
   */
  mayReadShort: Set<string>;
  /**
   * v4.8.0 X1 (I8) — pairing keys (`pairKeyOf`) under which an op has declared
   * the book may legitimately hold an open lot beside a LATER opposite
   * single-sided row at pairLevel EXACT: an un-close (the sale back as its own
   * row), a same-day restatement superseded in place with the lot open beside
   * it (PROBE-2a / PROBE-4's end state — Data Quality lists the pair), a
   * restore that puts a sale back beside a lot the editor re-opened. Every
   * other op must leave no such split: it IS the defect X1 fixed.
   */
  mayHoldSplit: Set<string>;
  /** Bumped by ops that must not collide with their own earlier call. */
  seq: number;
  /**
   * I7 (v4.4.0 D1) — the risk signature of every row that must NEVER move: a
   * staged position (R frozen at the first entry, invariant 4) or a row whose
   * source is `'frozen'`. Filled LAZILY, the first time a check sees the row,
   * and compared on every later check, so a row a test plants before its first
   * op is pinned at the value it was planted with.
   */
  frozenRisk: Map<number, string>;
  /**
   * v4.9.0 W2 (I9) — the identity (dedup hash) each ticket a `writeTicket*` op
   * linked was written FOR. A ticket that later names a trade of another
   * identity was re-pointed at the wrong fill. Optional: only ticket ops set it.
   */
  ticketHash?: Map<number, string>;
}

// ── small helpers over the live connection ──────────────────────────────────

const selectAccount = (ctx: BookCtx, id: number) =>
  ctx.t.db.update(ctx.t.schema.settings).set({ selectedAccountId: id }).run();

/** Every trades row, in every book — the harness reads the whole database. */
const allTrades = (ctx: BookCtx) => ctx.t.db.select().from(ctx.t.schema.trades).all();
const tradeById = (ctx: BookCtx, id: number) => allTrades(ctx).find((r) => r.id === id) ?? null;
const accountExists = (ctx: BookCtx, id: number) =>
  ctx.t.db.select().from(ctx.t.schema.accounts).all().some((a) => a.id === id);

/** The signed quantity a row states: long adds, short subtracts. */
const netOf = (r: { buyQty: number; sellQty: number }) => r.buyQty - r.sellQty;

const r2 = (n: number) => Math.round(n * 100) / 100;

function bump(ctx: BookCtx, symbol: string, delta: number) {
  ctx.expectedQty[symbol] = r2((ctx.expectedQty[symbol] ?? 0) + delta);
}
const record = (ctx: BookCtx, op: string, status: OpStatus, note: string) => {
  ctx.log.push({ op, status, note });
};

const jsonReq = (url: string, body: unknown) =>
  new Request(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** A Trash envelope, read off disk exactly as `restoreTrashSnapshot` reads it. */
export function readEnvelope(ctx: BookCtx, id: string): {
  account?: { id: number; name: string };
  trades: { id: number; accountId: number; tradingsymbol: string; buyQty: number; sellQty: number; dedupHash: string }[];
  ipoRefs?: { ipoId: number; tradeId: number }[];
} {
  const p = path.join(ctx.m.trashDir, id, "snapshot.json");
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

/** The newest snapshot that is (or is not) an ACCOUNT envelope. */
function newestSnapshot(ctx: BookCtx, wantAccount: boolean): string | null {
  for (const s of ctx.m.trash.listTrashSnapshots()) {
    const env = readEnvelope(ctx, s.id);
    if (!!env.account === wantAccount) return s.id;
  }
  return null;
}

// ── the importer, driven the way the app drives it ──────────────────────────

function normalized(over: Partial<NormalizedTrade> & { tradingsymbol: string }): NormalizedTrade {
  return {
    broker: "dhan",
    isin: null,
    buyQty: 0,
    avgBuyPrice: 0,
    buyValue: 0,
    sellQty: 0,
    avgSellPrice: 0,
    sellValue: 0,
    closingPrice: null,
    grossPnl: 0,
    unrealisedPnl: 0,
    buyDate: null,
    sellDate: null,
    productHint: "delivery",
    exchangeHint: "NSE",
    sourceFile: null,
    ...over,
  } as NormalizedTrade;
}
const parsedFile = (trades: NormalizedTrade[]): ParsedFile => ({
  sourceId: "dhan-api",
  broker: "dhan",
  format: "api",
  trades,
  warnings: [],
});

/** One Dhan delivery fill aggregate, committed through the real importer. */
function commitFill(
  ctx: BookCtx,
  accountId: number,
  sym: string,
  side: "BUY" | "SELL",
  qty: number,
  price: number,
  day: string,
  fileName: string,
): { added: number; skipped: number } {
  const tr =
    side === "BUY"
      ? normalized({ tradingsymbol: sym, buyQty: qty, avgBuyPrice: price, buyValue: qty * price, buyDate: day })
      : normalized({ tradingsymbol: sym, sellQty: qty, avgSellPrice: price, sellValue: qty * price, sellDate: day });
  const res = ctx.m.commit.commitParsedFile(parsedFile([tr]), fileName, null, accountId);
  return { added: res.added, skipped: res.skipped };
}

// ─────────────────────────────────────────────────────────────────────────────
// (a) seedSequenceBook — the SMALL two-account book every scenario starts from
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Four shapes, chosen because each one is the subject of a v4.3.0 finding:
 *
 *   1. ONE closed round trip in EACH account on the SAME dedup hash — the
 *      genuine cross-account duplicate a merge must drop exactly once (F4/F13).
 *   2. An open lot in A1 and its sale, JOINED by the Data Quality one-click, so
 *      the lot carries `dedup-alias:<sale hash>` and the sale sits in Trash
 *      (F3: the shape whose restore was refused whole).
 *   3. An IPO-linked closed holding in A2, with its `ipos` record filed in A2 —
 *      the counted-once subject (wave 2H/2I/2L).
 *   4. A PARTLY sold open MTF row in A1 (100 bought, 40 sold, funded 8,000) —
 *      the H1 remaining-quantity close and the F16 own-capital reader.
 *
 * Everything is built through product code where product code exists (the
 * importer and the Data Quality one-click); the rest is the plain row the
 * broker files would have produced.
 */
export async function seedSequenceBook(db: BookDb, ctx: { t: TempDb; m: BookMods }): Promise<SeedIds> {
  const { t, m } = ctx;
  const acctA = db.select().from(t.schema.accounts).all()[0]!.id;
  const acctB = acctA + 1;
  // v4.5.0 wave TP — BOTH BOOKS BELONG TO ONE TAX PERSON.
  //
  // This fixture is one trader's two broking accounts (the cross-account
  // duplicate in shape 1 only exists because the SAME fill reached both), so
  // both rows carry the same `tax_identity`. That is a fact about the fixture,
  // not a convenience: from v4.5.0 the tax base, the ITR export and the AIS
  // reconciliation read a tax PERSON (lib/queries/tax-scope.ts), and two
  // identity-less accounts are two persons — over which the All-accounts view
  // yields NO tax figure at all, by design (owner ruling T1, invariant 6).
  // Stating the identity keeps the book ONE person, which is what I2 below
  // compares in every view. The whitespace/case forms of one identity are the
  // subject of tests/tax-person.test.ts, not of this sweep.
  t.sqlite.prepare("UPDATE accounts SET tax_identity = ? WHERE id = ?").run(SEQUENCE_TAX_PERSON, acctA);
  db.insert(t.schema.accounts).values({ id: acctB, name: "G2 sequence B", isDefault: false, taxIdentity: SEQUENCE_TAX_PERSON }).run();

  const dupHash = "g2-seq-duplicate-hash";
  const closed = (accountId: number, symbol: string, over: Record<string, unknown> = {}) =>
    db
      .insert(t.schema.trades)
      .values(
        tradeRow({
          accountId,
          broker: "zerodha",
          bucket: "equity",
          segment: "eq_delivery",
          symbol,
          tradingsymbol: symbol,
          buyQty: QTY.dup,
          avgBuyPrice: 100,
          buyValue: QTY.dup * 100,
          buyDate: "2026-02-20",
          sellQty: QTY.dup,
          avgSellPrice: 150,
          sellValue: QTY.dup * 150,
          sellDate: "2026-03-02",
          grossPnl: QTY.dup * 50,
          chargesTotal: QTY.dup * 50 - DUP_NET,
          netPnl: DUP_NET,
          isOpen: false,
          ...over,
        }),
      )
      .returning({ id: t.schema.trades.id })
      .get()!.id;

  // 1 — the same fill, in two books.
  const dupA = closed(acctA, SYM.dup, { dedupHash: dupHash });
  const dupB = closed(acctB, SYM.dup, { dedupHash: dupHash });

  // 3 — the IPO-linked holding, in A2, and its record beside it.
  const ipoTrade = closed(acctB, SYM.ipo, {
    acquisition: "ipo",
    acquisitionPrice: 100,
    acquisitionDate: "2026-02-20",
  });
  const ipoId = db
    .insert(t.schema.ipos)
    .values({
      accountId: acctB,
      name: IPO_NAME,
      broker: "zerodha",
      exchange: "NSE",
      appliedPrice: 100,
      lotSize: QTY.ipo,
      lotsApplied: 1,
      allotted: true,
      allottedQty: QTY.ipo,
      listingPrice: 130,
      exitPrice: 150,
      appliedDate: "2026-02-10",
      allotmentDate: "2026-02-20",
      listingDate: "2026-02-24",
      exitDate: "2026-03-02",
      tradeId: ipoTrade,
    })
    .returning({ id: t.schema.ipos.id })
    .get()!.id;

  // 4 — the partly sold MTF row. It carries what an IMPORT of it would have
  // written (v4.4.0 D1): the cap its bucket/segment resolves to, stamped
  // `'cap'`, and R off its own net through the writers' one formula — so the
  // S1 mark-only save has a cap row to be tested on.
  const mtfCap = m.limits.resolvePerTradeCap(m.riskCap.readCapRows(t.sqlite), "equity", "eq_mtf");
  const mtfTrade = db
    .insert(t.schema.trades)
    .values(
      tradeRow({
        accountId: acctA,
        broker: "zerodha",
        bucket: "equity",
        segment: "eq_mtf",
        symbol: SYM.mtf,
        tradingsymbol: SYM.mtf,
        buyQty: QTY.mtfBuy,
        avgBuyPrice: 100,
        buyValue: QTY.mtfBuy * 100,
        buyDate: "2026-08-01",
        buyOrderCount: 1,
        sellQty: QTY.mtfSold,
        avgSellPrice: 108,
        sellValue: QTY.mtfSold * 108,
        sellDate: "2026-08-20",
        mtfFundedAmount: 8000,
        isOpen: true,
        riskAmount: mtfCap,
        riskSource: mtfCap == null ? null : "cap",
        rMultiple: m.riskCap.capR(0, mtfCap),
      }),
    )
    .returning({ id: t.schema.trades.id })
    .get()!.id;

  // 2 — the Data Quality close shape, built by the Data Quality one-click.
  selectAccount({ t, m } as BookCtx, acctA);
  const c = { t, m } as BookCtx;
  commitFill(c, acctA, SYM.dq, "BUY", QTY.dq, 200, "2026-08-20", `g2-seq-${SYM.dq}-BUY`);
  commitFill(c, acctA, SYM.dq, "SELL", QTY.dq, 250, "2026-08-25", `g2-seq-${SYM.dq}-SELL`);
  const dqRows = db.select().from(t.schema.trades).all().filter((r) => r.tradingsymbol === SYM.dq);
  const dqLotRow = dqRows.find((r) => r.buyQty > 0)!;
  const dqSaleRow = dqRows.find((r) => r.sellQty > 0 && r.buyQty === 0)!;
  const joined = m.commit.closeStaleLot(dqLotRow.id, dqSaleRow.id, "2026-08-25");
  if (!joined.ok) throw new Error(`seedSequenceBook: the Data Quality join failed — ${joined.message}`);

  return {
    acctA,
    acctB,
    dupA,
    dupB,
    dupHash,
    dqLot: dqLotRow.id,
    dqBuyHash: dqLotRow.dedupHash,
    dqSaleHash: dqSaleRow.dedupHash,
    ipoTrade,
    ipoId,
    ipoHash: tradeById({ t, m } as BookCtx, ipoTrade)!.dedupHash,
    mtfTrade,
    mtfHash: tradeById({ t, m } as BookCtx, mtfTrade)!.dedupHash,
  };
}

/** The statement the seeded book states, before any op runs. */
export const statementOf = (): Record<string, number> => ({
  [SYM.dup]: 0, //  flat in both books
  [SYM.dq]: 0, //   the lot is closed by the sale the alias names
  [SYM.ipo]: 0, //  the allotment was exited
  [SYM.mtf]: QTY.mtfBuy - QTY.mtfSold, // 60 still open
  [SYM.fresh]: 0, // nothing imported yet
  [SYM.ovn]: 0, //  a closed short is flat
  [SYM.legacy]: 0, // the pre-W6 pair nets flat, joined or not
  [SYM.legacyPartial]: 0, //  nothing imported until its op runs (then −100 + 60)
  [SYM.legacyTwoSells]: 0, // nothing imported until its op runs (then −50 − 50 + 130)
});

/** v4.6.0 W6: the closed overnight short a post-W6 parser emits for SYM.ovn / SYM.legacy. */
function overnightShort(sym: string): NormalizedTrade {
  const q = QTY.ovn;
  return normalized({
    tradingsymbol: sym,
    productHint: null,
    exchangeHint: null,
    sellQty: q, avgSellPrice: 122, sellValue: 122 * q, sellDate: "2026-09-01",
    buyQty: q, avgBuyPrice: 90, buyValue: 90 * q, buyDate: "2026-09-02",
    grossPnl: 32 * q,
    side: "short",
    importNotes: [OVERNIGHT_SHORT_NOTE],
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// The template — one build, one copy per scenario
// ─────────────────────────────────────────────────────────────────────────────

export interface Template {
  tables: string[];
  trashTemplateDir: string;
  reset: () => void;
}

/**
 * Freeze the CURRENT database + Trash directory as the template every scenario
 * starts from, and return the reset. `VACUUM INTO` + `ATTACH` rather than a
 * second `Database` handle, because every op runs through the one connection
 * `lib/db` caches (see this file's header).
 */
export function snapshotTemplate(ctx: BookCtx): Template {
  const { sqlite } = ctx.t;
  // A throwaway database in the OS temp directory has nothing to be durable
  // about, and the reset below is ~54 DELETE+INSERT pairs run once per
  // scenario. Turning fsync off is the single biggest lever on the Windows CI
  // runner, measured > 15x slower than a dev machine on SQLite-FILE work
  // (AGENTS.md Testing). It changes no result — only what survives a crash.
  sqlite.pragma("synchronous = OFF");
  const tplPath = path.join(ctx.t.dir, "sequence-template.sqlite").replace(/\\/g, "/");
  fs.rmSync(tplPath, { force: true });
  sqlite.prepare(`VACUUM INTO '${tplPath}'`).run();

  // FTS shadow tables are maintained by the triggers on `trades`/`ledger_entries`
  // /`audit_log`; copying them by hand is refused by SQLite ("may not be
  // modified") and would be wrong anyway.
  const tables = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
    .map((x) => x.name)
    .filter((n) => !/_fts($|_)/.test(n));
  sqlite.prepare(`ATTACH '${tplPath}' AS g2tpl`).run();

  const trashTemplateDir = path.join(ctx.t.dir, "trash-template");
  fs.rmSync(trashTemplateDir, { recursive: true, force: true });
  if (fs.existsSync(ctx.m.trashDir)) fs.cpSync(ctx.m.trashDir, trashTemplateDir, { recursive: true });
  else fs.mkdirSync(trashTemplateDir, { recursive: true });

  const copy = sqlite.transaction(() => {
    for (const name of tables) {
      sqlite.prepare(`DELETE FROM main."${name}"`).run();
      sqlite.prepare(`INSERT INTO main."${name}" SELECT * FROM g2tpl."${name}"`).run();
    }
  });

  return {
    tables,
    trashTemplateDir,
    reset() {
      copy();
      fs.rmSync(ctx.m.trashDir, { recursive: true, force: true });
      fs.cpSync(trashTemplateDir, ctx.m.trashDir, { recursive: true });
    },
  };
}

/** A scenario's own context over the reset database. */
export function freshCtx(t: TempDb, m: BookMods, ids: SeedIds): BookCtx {
  return { t, m, ids, expectedQty: statementOf(), log: [], mayReadShort: new Set(), mayHoldSplit: new Set(), seq: 0, frozenRisk: new Map() };
}

// ─────────────────────────────────────────────────────────────────────────────
// (b) OPS — the operation table
// ─────────────────────────────────────────────────────────────────────────────

export interface BookOp {
  name: string;
  /** What it needs to do anything — stated so a `skipped` is never a surprise. */
  needs: string;
  /** The real code path it drives. */
  drives: string;
  run: (db: BookDb, ctx: BookCtx) => Promise<void>;
}

/**
 * v4.9.0 W2 (FE-01): write a ticket for the fill `tradeId` states, dated the
 * IST day BEFORE its entry (created_at is server-owned; the harness back-dates
 * it the way time would), valid through the fill day, and let the real matcher
 * link it. `refused` when the matcher links anything else — that is a finding.
 */
function writeTicketOn(ctx: BookCtx, opName: string, tradeId: number): void {
  const row = tradeById(ctx, tradeId);
  if (!row) return record(ctx, opName, "skipped", "that row is not in the journal");
  const day = row.buyDate ?? row.sellDate;
  if (!day) return record(ctx, opName, "skipped", "that row states no entry day");
  selectAccount(ctx, row.accountId);
  const res = ctx.m.tickets.createTicket({ symbol: row.symbol, isin: row.isin, segment: row.segment, side: row.side === "short" ? "short" : "long" });
  if (!res.ok) return record(ctx, opName, "refused", res.message);
  const prev = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  ctx.t.sqlite.prepare("UPDATE trade_tickets SET created_at = ?, valid_through = ? WHERE id = ?").run(`${prev} 03:30:00`, day, res.id);
  ctx.m.tickets.runTicketMatcher(row.accountId);
  const k = ctx.t.db.select().from(ctx.t.schema.tradeTickets).all().find((x) => x.id === res.id);
  if (k?.matchedTradeId !== row.id) return record(ctx, opName, "refused", `the matcher linked #${k?.matchedTradeId ?? "nothing"}, not #${row.id}`);
  (ctx.ticketHash ??= new Map()).set(res.id, row.dedupHash);
  record(ctx, opName, "applied", `ticket #${res.id} linked to #${row.id} in account ${row.accountId}`);
}

/** Delete named rows through `/trades`' own path, scoped to their own book. */
async function deleteRow(ctx: BookCtx, opName: string, tradeId: number, why: string): Promise<void> {
  const row = tradeById(ctx, tradeId);
  if (!row) return record(ctx, opName, "skipped", "that row is not in the journal");
  selectAccount(ctx, row.accountId);
  const res = ctx.m.del.deleteTradesByIds([row.id], `G2 harness: ${why}`, "harness");
  if (!res.ok) return record(ctx, opName, "refused", res.message);
  // The journal must lose exactly the legs that row stated — no cascade, no
  // survivor.
  bump(ctx, row.tradingsymbol, -netOf(row));
  // v4.8.0 FIX-A: deleting an OPEN single-sided lot while its stored sale still
  // sits beside it (the un-joined pair) leaves that sale alone — the state the
  // app itself lists under "Closing trades with no open position left to close"
  // (`stale_sale`), not a phantom the delete manufactured. Declared, like
  // `reimportSameHash` declares the same state reached the other way round.
  if (row.isOpen && row.buyQty > 0 && row.sellQty === 0) {
    const orphan = allTrades(ctx).some(
      (r) => r.accountId === row.accountId && r.tradingsymbol === row.tradingsymbol && r.isOpen && r.sellQty > 0 && r.buyQty === 0,
    );
    if (orphan) ctx.mayReadShort.add(row.tradingsymbol);
  }
  record(ctx, opName, "applied", `deleted #${row.id} from account ${row.accountId}`);
}

export const OPS: BookOp[] = [
  {
    name: "deleteDupInA1",
    needs: "A1's copy of the duplicate round trip is in the journal",
    drives: "lib/queries/delete.ts deleteTradesByIds (the /trades delete)",
    run: async (_db, ctx) => deleteRow(ctx, "deleteDupInA1", ctx.ids.dupA, "the A1 duplicate"),
  },
  {
    name: "deleteIpoHolding",
    needs: "the IPO-linked holding is in the journal",
    drives: "lib/queries/delete.ts deleteTradesByIds — the branch that writes `ipoRefs`",
    run: async (_db, ctx) => deleteRow(ctx, "deleteIpoHolding", ctx.ids.ipoTrade, "the IPO-linked holding"),
  },
  {
    name: "deleteJoinedLot",
    needs: "the Data Quality-joined lot is in the journal",
    drives: "lib/queries/delete.ts deleteTradesByIds on a row holding a `dedup-alias:`",
    run: async (_db, ctx) => deleteRow(ctx, "deleteJoinedLot", ctx.ids.dqLot, "the joined lot"),
  },
  {
    name: "restoreLatestSnapshot",
    needs: "a Trash snapshot that is not an account envelope",
    drives: "lib/trash.ts restoreTrashSnapshot (POST /api/trash {action:'restore'})",
    run: async (_db, ctx) => {
      const id = newestSnapshot(ctx, false);
      if (!id) return record(ctx, "restoreLatestSnapshot", "skipped", "no trade snapshot exists");
      const env = readEnvelope(ctx, id);
      const res = ctx.m.trash.restoreTrashSnapshot(id, "harness");
      const skipped = new Set(res.skipped.map((s) => s.id));
      const landed = env.trades.filter((r) => !skipped.has(r.id));
      if (!res.ok && landed.length === 0) return record(ctx, "restoreLatestSnapshot", "refused", res.message);
      // The journal must gain exactly the rows this envelope said came back.
      for (const r of landed) bump(ctx, r.tradingsymbol, netOf(r));
      // X1 I8: a restored sale may land beside a lot the editor re-opened
      // (sequence 11 of the design) — Data Quality lists it; declared.
      for (const r of landed) ctx.mayHoldSplit.add(pairKeyOf(r.tradingsymbol));
      record(ctx, "restoreLatestSnapshot", "applied", `restored ${res.restored}, skipped ${res.skipped.length} (${id})`);
    },
  },
  {
    name: "closeStaleLot",
    needs: "an unambiguous stale pair the one-click offers",
    drives: "POST /api/data-quality/close-stale → lib/import/commit.ts closeStaleLot",
    run: async (_db, ctx) => {
      selectAccount(ctx, 0); // every book's pairs, each inside its own book
      const pair = ctx.m.dq.getStaleOpenPairs().find((p) => p.oneClick && !p.ambiguous && !p.blocked);
      if (!pair) return record(ctx, "closeStaleLot", "skipped", "no one-click pair is offered");
      selectAccount(ctx, pair.accountId);
      // X1 D5: a month-level pair is joined only with the user's tick — the op IS the user here.
      const res = await ctx.m.staleRoute.POST(
        jsonReq("/api/data-quality/close-stale", { lotId: pair.lotId, saleId: pair.saleId, exitDate: pair.saleDate, ...(pair.monthOnly ? { monthOnlyAcknowledged: true } : {}) }),
      );
      const body = (await res.json()) as { ok: boolean; message: string };
      if (res.status !== 200) return record(ctx, "closeStaleLot", "refused", `${res.status} ${body.message}`);
      // Net-neutral by construction: the lot takes the sale's quantity onto its
      // closing leg and the sale ROW leaves the journal for Trash. X1: a MONTH-ONLY
      // join moves the sale's quantity from the sale's name onto the lot's — two
      // pairing keys — so the op declares that transfer (review §Harness).
      if (pair.monthOnly && pairKeyOf(pair.tradingsymbol) !== pairKeyOf(pair.saleTradingsymbol)) {
        const signed = pair.side === "long" ? pair.matchedQty : -pair.matchedQty;
        bump(ctx, pair.tradingsymbol, -signed);
        bump(ctx, pair.saleTradingsymbol, signed);
      }
      record(ctx, "closeStaleLot", "applied", `joined #${pair.saleId} into #${pair.lotId}${pair.monthOnly ? " (month-level, acknowledged)" : ""}`);
    },
  },
  {
    // v4.8.0 FIX-A (J-3, review §Guards): the inverse of `closeStaleLot`, on the
    // fixture's joined lot. Counted-once (I1/I2): the sale comes back as ONE row
    // holding its own hash while the lot drops the alias; recoverable-once (I1):
    // the envelope is consumed, so the identity is in the journal and nowhere in
    // Trash. It reverses the month-only `bump` the join declared (the fixture's
    // pair is same-name, so the branch is exercised only by a month-level join).
    name: "unJoinStaleClose",
    needs: "the Data Quality-joined lot is in the journal, closed, still carrying the join's sentence and alias",
    drives: "POST /api/data-quality/unjoin-stale → lib/import/commit.ts unJoinStaleClose",
    run: async (_db, ctx) => {
      const lot = tradeById(ctx, ctx.ids.dqLot);
      if (!lot) return record(ctx, "unJoinStaleClose", "skipped", "the lot is not in the journal");
      if (lot.isOpen || !(lot.importNotes ?? "").includes(ctx.m.lots.STALE_CLOSE_NOTE)) {
        return record(ctx, "unJoinStaleClose", "skipped", "the lot is not closed by a Data Quality join");
      }
      selectAccount(ctx, lot.accountId);
      const res = await ctx.m.unjoinRoute.POST(jsonReq("/api/data-quality/unjoin-stale", { lotId: lot.id }));
      const body = (await res.json()) as { ok: boolean; message: string; saleId?: number };
      if (res.status !== 200) return record(ctx, "unJoinStaleClose", "refused", `${res.status} ${body.message}`);
      const sale = body.saleId != null ? tradeById(ctx, body.saleId) : null;
      // Net-neutral by construction (the lot gives the sale's quantity back to
      // the sale row) — except a MONTH-ONLY join, whose transfer across two
      // pairing keys the join declared with `bump`; reversed here.
      if (sale && pairKeyOf(lot.tradingsymbol) !== pairKeyOf(sale.tradingsymbol)) {
        const signed = ctx.m.lots.readsLong(lot) ? sale.sellQty : -sale.buyQty;
        bump(ctx, lot.tradingsymbol, signed);
        bump(ctx, sale.tradingsymbol, -signed);
      }
      // X1 I8: the lot is open again beside its later sale — exactly what Data
      // Quality lists; declared, as the un-close op declares it.
      ctx.mayHoldSplit.add(pairKeyOf(lot.tradingsymbol));
      record(ctx, "unJoinStaleClose", "applied", `un-joined #${lot.id}; the sale is back as #${String(body.saleId)}`);
    },
  },
  {
    name: "reopenInEditor",
    needs: "the Data Quality-joined lot is in the journal and closed",
    drives: "lib/import/commit.ts updateManualTrade — the editor clearing the sell leg",
    run: async (_db, ctx) => {
      const lot = tradeById(ctx, ctx.ids.dqLot);
      if (!lot) return record(ctx, "reopenInEditor", "skipped", "the lot is not in the journal");
      if (lot.sellQty === 0) return record(ctx, "reopenInEditor", "skipped", "the lot has no sell leg to clear");
      selectAccount(ctx, lot.accountId);
      const res = ctx.m.commit.updateManualTrade(lot.id, { sellQty: 0, avgSellPrice: 0, sellDate: null });
      if (!res.ok) return record(ctx, "reopenInEditor", "refused", res.message);
      bump(ctx, lot.tradingsymbol, lot.sellQty);
      record(ctx, "reopenInEditor", "applied", `cleared the sell leg of #${lot.id} (${lot.sellQty})`);
    },
  },
  {
    name: "closePositionPartial",
    needs: "the partly sold MTF row is in the journal and still open",
    drives: "POST /api/positions/close → lib/import/commit.ts closePosition (the H1 remainder)",
    run: async (_db, ctx) => {
      const row = tradeById(ctx, ctx.ids.mtfTrade);
      if (!row) return record(ctx, "closePositionPartial", "skipped", "the MTF row is not in the journal");
      if (!row.isOpen) return record(ctx, "closePositionPartial", "skipped", "the MTF row is already closed");
      const remaining = netOf(row);
      selectAccount(ctx, row.accountId);
      const res = await ctx.m.closeRoute.POST(
        jsonReq("/api/positions/close", { tradeId: row.id, exitPrice: 110, exitDate: "2026-09-05" }),
      );
      const body = (await res.json()) as { ok: boolean; message: string };
      if (!body.ok) return record(ctx, "closePositionPartial", "refused", `${res.status} ${body.message}`);
      bump(ctx, row.tradingsymbol, -remaining);
      record(ctx, "closePositionPartial", "applied", `closed the remaining ${remaining} of #${row.id}`);
    },
  },
  {
    name: "mergeAccountBIntoA",
    needs: "account B still exists",
    drives: "lib/queries/account-delete.ts deleteAccount({mode:'merge'})",
    run: async (_db, ctx) => {
      if (!accountExists(ctx, ctx.ids.acctB)) return record(ctx, "mergeAccountBIntoA", "skipped", "account B is gone");
      selectAccount(ctx, ctx.ids.acctA);
      const res = ctx.m.accountDelete.deleteAccount({
        accountId: ctx.ids.acctB,
        mode: "merge",
        targetId: ctx.ids.acctA,
        connections: "delete",
        source: "harness",
      });
      if (!res.ok) return record(ctx, "mergeAccountBIntoA", "refused", res.message);
      // Moving a row between books changes no symbol total; the DROPPED
      // duplicates do, and the envelope is where the merge states them.
      if (res.snapshotId) for (const r of readEnvelope(ctx, res.snapshotId).trades) bump(ctx, r.tradingsymbol, -netOf(r));
      record(ctx, "mergeAccountBIntoA", "applied", res.message);
    },
  },
  {
    name: "purgeAccountB",
    needs: "account B still exists",
    drives: "lib/queries/account-delete.ts deleteAccount({mode:'purge'})",
    run: async (_db, ctx) => {
      if (!accountExists(ctx, ctx.ids.acctB)) return record(ctx, "purgeAccountB", "skipped", "account B is gone");
      selectAccount(ctx, ctx.ids.acctA);
      const res = ctx.m.accountDelete.deleteAccount({
        accountId: ctx.ids.acctB,
        mode: "purge",
        connections: "delete",
        source: "harness",
      });
      if (!res.ok) return record(ctx, "purgeAccountB", "refused", res.message);
      if (res.snapshotId) for (const r of readEnvelope(ctx, res.snapshotId).trades) bump(ctx, r.tradingsymbol, -netOf(r));
      record(ctx, "purgeAccountB", "applied", res.message);
    },
  },
  {
    name: "restoreSourceAccount",
    needs: "a merge or a purge has written an account envelope",
    drives: "lib/trash.ts restoreTrashSnapshot on an `account` envelope (the un-merge)",
    run: async (_db, ctx) => {
      const id = newestSnapshot(ctx, true);
      if (!id) return record(ctx, "restoreSourceAccount", "skipped", "no account envelope exists");
      const env = readEnvelope(ctx, id);
      const res = ctx.m.trash.restoreTrashSnapshot(id, "harness");
      const skipped = new Set(res.skipped.map((s) => s.id));
      const landed = env.trades.filter((r) => !skipped.has(r.id));
      if (!res.ok && landed.length === 0) return record(ctx, "restoreSourceAccount", "refused", res.message);
      for (const r of landed) bump(ctx, r.tradingsymbol, netOf(r));
      record(ctx, "restoreSourceAccount", "applied", `restored ${res.restored}, skipped ${res.skipped.length} (${id})`);
    },
  },
  {
    name: "reimportSameHash",
    needs: "nothing — the same broker fill is always re-pullable",
    drives: "lib/import/commit.ts commitParsedFile (the dedup / alias read)",
    run: async (_db, ctx) => {
      const before = allTrades(ctx).length;
      const res = commitFill(ctx, ctx.ids.acctA, SYM.dq, "SELL", QTY.dq, 250, "2026-08-25", `g2-seq-${SYM.dq}-SELL-again-${ctx.seq++}`);
      // The importer's OWN report is the declaration; I1 answers separately for
      // whether that sale now exists twice.
      bump(ctx, SYM.dq, -QTY.dq * res.added);
      // A re-pulled SALE is the one op that can leave a book short of a
      // purchase (see `mayReadShort`) — declared, never inferred.
      if (res.added > 0) ctx.mayReadShort.add(SYM.dq);
      // X1 I8: and beside a lot the editor re-opened (auto-close is OFF on this
      // path, as on a v4.2.0 pull) — Data Quality lists it; declared.
      if (res.added > 0) ctx.mayHoldSplit.add(pairKeyOf(SYM.dq));
      // "applied" either way: the importer RAN. `skipped` in this table means a
      // product call was never made at all (see `OpStatus`).
      record(ctx, "reimportSameHash", "applied", `added ${res.added}, deduped ${res.skipped} (rows ${before} → ${allTrades(ctx).length})`);
    },
  },
  {
    name: "reimportOtherHash",
    needs: "nothing — a fill the book has never seen",
    drives: "lib/import/commit.ts commitParsedFile (a genuinely new identity)",
    run: async (_db, ctx) => {
      const price = 300 + ctx.seq;
      const res = commitFill(ctx, ctx.ids.acctA, SYM.fresh, "BUY", QTY.fresh, price, "2026-09-01", `g2-seq-${SYM.fresh}-BUY-${ctx.seq++}`);
      bump(ctx, SYM.fresh, QTY.fresh * res.added);
      record(ctx, "reimportOtherHash", "applied", `added ${res.added} at ${price}`);
    },
  },
  {
    name: "ipoExitEdit",
    needs: "the `ipos` record is still stored",
    drives: "POST /api/ipos — an edit that CHANGES the exit (the sync writes the holding)",
    run: async (_db, ctx) => {
      await postIpo(ctx, "ipoExitEdit", { exitPrice: 155, exitDate: "2026-03-05" });
    },
  },
  {
    name: "ipoNotesOnlySave",
    needs: "the `ipos` record is still stored",
    drives: "POST /api/ipos — a save that writes NOTHING to the holding (L3)",
    run: async (_db, ctx) => {
      await postIpo(ctx, "ipoNotesOnlySave", { notes: `G2 harness note ${ctx.seq++}` });
    },
  },
  {
    name: "runDataFixes",
    needs: "nothing — this runs on every startup and after every restore",
    drives: "lib/db/data-fixes.ts runDataFixes (the IPO account re-home ledger)",
    run: async (_db, ctx) => {
      const ran = ctx.m.dataFixes.runDataFixes(ctx.t.sqlite);
      record(
        ctx,
        "runDataFixes",
        "applied",
        ran.map((f) => `${f.name}: applied ${f.applied}, rekeyed ${f.rekeyed}, collisions ${f.skippedCollisions}`).join("; ") || "no fix ran",
      );
    },
  },
  {
    name: "editChargeRate",
    needs: "a zerodha eq_delivery NSE rate row",
    drives: "POST /api/settings {type:'charge'} — the charge editor's own save",
    run: async (_db, ctx) => {
      const rate = ctx.t.db
        .select()
        .from(ctx.t.schema.chargeConfig)
        .all()
        .find((r) => r.broker === "zerodha" && r.segment === "eq_delivery" && r.exchange === "NSE" && r.plan === "default");
      if (!rate) return record(ctx, "editChargeRate", "skipped", "no zerodha eq_delivery NSE rate row");
      const res = await ctx.m.settingsRoute.POST(
        jsonReq("/api/settings", {
          type: "charge",
          id: rate.id,
          brokerageFlat: (rate.brokerageFlat ?? 0) + 7,
          brokeragePct: rate.brokeragePct,
          brokerageCap: rate.brokerageCap,
          brokerageFloor: rate.brokerageFloor,
          sttPct: rate.sttPct,
          exchangeTxnPct: rate.exchangeTxnPct,
          sebiPct: rate.sebiPct,
          stampPct: rate.stampPct,
          ipftPct: rate.ipftPct,
          gstPct: rate.gstPct,
          dpCharge: rate.dpCharge,
          mtfInterestAnnual: rate.mtfInterestAnnual,
        }),
      );
      const out = (await res.json()) as { ok?: boolean; message?: string };
      if (!out.ok) return record(ctx, "editChargeRate", "refused", `${res.status} ${out.message ?? ""}`);
      // A rate correction re-prices what is COMPUTED (the IPO book's exit
      // charges) and nothing that is STORED; no quantity moves.
      record(ctx, "editChargeRate", "applied", `zerodha eq_delivery NSE brokerage flat → ${(rate.brokerageFlat ?? 0) + 7}`);
    },
  },
  {
    // D1 (v4.4.0) — THE CAP IS A UNIT, so every R measured in it follows it
    // (owner ruling OQ1). The risk editor posts every `risk_config` row on each
    // save, so this op does the same and changes only the per-trade cap of the
    // SEGMENT rows; the route stamps `capScheme` and re-prices every `'cap'`
    // trade inside ONE transaction. Alternating between two figures so a second
    // call in one sequence is a real second edit, not a no-op.
    name: "editPerTradeCap",
    needs: "nothing — the risk editor always has its rows",
    drives: "POST /api/settings {type:'risk'} → repriceCapTrades (lib/queries/risk-cap.ts)",
    run: async (_db, ctx) => {
      const rows = ctx.t.db.select().from(ctx.t.schema.riskConfig).all();
      if (rows.length === 0) return record(ctx, "editPerTradeCap", "skipped", "no risk_config rows");
      const next = EDITED_PER_TRADE_CAPS[ctx.seq++ % EDITED_PER_TRADE_CAPS.length]!;
      selectAccount(ctx, ctx.ids.acctA); // the audit line is filed in a real book (invariant 9)
      const res = await ctx.m.settingsRoute.POST(
        jsonReq("/api/settings", {
          type: "risk",
          // Every stored value posted back, the way the editor posts them: a
          // field this body omits would be written NULL by the route.
          rows: rows.map((r) => ({
            id: r.id,
            perTradeMaxLoss: r.scope === "segment" ? next : r.perTradeMaxLoss,
            maxOpen: r.maxOpen,
            maxTradesDay: r.maxTradesDay,
            dailyLossStop: r.dailyLossStop,
            concentrationPct: r.concentrationPct,
            monthlyTargetBase: r.monthlyTargetBase,
            monthlyTargetStretch: r.monthlyTargetStretch,
          })),
        }),
      );
      const out = (await res.json()) as { ok?: boolean; message?: string };
      if (!out.ok) return record(ctx, "editPerTradeCap", "refused", `${res.status} ${out.message ?? ""}`);
      // A cap edit moves a UNIT, never a quantity and never money.
      record(ctx, "editPerTradeCap", "applied", `every segment cap → ${next}`);
    },
  },
  {
    name: "legacifyLatestEnvelope",
    needs: "a Trash envelope that carries `ipoRefs`",
    drives: "the 4.2.x Trash writer — the field did not exist, so it is DELETED, not emptied",
    run: async (_db, ctx) => {
      for (const s of ctx.m.trash.listTrashSnapshots()) {
        const p = path.join(ctx.m.trashDir, s.id, "snapshot.json");
        const env = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
        if (!Array.isArray(env.ipoRefs)) continue;
        delete env.ipoRefs;
        fs.writeFileSync(p, JSON.stringify(env));
        return record(ctx, "legacifyLatestEnvelope", "applied", `stripped ipoRefs from ${s.id}`);
      }
      record(ctx, "legacifyLatestEnvelope", "skipped", "no envelope carries ipoRefs");
    },
  },
  {
    name: "autoCloseImport",
    needs: "nothing — it imports its own lot first, then the sale that closes it",
    drives:
      "lib/import/commit.ts commitParsedFile with `{ autoClose: true }` (v4.5.0 W2a, dormant) — the FIFO applier: the lot row becomes the closed row and holds the sale's hash as an alias",
    run: async (_db, ctx) => {
      // Two separate files, which is the class the applier exists for: a sale
      // that closes a lot ALREADY in the book. The pair is flat, so the op
      // declares no quantity delta; on a re-run both files dedup and it writes
      // nothing, which keeps the op total in every ordering.
      const acc = ctx.ids.acctA;
      if (!accountExists(ctx, acc)) return record(ctx, "autoCloseImport", "skipped", "account A is gone");
      const sym = `ACSYM${ctx.seq}`;
      const file = (t: NormalizedTrade, name: string) =>
        ctx.m.commit.commitParsedFile(parsedFile([t]), name, null, acc, { autoClose: true });
      const buy = file(
        normalized({ tradingsymbol: sym, buyQty: 10, avgBuyPrice: 100, buyValue: 1000, buyDate: "2026-04-01" }),
        `autoclose-buy-${ctx.seq}`,
      );
      if (buy.added !== 1) return record(ctx, "autoCloseImport", "skipped", `the lot was already imported (${sym})`);
      const sale = file(
        normalized({ tradingsymbol: sym, sellQty: 10, avgSellPrice: 120, sellValue: 1200, sellDate: "2026-05-01" }),
        `autoclose-sell-${ctx.seq}`,
      );
      record(
        ctx,
        "autoCloseImport",
        "applied",
        `${sym}: ${sale.autoClose?.closedWhole ?? 0} closed whole, ${sale.added} rows added beside it`,
      );
    },
  },
  {
    name: "unCloseImport",
    needs: "an import auto-close in account A — i.e. `autoCloseImport` ran before this op",
    drives: "lib/import/commit.ts unCloseExecution (POST /api/trades/un-close) — v4.5.0 W3",
    run: async (_db, ctx) => {
      // The inverse of `autoCloseImport`, and the pair the harness exists to
      // sweep: the close merged one purchase and one sale into ONE row, and the
      // un-close states those same two legs as two rows. Flat either way, so the
      // op declares no quantity delta — and if it ever stopped being flat (a
      // slice deleted without its lot, a sale reinstated twice) I3 says so.
      // The execution is read through the product's own rule, never off
      // `dedup_hash`: a lot consumed WHOLE keeps its own identity and holds the
      // execution's as an alias.
      const acc = ctx.ids.acctA;
      if (!accountExists(ctx, acc)) return record(ctx, "unCloseImport", "skipped", "account A is gone");
      const piece = allTrades(ctx).find((r) => r.accountId === acc && ctx.m.lots.isAutoClosePiece(r));
      if (!piece) return record(ctx, "unCloseImport", "skipped", "nothing in account A was closed by an import");
      selectAccount(ctx, acc);
      const res = ctx.m.commit.unCloseExecution(acc, piece.broker, ctx.m.lots.executionHashOfPiece(piece));
      if (!res.ok) return record(ctx, "unCloseImport", "refused", res.message);
      // X1 I8: the sale is back as its own row beside the re-opened lot — declared.
      ctx.mayHoldSplit.add(pairKeyOf(piece.tradingsymbol));
      record(ctx, "unCloseImport", "applied", `${piece.tradingsymbol}: ${res.message}`);
    },
  },
  {
    name: "importOvernightShort",
    needs: "account A exists",
    drives: "lib/import/commit.ts commitParsedFile of a paired closed F&O short (v4.6.0 W6: side 'short', OVERNIGHT_SHORT_NOTE)",
    run: async (_db, ctx) => {
      const acc = ctx.ids.acctA;
      if (!accountExists(ctx, acc)) return record(ctx, "importOvernightShort", "skipped", "account A is gone");
      selectAccount(ctx, acc);
      const res = ctx.m.commit.commitParsedFile(parsedFile([overnightShort(SYM.ovn)]), "g2-seq-ovn.csv", null, acc);
      // A closed short is flat: no quantity delta, whether it was added or deduped.
      record(ctx, "importOvernightShort", "applied", `added ${res.added}, deduped ${res.skipped}`);
    },
  },
  {
    name: "legacyShortJoinReimport",
    needs: "account A exists",
    drives:
      "commitParsedFile of the PRE-W6 two-row shape (opening sale + open long), a post-W6 re-import (the per-leg refusal, R-6), " +
      "POST /api/data-quality/close-stale on the listed legacy pair (D5), then the re-import again (the join's alias)",
    run: async (_db, ctx) => {
      const acc = ctx.ids.acctA;
      if (!accountExists(ctx, acc)) return record(ctx, "legacyShortJoinReimport", "skipped", "account A is gone");
      selectAccount(ctx, acc);
      const q = QTY.ovn;
      const imp = (rows: NormalizedTrade[], f: string) => ctx.m.commit.commitParsedFile(parsedFile(rows), f, null, acc);
      // (a) what a pre-W6 import stored: two rows, each committed alone so the
      // declared delta is exact.
      const sale = imp([normalized({ tradingsymbol: SYM.legacy, productHint: null, exchangeHint: null, sellQty: q, avgSellPrice: 122, sellValue: 122 * q, sellDate: "2026-09-01", basisUnknown: true })], "g2-seq-legacy-sale.csv");
      bump(ctx, SYM.legacy, -q * sale.added);
      const buy = imp([normalized({ tradingsymbol: SYM.legacy, productHint: null, exchangeHint: null, buyQty: q, avgBuyPrice: 90, buyValue: 90 * q, buyDate: "2026-09-02" })], "g2-seq-legacy-buy.csv");
      bump(ctx, SYM.legacy, q * buy.added);
      // (c1) the same file through a post-W6 parser, BEFORE any join: flat, and
      // refused per leg — I1 counts the sale leg.
      const again = imp([overnightShort(SYM.legacy)], "g2-seq-legacy-w6.csv");
      // (b) the join Data Quality lists for it.
      const pair = ctx.m.dq.getStaleOpenPairs().find((p) => p.tradingsymbol === SYM.legacy && p.legacyShort && p.oneClick && !p.blocked);
      let joined = "no legacy pair listed";
      if (pair) {
        const res = await ctx.m.staleRoute.POST(
          jsonReq("/api/data-quality/close-stale", { lotId: pair.lotId, saleId: pair.saleId, exitDate: pair.saleDate }),
        );
        const body = (await res.json()) as { ok: boolean; message: string };
        joined = res.status === 200 ? `joined #${pair.saleId} into #${pair.lotId}` : `join refused ${res.status} ${body.message}`;
      }
      // (c2) and once more after the join — the alias the join recorded.
      const after = imp([overnightShort(SYM.legacy)], "g2-seq-legacy-w6.csv");
      record(ctx, "legacyShortJoinReimport", "applied", `pre-W6 rows +${sale.added}/+${buy.added}; W6 re-import +${again.added}; ${joined}; again +${after.added}`);
    },
  },
];

/**
 * The per-trade caps `editPerTradeCap` types into the risk editor, in turn.
 * Neither is the legacy seed literal (₹9,500) and neither divides any fixture
 * net evenly, so a stale denominator cannot coincide with the new one.
 */
export const EDITED_PER_TRADE_CAPS = [4000, 3000] as const;

/** The look-alike's name — an ISSUE's name, as /ipos' own field is labelled. */
export const LOOKALIKE_IPO_NAME = "Second G2 Sequence Issue Limited";
/** The stray record's name — ANOTHER issue entirely (re-check counted-once#0). */
export const STRAY_IPO_NAME = "Bee Industries Limited";
/** D4 (wave 2O): a record in B naming a holding in A — the CROSS-BOOK link. */
export const CROSS_BOOK_IPO_NAME = "G2 Cross Book Issue Limited";
/** D4: the record the SURVIVING copy of the duplicate carries. */
export const SURVIVOR_IPO_NAME = "G2 Survivor Issue Limited";
/** D4: the record naming the copy a merge DROPS, filed in the target's book. */
export const FOREIGN_IPO_NAME = "G2 Foreign Issue Limited";
/** D4: the symbol of the trade that takes the dropped duplicate's freed id. */
export const TAKEN_ID_SYMBOL = "GTAKEN";

// ─────────────────────────────────────────────────────────────────────────────
// v4.7.0 C6 — the pulls the VARIANTS below drive
// ─────────────────────────────────────────────────────────────────────────────

/** The pull day — fixed, because a snapshot pull's day is read off its file name (`snapshotDayOf`). */
export const C6_DAY = "2026-09-15";
/** The day BEFORE it — the R4' lot is opened by an OpenAlgo pull the previous session. */
export const C6_PREV_DAY = "2026-09-14";
export const C6_FILES = {
  fyers: `fyers-api-${C6_DAY}`,
  openalgo: `openalgo-fyers-${C6_DAY}`,
  openalgoPrev: `openalgo-fyers-${C6_PREV_DAY}`,
  angelone: `angelone-api-${C6_DAY}`,
} as const;
/** One NIFTY monthly option, as each Fyers path names it. */
export const C6_NIFTY = {
  /** Fyers' API symbol (§1a F-S1); the native pull stores `fyersTradingsymbol` of it. */
  fyersApi: "NSE:NIFTY26SEP25000CE",
  compact: "NIFTY26SEP25000CE",
  /** OpenAlgo-Fyers' canonical name (`canonicalOpenAlgoSymbol("NIFTY29SEP2625000CE", "NFO")`). */
  canonical: "OPT NIFTY 29 Sep 2026 25000 CE",
} as const;
export const C6_QTY = { nifty: 75, sbinMorning: 10, sbinEvening: 20 } as const;

/**
 * v4.8.0 X1 — one NIFTY WEEKLY option, as each Fyers path names it. A weekly
 * states its expiry DAY in both grammars, so the two names pair EXACTLY
 * (`pairLevel` "exact") — the class D2 heals; the monthly above (`C6_NIFTY`)
 * pairs at MONTH level only and is asked, never closed (owner ruling S6).
 */
export const X1_NIFTY_WEEKLY = {
  fyersApi: "NSE:NIFTY2692225000CE",
  compact: "NIFTY2692225000CE",
  canonical: "OPT NIFTY 22 Sep 2026 25000 CE",
} as const;
/** The native weekly sale quantities the X1 cases state (review §Harness). */
export const X1_QTY = { sale: 75, partial: 40, over: 100, grown: 150 } as const;

interface C6Pull {
  name: string;
  why: string;
  broker: NormalizedTrade["broker"];
  sourceId: string;
  fileName: string;
  /** In the route's `snapshotPull` set (Angel One today; fyers once C wires it; OpenAlgo since X1 — owner ruling S7). */
  snapshot: boolean;
  product: NormalizedTrade["productHint"];
  /** The symbol: a literal, or `fyers` → `fyersTradingsymbol(C6_NIFTY.fyersApi)`, `fyersWeekly` → the weekly's. */
  symbol: string | "fyers" | "fyersWeekly";
  trade: (tradingsymbol: string) => Partial<NormalizedTrade> & { tradingsymbol: string };
  mayReadShort?: boolean;
  /**
   * X1: the quantity delta the pull DECLARES when it commits (status 200). The
   * default is the row's own net when a row was inserted; a sale that was folded
   * INTO a held lot (added 0, closed 1) moved the book by its net just the same,
   * and a restatement superseded in place moved it by the difference. Stated
   * per pull, never inferred from the book.
   */
  delta?: (out: PullOutcome, trade: NormalizedTrade) => number;
  /** X1 I8: the pull's end state may hold the lot open beside its later sale (a superseded restatement). */
  mayHoldSplit?: (out: PullOutcome) => boolean;
}

const niftyBuy = (day: string) => (tradingsymbol: string) => ({
  tradingsymbol, exchangeHint: "NSE" as const, buyQty: C6_QTY.nifty, avgBuyPrice: 120, buyValue: 120 * C6_QTY.nifty, buyDate: day,
});
const niftySell = (qty: number) => (tradingsymbol: string) => ({
  tradingsymbol, exchangeHint: "NSE" as const, sellQty: qty, avgSellPrice: 140, sellValue: 140 * qty, sellDate: C6_DAY,
});
/** A committed pull moved the book by the row's own net, inserted or folded into a lot alike. */
const committedNet = (out: PullOutcome, trade: NormalizedTrade) => (out.status === 200 ? (trade.buyQty ?? 0) - (trade.sellQty ?? 0) : 0);

export const C6_PULLS: C6Pull[] = [
  {
    name: "pullAngelOneSbinIntraday",
    why: "R2 case 1, 11:00 — Angel One states SBIN bought 10 intraday",
    broker: "angelone", sourceId: "angelone-api", fileName: C6_FILES.angelone, snapshot: true, product: "intraday", symbol: "SBIN",
    trade: (s) => ({ tradingsymbol: s, buyQty: C6_QTY.sbinMorning, avgBuyPrice: 800, buyValue: 800 * C6_QTY.sbinMorning, buyDate: C6_DAY }),
  },
  {
    name: "pullAngelOneSbinDelivery",
    why: "R2 case 1, 15:00 — the broker converted it to delivery and the book now states 20 (W2G M1's own example)",
    broker: "angelone", sourceId: "angelone-api", fileName: C6_FILES.angelone, snapshot: true, product: "delivery", symbol: "SBIN",
    trade: (s) => ({ tradingsymbol: s, buyQty: C6_QTY.sbinEvening, avgBuyPrice: 800, buyValue: 800 * C6_QTY.sbinEvening, buyDate: C6_DAY }),
  },
  {
    name: "pullNativeFyersNifty",
    why: "a native Fyers pull (fyers-api-<day>, the compact name) of the NIFTY monthly bought today",
    broker: "fyers", sourceId: "fyers-api", fileName: C6_FILES.fyers, snapshot: true, product: null, symbol: "fyers",
    trade: niftyBuy(C6_DAY),
  },
  {
    name: "pullOpenAlgoFyersNifty",
    why: "OpenAlgo-Fyers (openalgo-fyers-<day>, the canonical name) of the same NIFTY monthly bought today",
    // X1 (owner ruling S7): OpenAlgo's day aggregate is in the snapshot set.
    broker: "fyers", sourceId: "openalgo-api", fileName: C6_FILES.openalgo, snapshot: true, product: null, symbol: C6_NIFTY.canonical,
    trade: niftyBuy(C6_DAY),
  },
  {
    name: "pullOpenAlgoFyersNiftyPrevDay",
    why: "R4' — OpenAlgo-Fyers opens the NIFTY monthly lot the session before",
    broker: "fyers", sourceId: "openalgo-api", fileName: C6_FILES.openalgoPrev, snapshot: true, product: null, symbol: C6_NIFTY.canonical,
    trade: niftyBuy(C6_PREV_DAY),
  },
  {
    name: "pullNativeFyersNiftySale",
    why: "R4' — the native pull states today's SALE of that lot under the compact MONTHLY name: month level, asked (S6)",
    broker: "fyers", sourceId: "fyers-api", fileName: C6_FILES.fyers, snapshot: true, product: null, symbol: "fyers",
    trade: niftySell(C6_QTY.nifty),
    mayReadShort: true,
  },
  // ── v4.8.0 X1 — the WEEKLY, which pairs exactly across the two grammars ──
  {
    name: "pullOpenAlgoFyersNiftyWeeklyPrevDay",
    why: "X1 — OpenAlgo-Fyers opens a NIFTY WEEKLY lot the session before (the dated grammar)",
    broker: "fyers", sourceId: "openalgo-api", fileName: C6_FILES.openalgoPrev, snapshot: true, product: null, symbol: X1_NIFTY_WEEKLY.canonical,
    trade: niftyBuy(C6_PREV_DAY),
  },
  {
    name: "pullOpenAlgoFyersNiftyWeekly",
    why: "X1 — OpenAlgo-Fyers opens the same weekly lot TODAY (PROBE-5b's first step)",
    broker: "fyers", sourceId: "openalgo-api", fileName: C6_FILES.openalgo, snapshot: true, product: null, symbol: X1_NIFTY_WEEKLY.canonical,
    trade: niftyBuy(C6_DAY),
  },
  {
    name: "pullOpenAlgoFyersNiftyWeeklyRepull",
    why: "X1 — OpenAlgo-Fyers pulled again today: the DAY AGGREGATE, bought 75 and sold 75 (PROBE-5a / 5b)",
    broker: "fyers", sourceId: "openalgo-api", fileName: C6_FILES.openalgo, snapshot: true, product: null, symbol: X1_NIFTY_WEEKLY.canonical,
    trade: (s) => ({
      tradingsymbol: s, exchangeHint: "NSE" as const,
      buyQty: C6_QTY.nifty, avgBuyPrice: 120, buyValue: 120 * C6_QTY.nifty, buyDate: C6_DAY,
      sellQty: C6_QTY.nifty, avgSellPrice: 140, sellValue: 140 * C6_QTY.nifty, sellDate: C6_DAY, grossPnl: 20 * C6_QTY.nifty,
    }),
    // Flat whatever happened: a round trip states no quantity. When it SUPERSEDES
    // the morning's buy of 75 in place (5a), the book loses that +75.
    delta: (out) => (out.status === 200 && out.preview.summary.supersededCount > 0 ? -C6_QTY.nifty : 0),
  },
  {
    name: "pullNativeFyersNiftyWeeklySale",
    why: "X1 — the native pull states today's SALE of the weekly under the compact name: EXACT, closes the lot",
    broker: "fyers", sourceId: "fyers-api", fileName: C6_FILES.fyers, snapshot: true, product: null, symbol: "fyersWeekly",
    trade: niftySell(X1_QTY.sale),
    delta: committedNet,
    mayReadShort: true,
  },
  {
    name: "pullNativeFyersNiftyWeeklySalePartial",
    why: "X1 — the native pull sells 40 of the 75: the lot is reduced, the slice stored under the lot's name",
    broker: "fyers", sourceId: "fyers-api", fileName: C6_FILES.fyers, snapshot: true, product: null, symbol: "fyersWeekly",
    trade: niftySell(X1_QTY.partial),
    delta: committedNet,
    mayReadShort: true,
  },
  {
    name: "pullNativeFyersNiftyWeeklySaleOver",
    why: "X1 — the native pull sells 100 against the 75: the lot closes, the remainder of 25 is the execution's own row",
    broker: "fyers", sourceId: "fyers-api", fileName: C6_FILES.fyers, snapshot: true, product: null, symbol: "fyersWeekly",
    trade: niftySell(X1_QTY.over),
    delta: committedNet,
    mayReadShort: true,
  },
  {
    name: "pullNativeFyersNiftyWeeklySaleGrown",
    why: "X1 — the same pull later the same day states 150 sold (PROBE-1 / PROBE-2a / PROBE-4): asked, or superseded in place",
    broker: "fyers", sourceId: "fyers-api", fileName: C6_FILES.fyers, snapshot: true, product: null, symbol: "fyersWeekly",
    trade: niftySell(X1_QTY.grown),
    // Superseding the earlier sale of 75 in place states 75 more sold; a plain insert states all 150.
    delta: (out) => (out.status !== 200 ? 0 : out.preview.summary.supersededCount > 0 ? -(X1_QTY.grown - X1_QTY.sale) : -X1_QTY.grown),
    mayReadShort: true,
    mayHoldSplit: (out) => out.status === 200 && out.preview.summary.supersededCount > 0,
  },
];

async function c6Symbol(p: C6Pull): Promise<string> {
  if (p.symbol !== "fyers" && p.symbol !== "fyersWeekly") return p.symbol;
  const { fyersTradingsymbol } = await import("@/lib/import/pull-symbols");
  return fyersTradingsymbol(p.symbol === "fyers" ? C6_NIFTY.fyersApi : X1_NIFTY_WEEKLY.fyersApi)!.tradingsymbol;
}

export interface PullOutcome {
  status: 200 | 409;
  reason: "committed" | "nothingNew" | "needsForce";
  preview: PreviewResult;
  added: number;
}
/** The last C6 pull's outcome, for the named cases to read (one scenario at a time). */
export const C6_LAST: { outcome: PullOutcome | null } = { outcome: null };

/**
 * The broker route's pull decision (`app/api/import/broker/route.ts`, the
 * `mode === "commit"` branch), driven against the REAL preview and commit with
 * the route's own options: `supersedeSnapshot` for a snapshot pull, `autoClose`
 * on (the manual pull's default). All rows already held → 409 `nothingNew`; a
 * RISKY cross-source collision → 409 `needsForce`; neither writes. Never forced.
 */
export function routePull(ctx: BookCtx, parsed: ParsedFile, fileName: string, snapshot: boolean, accountId: number): PullOutcome {
  const opts = { ...(snapshot ? { supersedeSnapshot: { fileName } } : {}), autoClose: true };
  const preview = ctx.m.commit.previewParsedFile(parsed, null, accountId, fileName, opts);
  if (preview.summary.total > 0 && preview.summary.newCount === 0 && preview.summary.supersededCount === 0) {
    return { status: 409, reason: "nothingNew", preview, added: 0 };
  }
  if (preview.crossSource?.risky) return { status: 409, reason: "needsForce", preview, added: 0 };
  const res = ctx.m.commit.commitParsedFile(parsed, fileName, null, accountId, opts);
  return { status: 200, reason: "committed", preview, added: res.added };
}

/**
 * FIXTURE VARIANTS (G-G2-1, wave 2M) — a shape a named scenario needs, which is
 * NOT an operation on the book.
 *
 * `runSequence` finds these by name exactly like an op, but the pair sweep
 * composes `OPS` only: a variation of the FIXTURE crossed with all seventeen
 * operations is thirty-four more scenarios asking nothing the single case does
 * not already ask, on a runner measured >15x slower than this machine. A
 * variant that turned out to compose interestingly belongs in `OPS` instead.
 */
export const VARIANTS: BookOp[] = [
  // v4.9.0 W2 (FE-01) — THE TICKET OPS. Variants, not OPS: each writes a ticket
  // the day before a seeded fill and lets the REAL matcher link it; the
  // lifecycle sequences that move the link are listed in the harness file.
  {
    name: "writeTicketOnDupA",
    needs: "A1's copy of the duplicate round trip is in the journal",
    drives: "lib/queries/trade-tickets.ts createTicket + runTicketMatcher",
    run: async (_db, ctx) => writeTicketOn(ctx, "writeTicketOnDupA", ctx.ids.dupA),
  },
  {
    name: "writeTicketOnDupB",
    needs: "A2's copy of the duplicate round trip is in the journal",
    drives: "lib/queries/trade-tickets.ts createTicket + runTicketMatcher",
    run: async (_db, ctx) => writeTicketOn(ctx, "writeTicketOnDupB", ctx.ids.dupB),
  },
  {
    name: "afterCommitSeam",
    needs: "nothing — what every import route calls after its commit",
    drives: "lib/import/after-commit.ts afterCommit (the ticket matcher; the harness's import ops call commit.ts directly)",
    run: async (_db, ctx) => {
      ctx.m.afterCommit.afterCommit({ accountId: null, source: "file-import", added: 1 });
      record(ctx, "afterCommitSeam", "applied", "matcher ran over every account");
    },
  },
  {
    // D1 / review S1 — THE MARK-ONLY SAVE. On /active the user pastes a price
    // with no stop: `app/api/positions/risk/route.ts` writes `riskAmount` back
    // on every save, and the version that stamped `'set'` unconditionally froze
    // THAT row in the old cap while every other cap row moved — two units
    // averaged into one Avg R. The row must still be `'cap'` afterwards, which
    // the pair with `editPerTradeCap` is what proves.
    //
    // A VARIANT and not an OP: its whole subject is what the NEXT cap edit does
    // to it, the pair the harness names explicitly, and seventeen more scenarios
    // asking nothing that pair does not ask cost the Windows runner (> 15x
    // slower on SQLite-file work) more than they are worth.
    name: "markPriceNoStop",
    needs: "the partly sold MTF row is in the journal",
    drives: "POST /api/positions/risk with ONLY a price — no stop in the request",
    run: async (_db, ctx) => {
      const row = tradeById(ctx, ctx.ids.mtfTrade);
      if (!row) return record(ctx, "markPriceNoStop", "skipped", "the MTF row is not in the journal");
      selectAccount(ctx, row.accountId);
      const res = await ctx.m.riskRoute.POST(jsonReq("/api/positions/risk", { tradeId: row.id, mtmPrice: 112 }));
      const out = (await res.json()) as { ok?: boolean; message?: string };
      if (!out.ok) return record(ctx, "markPriceNoStop", "refused", `${res.status} ${out.message ?? ""}`);
      record(ctx, "markPriceNoStop", "applied", `marked #${row.id} at 112 with no stop`);
    },
  },
  {
    // D1 / review S2 — THE EDIT DIALOG RE-POSTING THE CAP. The dialog prefills
    // the risk from the row and posts it on EVERY save, so a notes-only save
    // posts the cap figure back. A writer that reads any posted risk as the
    // user's choice turns that row into `'set'` at today's cap, and the next cap
    // edit leaves it behind (the stale denominator S2 names). Re-posting what
    // the row holds must leave a cap row following the cap.
    //
    // NOT asserted here: a dialog opened BEFORE a cap edit and saved after it
    // posts a figure that differs from both the stored value and today's cap —
    // by the D1 rule that IS a typed risk, and it is kept as `'set'`.
    name: "saveEditDialogRepostingTheCap",
    needs: "the Data Quality-joined lot is in the journal and follows the cap",
    drives: "lib/import/commit.ts updateManualTrade with the risk the dialog prefilled",
    run: async (_db, ctx) => {
      const lot = tradeById(ctx, ctx.ids.dqLot);
      if (!lot) return record(ctx, "saveEditDialogRepostingTheCap", "skipped", "the lot is not in the journal");
      if (lot.riskSource !== "cap") return record(ctx, "saveEditDialogRepostingTheCap", "skipped", `the lot is ${String(lot.riskSource)}, not a cap row`);
      selectAccount(ctx, lot.accountId);
      const res = ctx.m.commit.updateManualTrade(lot.id, { riskAmount: lot.riskAmount });
      if (!res.ok) return record(ctx, "saveEditDialogRepostingTheCap", "refused", res.message);
      record(ctx, "saveEditDialogRepostingTheCap", "applied", `re-posted ${String(lot.riskAmount)} on #${lot.id}`);
    },
  },
  {
    name: "addLookalikeIpoRecord",
    needs: "the fixture's own IPO record is still stored",
    drives: "a SECOND /ipos application in the same book, stating the same allotment — the raw row the fixture itself writes",
    run: async (_db, ctx) => {
      const stored = ctx.t.db.select().from(ctx.t.schema.ipos).all().find((r) => r.id === ctx.ids.ipoId);
      if (!stored) return record(ctx, "addLookalikeIpoRecord", "skipped", "the fixture's IPO record is gone");
      // Every fact the pairing reads is the fixture record's own, and the name
      // is a different ISSUE name: nothing in either row can tell the two
      // apart, which is precisely when a link must not be invented.
      const id = ctx.t.db
        .insert(ctx.t.schema.ipos)
        .values({
          accountId: stored.accountId,
          name: LOOKALIKE_IPO_NAME,
          broker: stored.broker,
          exchange: stored.exchange,
          appliedPrice: stored.appliedPrice,
          lotSize: stored.lotSize,
          lotsApplied: stored.lotsApplied,
          allotted: true,
          allottedQty: stored.allottedQty,
          listingPrice: stored.listingPrice,
          exitPrice: stored.exitPrice,
          appliedDate: stored.appliedDate,
          allotmentDate: stored.allotmentDate,
          listingDate: stored.listingDate,
          exitDate: stored.exitDate,
          tradeId: null,
        })
        .returning({ id: ctx.t.schema.ipos.id })
        .get()!.id;
      record(ctx, "addLookalikeIpoRecord", "applied", `a second unlinked exited record #${id} stating the same allotment`);
    },
  },
  {
    // D1 (fix wave 2N, re-check finding counted-once#0) — THE BEE SHAPE.
    //
    // A record of ANOTHER issue the user keeps in the same book, whose four
    // allotment facts happen to be the fixture holding's own: allotted with an
    // exit price, the same quantity, the same allotment day, the same exit day.
    // Two IPOs allotted on one day in the same lot size and both sold on listing
    // day is an ordinary retail pattern — and `ipos` carries no symbol or ISIN,
    // so nothing on this row can tell tier B it is a different scrip. Its own
    // sale must go on being counted once, before and after any restore.
    name: "addStrayExitedRecordOfAnotherScrip",
    needs: "the fixture's own IPO record is still stored",
    drives: "a second /ipos application in the same book, for a DIFFERENT issue",
    run: async (_db, ctx) => {
      const stored = ctx.t.db.select().from(ctx.t.schema.ipos).all().find((r) => r.id === ctx.ids.ipoId);
      if (!stored) return record(ctx, "addStrayExitedRecordOfAnotherScrip", "skipped", "the fixture's IPO record is gone");
      const id = ctx.t.db
        .insert(ctx.t.schema.ipos)
        .values({
          accountId: stored.accountId,
          name: STRAY_IPO_NAME,
          broker: stored.broker,
          exchange: stored.exchange,
          appliedPrice: stored.appliedPrice,
          lotSize: stored.lotSize,
          lotsApplied: stored.lotsApplied,
          allotted: true,
          allottedQty: stored.allottedQty,
          listingPrice: stored.listingPrice,
          // A different issue, a different exit price — the same allotment FACTS.
          exitPrice: (stored.exitPrice ?? 150) + 10,
          appliedDate: stored.appliedDate,
          allotmentDate: stored.allotmentDate,
          listingDate: stored.listingDate,
          exitDate: stored.exitDate,
          tradeId: null,
        })
        .returning({ id: ctx.t.schema.ipos.id })
        .get()!.id;
      record(ctx, "addStrayExitedRecordOfAnotherScrip", "applied", `a stray exited record #${id} of another issue, same allotment facts`);
    },
  },
  {
    // D4 (fix wave 2O, re-check finding identity#0) — THE CROSS-BOOK LINK.
    //
    // An `ipos` row in B naming a holding in A: the shape lib/queries/ipos.ts
    // :163-177 describes, which a Trash restore or an earlier merge leaves
    // behind. A PURGE of B snapshots this row into `accountRows.ipos` with its
    // `trade_id` intact, and A's holding is not in that envelope — so the replay
    // must keep the reference VERBATIM. Gating it on `landed` alone would cut a
    // live link, and an unlinked exited record beside the holding it names is
    // that sale counted twice.
    name: "addCrossBookIpoRecordInB",
    needs: "A1's copy of the duplicate round trip is in the journal",
    drives: "an /ipos record in B whose holding is in A — the raw row the fixture writes",
    run: async (_db, ctx) => {
      const holding = tradeById(ctx, ctx.ids.dupA);
      if (!holding) return record(ctx, "addCrossBookIpoRecordInB", "skipped", "A1's duplicate is not in the journal");
      const id = ctx.t.db
        .insert(ctx.t.schema.ipos)
        .values({
          accountId: ctx.ids.acctB,
          name: CROSS_BOOK_IPO_NAME,
          broker: "zerodha",
          exchange: "NSE",
          appliedPrice: 100,
          lotSize: QTY.dup,
          lotsApplied: 1,
          allotted: true,
          allottedQty: QTY.dup,
          listingPrice: 130,
          exitPrice: 150,
          appliedDate: "2026-02-10",
          allotmentDate: "2026-02-20",
          listingDate: "2026-02-24",
          exitDate: "2026-03-02",
          tradeId: holding.id,
        })
        .returning({ id: ctx.t.schema.ipos.id })
        .get()!.id;
      record(ctx, "addCrossBookIpoRecordInB", "applied", `record #${id} in account ${ctx.ids.acctB} names holding #${holding.id} in account ${ctx.ids.acctA}`);
    },
  },
  {
    // D4 — the pair that makes a merge SKIP a record rather than re-point it
    // (L7: one trade takes one IPO record). Both are filed in the TARGET's book:
    // the survivor's own record, and the record naming the copy the merge drops.
    // The second is the one D5 deletes into `accountRows.ipos`.
    name: "addDuplicateIpoRecordsInA",
    needs: "both copies of the duplicate round trip are in the journal",
    drives: "two /ipos records in A, one per copy of the duplicate — the raw rows the fixture writes",
    run: async (_db, ctx) => {
      const survivor = tradeById(ctx, ctx.ids.dupA);
      const dropped = tradeById(ctx, ctx.ids.dupB);
      if (!survivor || !dropped) return record(ctx, "addDuplicateIpoRecordsInA", "skipped", "one copy of the duplicate is gone");
      const insert = (name: string, tradeId: number) =>
        ctx.t.db
          .insert(ctx.t.schema.ipos)
          .values({
            accountId: ctx.ids.acctA,
            name,
            broker: "zerodha",
            exchange: "NSE",
            appliedPrice: 100,
            lotSize: QTY.dup,
            lotsApplied: 1,
            allotted: true,
            allottedQty: QTY.dup,
            listingPrice: 130,
            exitPrice: 150,
            appliedDate: "2026-02-10",
            allotmentDate: "2026-02-20",
            listingDate: "2026-02-24",
            exitDate: "2026-03-02",
            tradeId,
          })
          .returning({ id: ctx.t.schema.ipos.id })
          .get()!.id;
      const own = insert(SURVIVOR_IPO_NAME, survivor.id);
      const foreign = insert(FOREIGN_IPO_NAME, dropped.id);
      record(ctx, "addDuplicateIpoRecordsInA", "applied", `#${own} names the survivor #${survivor.id}, #${foreign} names the dropped copy #${dropped.id}`);
    },
  },
  {
    // D4 — the id the dropped duplicate held, taken by another closed trade.
    //
    // `trades.id` is AUTOINCREMENT, so an ordinary re-import never hands a freed
    // rowid back: the field shape is a snapshot restored against a database whose
    // rowids came from elsewhere (a backup from another machine, the desktop
    // template swap). Written explicitly, and FLAT (bought and sold), so it moves
    // no symbol's net quantity.
    name: "takeTheDroppedDuplicatesId",
    needs: "B's copy of the duplicate has left the journal",
    drives: "a raw INSERT with an explicit id — the state a restore then meets",
    run: async (_db, ctx) => {
      if (tradeById(ctx, ctx.ids.dupB)) return record(ctx, "takeTheDroppedDuplicatesId", "skipped", "that id is still B's duplicate");
      ctx.t.db
        .insert(ctx.t.schema.trades)
        .values(
          tradeRow({
            id: ctx.ids.dupB,
            accountId: ctx.ids.acctA,
            broker: "zerodha",
            bucket: "equity",
            segment: "eq_delivery",
            symbol: TAKEN_ID_SYMBOL,
            tradingsymbol: TAKEN_ID_SYMBOL,
            buyQty: QTY.dup,
            avgBuyPrice: 100,
            buyValue: QTY.dup * 100,
            buyDate: "2026-02-20",
            sellQty: QTY.dup,
            avgSellPrice: 150,
            sellValue: QTY.dup * 150,
            sellDate: "2026-03-02",
            grossPnl: QTY.dup * 50,
            chargesTotal: QTY.dup * 50 - DUP_NET,
            netPnl: DUP_NET,
            isOpen: false,
          }),
        )
        .run();
      record(ctx, "takeTheDroppedDuplicatesId", "applied", `#${ctx.ids.dupB} is now ${TAKEN_ID_SYMBOL} in account ${ctx.ids.acctA}`);
    },
  },
  {
    // D1 (fix wave 2N) — the user's own answer to the `ipo_record_link`
    // question. A restore no longer writes a tier-B pairing (the record carries
    // the ISSUE's name and `ipos` has no scrip fact, so it cannot prove it is
    // this holding's — counted-once#0), so what settles the book is the link the
    // user makes on /ipos. The moment they do, the allotment is counted once.
    name: "linkIpoRecordOnIpos",
    needs: "the fixture's IPO record is stored and its holding is in the journal",
    drives: "POST /api/ipos with a tradeId — the form's own link write",
    run: async (_db, ctx) => {
      const holding = tradeById(ctx, ctx.ids.ipoTrade);
      if (!holding) return record(ctx, "linkIpoRecordOnIpos", "skipped", "the IPO holding is gone");
      await postIpo(ctx, "linkIpoRecordOnIpos", { tradeId: ctx.ids.ipoTrade });
    },
  },
  /* ── v4.3.0 Signal book: the tombstone, across a backup restore ──────────── */
  {
    // The Signal book's ONE stateful sequence: a signal the user DELETED must
    // not come back. `rerunDataFixesAfterRestore` forgets every marker inside
    // the restore transaction and replays `signal-notes-backfill-v1`, and the
    // seeded notes this row carries are exactly what that fix reads — so with
    // SQL NULL as the cleared state the restore would hand the deletion back.
    // The tombstone `{"v":1}` is what the fix's IS NULL guard skips.
    name: "recordSignalTrade",
    needs: "nothing — it adds the option round trip the next two steps act on",
    drives: "lib/import/commit.ts commitManualTrade with `signalJson` (the Add form's Signal section)",
    run: async (_db, ctx) => {
      selectAccount(ctx, ctx.ids.acctA);
      const res = ctx.m.commit.commitManualTrade(
        {
          broker: "zerodha",
          tradingsymbol: SIGNAL_SYMBOL,
          isin: null,
          buyQty: 50,
          avgBuyPrice: 10,
          buyValue: 500,
          sellQty: 50,
          avgSellPrice: 16,
          sellValue: 800,
          closingPrice: null,
          grossPnl: 300,
          unrealisedPnl: 0,
          buyDate: "2026-09-02",
          sellDate: "2026-09-02",
          productHint: null,
          exchangeHint: null,
          sourceFile: "manual",
        } as never,
        { notes: SEEDED_SIGNAL_NOTES, setupTag: "CE BREAKOUT (RES)", signalJson: '{"v":1,"model":"S1","t1":13,"t2":16,"sl":7.5}' },
        ctx.ids.acctA,
      );
      if (!res.id) return record(ctx, "recordSignalTrade", "skipped", "the signal round trip is already in the journal");
      bump(ctx, SIGNAL_SYMBOL, 0); // bought and sold the same day: flat
      record(ctx, "recordSignalTrade", "applied", `#${res.id} carries a signal and the seeded notes`);
    },
  },
  {
    name: "clearRecordedSignal",
    needs: "the signal round trip is in the journal and carries a signal",
    drives: "lib/import/commit.ts updateManualTrade with `signalJson: null` — the Edit form's explicit clear",
    run: async (_db, ctx) => {
      const row = allTrades(ctx).find((r) => r.tradingsymbol === SIGNAL_SYMBOL);
      if (!row) return record(ctx, "clearRecordedSignal", "skipped", "no signal round trip is in the journal");
      selectAccount(ctx, row.accountId);
      const res = ctx.m.commit.updateManualTrade(row.id, { signalJson: null });
      if (!res.ok) return record(ctx, "clearRecordedSignal", "refused", res.message);
      record(ctx, "clearRecordedSignal", "applied", `#${row.id} now stores ${row.signalJson === null ? "nothing" : "a tombstone"}`);
    },
  },
  {
    name: "backupDumpAndRestore",
    needs: "nothing — it dumps the whole database and restores that dump over itself",
    drives: "lib/backup.ts dumpDatabase + restoreDatabase (which reruns every data fix, invariant 10)",
    run: async (_db, ctx) => {
      const dump = ctx.m.backup.dumpDatabase(false);
      const res = ctx.m.backup.restoreDatabase(dump);
      record(ctx, "backupDumpAndRestore", res.ok ? "applied" : "refused", res.message);
    },
  },
  legacyGroupReimport(
    "legacyPartialReimport",
    SYM.legacyPartial,
    "a PARTLY covered overnight short: sold 100 on 01 Sep, bought back 60 on 02 Sep",
    // Pre-W6 pairing: opening sale 100 + open long 60.
    [
      { sellQty: 100, avgSellPrice: 122, sellValue: 12200, sellDate: "2026-09-01", basisUnknown: true },
      { buyQty: 60, avgBuyPrice: 90, buyValue: 5400, buyDate: "2026-09-02" },
    ],
    // Post-W6 pairing of the same file: closed short 60 + opening sale 40.
    [
      {
        sellQty: 60, avgSellPrice: 122, sellValue: 7320, sellDate: "2026-09-01",
        buyQty: 60, avgBuyPrice: 90, buyValue: 5400, buyDate: "2026-09-02",
        grossPnl: 1920, side: "short", importNotes: [OVERNIGHT_SHORT_NOTE],
      },
      { sellQty: 40, avgSellPrice: 122, sellValue: 4880, sellDate: "2026-09-01", basisUnknown: true, side: "short" },
    ],
  ),
  legacyGroupReimport(
    "legacyTwoSellsReimport",
    SYM.legacyTwoSells,
    "a MULTI-LOT overnight short: sold 50 on 01 Sep and 50 on 02 Sep, bought 130 on 03 Sep",
    // Pre-W6 pairing: two opening sales + open long 130.
    [
      { sellQty: 50, avgSellPrice: 122, sellValue: 6100, sellDate: "2026-09-01", basisUnknown: true },
      { sellQty: 50, avgSellPrice: 124, sellValue: 6200, sellDate: "2026-09-02", basisUnknown: true },
      { buyQty: 130, avgBuyPrice: 90, buyValue: 11700, buyDate: "2026-09-03" },
    ],
    // Post-W6 pairing, with the fills a tradebook carries: closed short 100 + open long 30.
    [
      {
        sellQty: 100, avgSellPrice: 123, sellValue: 12300, sellDate: "2026-09-01",
        buyQty: 100, avgBuyPrice: 90, buyValue: 9000, buyDate: "2026-09-03",
        grossPnl: 3300, side: "short", importNotes: [OVERNIGHT_SHORT_NOTE],
        executions: [
          { side: "sell", qty: 50, price: 122, date: "2026-09-01" },
          { side: "sell", qty: 50, price: 124, date: "2026-09-02" },
          { side: "buy", qty: 100, price: 90, date: "2026-09-03" },
        ],
      },
      { buyQty: 30, avgBuyPrice: 90, buyValue: 2700, buyDate: "2026-09-03", side: "long", executions: [{ side: "buy", qty: 30, price: 90, date: "2026-09-03" }] },
    ],
  ),
  // ── v4.7.0 C2 — the Edge Clinic's experiments in the book's sequences ──────
  //
  // VARIANTS, not OPS: an experiment needs a GRADED cell (n ≥ 20 R-bearing
  // trades), which the fixture book does not have, so every op below first
  // needs `seedClinicCell`. Crossing them with all of OPS would be ~60 more
  // pair scenarios asking nothing the curated sequences in
  // tests/harness-book-sequences.test.ts do not.
  {
    name: "seedClinicCell",
    needs: "nothing — it seeds its own rows",
    drives: "a graded Edge Clinic cell in BOTH books: 25 closed 'cap' round trips exiting before today + 20 exiting tomorrow, re-priced by repriceCapTrades",
    run: async (_db, ctx) => {
      // Seam D2: an experiment started today counts trades exiting AFTER today — the 20 "experiment" rows close tomorrow.
      const todayIst = (await import("@/lib/domain/trading-day")).todayIstIso();
      const today = new Date(Date.parse(`${todayIst}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      // net = R × the cap the resolver states today, so the seeded R is exact and a later cap edit rescales it.
      const cap = ctx.m.limits.resolvePerTradeCap(ctx.m.riskCap.readCapRows(ctx.t.sqlite), "active", "eq_intraday");
      if (cap == null || !(cap > 0)) return record(ctx, "seedClinicCell", "skipped", "no per-trade cap is stated");
      const ids: number[] = [];
      for (const acct of [ctx.ids.acctA, ctx.ids.acctB]) {
        for (let i = 0; i < 45; i++) {
          const day = i < 25 ? new Date(Date.UTC(2025, 0, 2 + i)).toISOString().slice(0, 10) : today;
          const r = CLINIC_R[i % CLINIC_R.length];
          const row = ctx.t.db
            .insert(ctx.t.schema.trades)
            .values({
              accountId: acct, broker: "dhan", bucket: "active", segment: "eq_intraday", instrumentType: "equity", exchange: "NSE",
              symbol: CLINIC_SYMBOL, tradingsymbol: CLINIC_SYMBOL, buyQty: 10, avgBuyPrice: 100, buyValue: 1000,
              sellQty: 10, avgSellPrice: 100 + (r * cap) / 10, sellValue: 1000 + r * cap, buyDate: day, sellDate: day, side: "long",
              grossPnl: r * cap, chargesTotal: 0, netPnl: r * cap, isOpen: false, setupTag: CLINIC_SETUP,
              riskAmount: cap, riskSource: "cap", rMultiple: r, dedupHash: `g2-clinic-${acct}-${ctx.seq}-${i}`,
            })
            .returning({ id: ctx.t.schema.trades.id })
            .get()!;
          ids.push(row.id);
        }
      }
      ctx.seq += 1;
      // The stored risk of a 'cap' row is ALWAYS today's resolved cap (I7) — let the product say what that is.
      ctx.m.riskCap.repriceCapTrades(ctx.t.sqlite, { ids });
      record(ctx, "seedClinicCell", "applied", `${ids.length} closed '${CLINIC_SETUP}' round trips across both books`);
    },
  },
  ...(["A", "B"] as const).map((which): BookOp => ({
    name: `startExperimentIn${which}`,
    needs: "a graded cell (`seedClinicCell`) — refused otherwise",
    drives: "lib/queries/edge-clinic.ts computeClinic → startExperiment (POST /api/edge-clinic/experiments), in that book",
    run: async (_db, ctx) => {
      const acct = which === "A" ? ctx.ids.acctA : ctx.ids.acctB;
      if (!accountExists(ctx, acct)) return record(ctx, `startExperimentIn${which}`, "skipped", `account ${acct} is gone`);
      selectAccount(ctx, acct);
      await ctx.m.edgeClinic.computeClinic();
      const res = ctx.m.edgeClinic.startExperiment(CLINIC_CELL);
      if (!res.ok) return record(ctx, `startExperimentIn${which}`, "refused", `${res.status} ${res.message}`);
      record(ctx, `startExperimentIn${which}`, "applied", `experiment #${res.experiment.id} on ${CLINIC_CELL} in account ${acct}`);
    },
  })),
  // v4.7.0 C6 (builder B1) — NATIVE read-only pulls through the cross-source
  // check (design review R1/R2/R4', guard additions). VARIANTS, not OPS: each
  // case below is a named sequence about the pull's identity, and the pair sweep
  // crossed with seven pull shapes would be ~300 more scenarios on a runner
  // measured > 15x slower, asking nothing those sequences do not.
  ...C6_PULLS.map((p): BookOp => ({
    name: p.name,
    needs: "account A exists",
    drives: `the broker route's pull decision (routePull: previewParsedFile → 409 nothingNew / needsForce → commitParsedFile) — ${p.why}`,
    run: async (_db, ctx) => {
      const acc = ctx.ids.acctA;
      if (!accountExists(ctx, acc)) return record(ctx, p.name, "skipped", "account A is gone");
      selectAccount(ctx, acc);
      const trade = normalized({ broker: p.broker, productHint: p.product, ...p.trade(await c6Symbol(p)) });
      const out = routePull(ctx, { sourceId: p.sourceId, broker: p.broker, format: "api", trades: [trade], warnings: [] }, p.fileName, p.snapshot, acc);
      C6_LAST.outcome = out;
      // The delta the pull DECLARES (X1): its own rule, else the row's net per inserted row.
      bump(ctx, trade.tradingsymbol, p.delta ? p.delta(out, trade) : ((trade.buyQty ?? 0) - (trade.sellQty ?? 0)) * out.added);
      // R4' (design §5): a pull that sells a lot another source's NAME opened may leave a
      // row under its own name — a remainder, a sale no lot took. Declared, never inferred.
      if (p.mayReadShort && out.status === 200 && (out.added > 0 || out.preview.summary.supersededCount > 0)) ctx.mayReadShort.add(trade.tradingsymbol);
      if (p.mayHoldSplit?.(out)) ctx.mayHoldSplit.add(pairKeyOf(trade.tradingsymbol));
      if (out.status === 409) return record(ctx, p.name, "refused", `409 ${out.reason}`);
      record(ctx, p.name, "applied", `${trade.tradingsymbol}: added ${out.added} to ${p.fileName}${out.preview.summary.supersededCount ? `, superseded ${out.preview.summary.supersededCount}` : ""}`);
    },
  })),
  {
    // v4.8.0 X1 — the un-close of the weekly's cross-name close (design seq 6, PROBE-4's second step).
    name: "unCloseNativeWeeklySale",
    needs: "a lot in account A that an import closed (the OpenAlgo weekly lot sold through the native pull)",
    drives: "lib/import/commit.ts unCloseExecution — the sale back as ITS file stated it (D4 b: own name, own file, own batch)",
    run: async (_db, ctx) => {
      const acc = ctx.ids.acctA;
      if (!accountExists(ctx, acc)) return record(ctx, "unCloseNativeWeeklySale", "skipped", "account A is gone");
      const piece = allTrades(ctx).find((r) => r.accountId === acc && r.broker === "fyers" && ctx.m.lots.isAutoClosePiece(r));
      if (!piece) return record(ctx, "unCloseNativeWeeklySale", "skipped", "no Fyers lot was closed by an import");
      selectAccount(ctx, acc);
      const res = ctx.m.commit.unCloseExecution(acc, piece.broker, ctx.m.lots.executionHashOfPiece(piece));
      if (!res.ok) return record(ctx, "unCloseNativeWeeklySale", "refused", res.message);
      // Flat either way (the close merged two legs; the un-close states them as two rows).
      // The sale is back as its own row under ITS name: declared short under that raw name, and the split declared.
      ctx.mayReadShort.add(X1_NIFTY_WEEKLY.compact);
      ctx.mayHoldSplit.add(pairKeyOf(piece.tradingsymbol));
      record(ctx, "unCloseNativeWeeklySale", "applied", `${piece.tradingsymbol}: ${res.message}`);
    },
  },
  {
    // v4.8.0 X1 — PROBE-2a's second step: the older buy arrives from a FILE after the sale.
    name: "importFileFyersNiftyWeeklyLot",
    needs: "account A exists",
    drives: "lib/import/commit.ts commitParsedFile of a Fyers tradebook stating the weekly lot bought the previous session (auto-close on, no snapshot identity)",
    run: async (_db, ctx) => {
      const acc = ctx.ids.acctA;
      if (!accountExists(ctx, acc)) return record(ctx, "importFileFyersNiftyWeeklyLot", "skipped", "account A is gone");
      selectAccount(ctx, acc);
      const trade = normalized({ broker: "fyers", productHint: null, ...niftyBuy(C6_PREV_DAY)(X1_NIFTY_WEEKLY.compact) });
      const res = ctx.m.commit.commitParsedFile(
        { sourceId: "fyers-tradebook", broker: "fyers", format: "tradebook", trades: [trade], warnings: [] },
        "fyers-tradebook-prev.csv", null, acc, { autoClose: true },
      );
      // A sale already in the book is dated AFTER this buy, so the buy cannot be its cover
      // (R4: a lot opened after the sale never closes it) — the buy lands open beside the
      // earlier sale and Data Quality lists the pair (design seq 3). Declared for I8.
      bump(ctx, trade.tradingsymbol, C6_QTY.nifty * res.added);
      if (res.added > 0) ctx.mayHoldSplit.add(pairKeyOf(trade.tradingsymbol));
      record(ctx, "importFileFyersNiftyWeeklyLot", "applied", `${trade.tradingsymbol}: added ${res.added}, closed ${res.autoClose?.closedWhole ?? 0}`);
    },
  },
  {
    name: "deleteNativeFyersPull",
    needs: "a native Fyers pull's rows in account A",
    drives: "lib/queries/delete.ts deleteTradesByIds on every row of the pull's file (the /trades delete → Trash)",
    run: async (_db, ctx) => {
      const rows = allTrades(ctx).filter((r) => r.accountId === ctx.ids.acctA && r.sourceFile === C6_FILES.fyers);
      if (rows.length === 0) return record(ctx, "deleteNativeFyersPull", "skipped", "no native Fyers pull is in the journal");
      selectAccount(ctx, ctx.ids.acctA);
      const res = ctx.m.del.deleteTradesByIds(rows.map((r) => r.id), "G2 harness: the native Fyers pull", "harness");
      if (!res.ok) return record(ctx, "deleteNativeFyersPull", "refused", res.message);
      for (const r of rows) bump(ctx, r.tradingsymbol, -netOf(r));
      record(ctx, "deleteNativeFyersPull", "applied", `deleted ${rows.map((r) => `#${r.id}`).join(", ")}`);
    },
  },
];

/** v4.7.0 C2 — the seeded Clinic cell (VARIANTS `seedClinicCell`). R on a 0.2 grid: exact at two decimals after any cap halving. */
export const CLINIC_SYMBOL = "G2CLINIC";
export const CLINIC_SETUP = "g2-clinic";
export const CLINIC_CELL = `eq_intraday|setup:${CLINIC_SETUP}`;
const CLINIC_R = [1.2, -0.6, 0.8, -1, 0.4, 2, -0.8];

/**
 * Fix wave (finding 1) — the pre-W6 rows of an overnight short a per-leg check
 * cannot see, then the SAME file through a post-W6 parser. Each pre-W6 row is
 * committed alone so the declared quantity delta is exact; the post-W6 file is
 * one commit, as a parser hands it over. The group rule must refuse ALL of it.
 */
function legacyGroupReimport(
  name: string,
  sym: string,
  what: string,
  preW6: Partial<NormalizedTrade>[],
  postW6: Partial<NormalizedTrade>[],
): BookOp {
  return {
    name,
    needs: "account A exists",
    drives: `commitParsedFile of the PRE-W6 rows of ${what}, then the post-W6 pairing of the same file (the group refusal, fix wave finding 1)`,
    run: async (_db, ctx) => {
      const acc = ctx.ids.acctA;
      if (!accountExists(ctx, acc)) return record(ctx, name, "skipped", "account A is gone");
      selectAccount(ctx, acc);
      const base = { tradingsymbol: sym, productHint: null, exchangeHint: null } as const;
      const added = preW6.map((o, i) => {
        const res = ctx.m.commit.commitParsedFile(parsedFile([normalized({ ...base, ...o })]), `g2-seq-${name}-pre-${i}.csv`, null, acc);
        bump(ctx, sym, ((o.buyQty ?? 0) - (o.sellQty ?? 0)) * res.added);
        return res.added;
      });
      // The pre-W6 book of the partial shape nets short: that IS the file's statement (a sale larger than its cover).
      ctx.mayReadShort.add(sym);
      const preview = ctx.m.commit.previewParsedFile(parsedFile(postW6.map((o) => normalized({ ...base, ...o }))), null, acc);
      const again = ctx.m.commit.commitParsedFile(parsedFile(postW6.map((o) => normalized({ ...base, ...o }))), `g2-seq-${name}-w6.csv`, null, acc);
      record(
        ctx,
        name,
        "applied",
        `pre-W6 rows +${added.join("/+")}; W6 preview dup ${preview.summary.dupCount}/${preview.summary.total}; W6 re-import +${again.added}, refused ${again.skipped}`,
      );
    },
  };
}

/** The Signal book variants' own contract — flat, so it states no quantity. */
export const SIGNAL_SYMBOL = "OPT GSIG 25 Sep 2026 100 CE";
/** The four lines `scripts/seed-options-account.ts` writes, which the fix reads. */
export const SEEDED_SIGNAL_NOTES = [
  "Options strategy log #7 · TIER 1",
  "Spot 100.5 · S/R zone 98 - 102 · Day H/L 16.5/8.25",
  "T1 13 · T2 16 · SL 7.5 · Exit: TARGET 2 HIT (60.00%)",
  "ΔOI -2.10% (unwind) · Volume 1200",
].join("\n");

/** The stored IPO, edited through its own route with one field changed. */
async function postIpo(ctx: BookCtx, opName: string, change: Record<string, unknown>): Promise<void> {
  const stored = ctx.t.db.select().from(ctx.t.schema.ipos).all().find((r) => r.id === ctx.ids.ipoId);
  if (!stored) return record(ctx, opName, "skipped", "the IPO record is gone");
  selectAccount(ctx, stored.accountId);
  const body = {
    id: stored.id,
    name: stored.name,
    broker: stored.broker,
    exchange: stored.exchange,
    board: stored.board,
    category: stored.category,
    discountPerShare: stored.discountPerShare,
    appliedPrice: stored.appliedPrice,
    lotSize: stored.lotSize,
    lotsApplied: stored.lotsApplied,
    allotted: stored.allotted,
    allottedQty: stored.allottedQty,
    listingPrice: stored.listingPrice,
    exitPrice: stored.exitPrice,
    appliedDate: stored.appliedDate,
    allotmentDate: stored.allotmentDate,
    listingDate: stored.listingDate,
    exitDate: stored.exitDate,
    notes: stored.notes,
    ...change,
  };
  const res = await ctx.m.ipoRoute.POST(jsonReq("/api/ipos", body));
  const out = (await res.json()) as { ok?: boolean; message?: string };
  if (res.status !== 200) return record(ctx, opName, "refused", `${res.status} ${out.message ?? ""}`);
  record(ctx, opName, "applied", JSON.stringify(change));
}

/**
 * Pairs the table refuses to run, with the reason. The bar is high on purpose:
 * every op is total, so almost every ordering IS runnable and a `skipped`
 * second op is itself worth asserting (it must refuse cleanly, not throw and
 * not half-write). Only an ordering that can never reach its own precondition
 * — and therefore tests nothing that its mirror does not already test — is
 * listed here.
 */
export const INCOMPATIBLE: { first: string; second: string; why: string }[] = OPS.filter(
  (o) => o.name !== "mergeAccountBIntoA" && o.name !== "purgeAccountB" && o.name !== "restoreSourceAccount",
).map((o) => ({
  first: "restoreSourceAccount",
  second: o.name,
  why: "no account envelope can exist before a merge or a purge has run, so `restoreSourceAccount` first is a guaranteed skip and the pair is the second op alone",
}));

export const isIncompatible = (first: string, second: string) =>
  INCOMPATIBLE.some((x) => x.first === first && x.second === second);

// ─────────────────────────────────────────────────────────────────────────────
// (c) checkInvariants
// ─────────────────────────────────────────────────────────────────────────────

export interface Violation {
  code: "I1" | "I2" | "I3" | "I4" | "I5" | "I6" | "I7" | "I8" | "I9";
  detail: string;
}

/**
 * The `account_id = 0` count, one PREPARED statement per table, resolved once
 * per file. Re-preparing thirteen statements inside a check that runs twice per
 * scenario and 500 times per file was measurable; the statements outlive the
 * template copies because `DELETE`/`INSERT` do not change the schema.
 */
let zeroAccountStatements: { table: string; stmt: { get: () => unknown } }[] | null = null;
function zeroAccountCounters(ctx: BookCtx) {
  if (zeroAccountStatements) return zeroAccountStatements;
  const names = (ctx.t.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
    .map((x) => x.name)
    .filter((n) => !/_fts($|_)/.test(n));
  zeroAccountStatements = names
    .filter((n) => (ctx.t.sqlite.pragma(`table_info("${n}")`) as { name: string }[]).some((c) => c.name === "account_id"))
    .map((table) => ({ table, stmt: ctx.t.sqlite.prepare(`SELECT count(*) AS n FROM "${table}" WHERE account_id = 0`) }));
  return zeroAccountStatements;
}

let moneyStatement: { all: () => Record<string, unknown>[] } | null = null;
const MONEY_COLUMNS = ["buy_value_paise", "sell_value_paise", "gross_pnl_paise", "charges_total_paise", "net_pnl_paise"];
const LEVEL_COLUMNS = ["buy_qty", "sell_qty", "avg_buy_price", "avg_sell_price"];
function moneyReader(ctx: BookCtx) {
  moneyStatement ??= ctx.t.sqlite.prepare(`SELECT id, ${[...MONEY_COLUMNS, ...LEVEL_COLUMNS].join(", ")} FROM trades`) as unknown as {
    all: () => Record<string, unknown>[];
  };
  return moneyStatement;
}

/** The AIS FY totals as `/api/ais` states them for the view now selected. */
async function aisTotals(ctx: BookCtx): Promise<{ sale: number; purchase: number }> {
  const res = await ctx.m.aisRoute.POST(jsonReq("/api/ais", { text: "nothing to parse" }));
  const { recon } = (await res.json()) as {
    recon: { fyTotals: { fy: string; kind: string; journal: number | null }[] };
  };
  let sale = 0;
  let purchase = 0;
  for (const f of recon.fyTotals) {
    if (f.kind === "sale") sale += f.journal ?? 0;
    else if (f.kind === "purchase") purchase += f.journal ?? 0;
  }
  return { sale: r2(sale), purchase: r2(purchase) };
}

/**
 * Every invariant, over the whole database, after ONE op.
 *
 * Returns the violations rather than asserting, so the harness can name the
 * sequence that produced them and so a case that is RED ON HEAD can be pinned
 * with `it.fails` and its code rather than silently weakened.
 */
export async function checkInvariants(db: BookDb, ctx: BookCtx): Promise<Violation[]> {
  const out: Violation[] = [];
  const add = (code: Violation["code"], detail: string) => out.push({ code, detail });
  const rows = allTrades(ctx);
  const selectedBefore =
    ctx.t.db.select().from(ctx.t.schema.settings).all()[0]?.selectedAccountId ?? ctx.ids.acctA;

  // ── I1 RECOVERABLE ────────────────────────────────────────────────────────
  // Every identity the fixture created is still SOMEWHERE — the journal or a
  // Trash envelope — and is never stated twice in the journal. "Stated" is the
  // product's own `heldIdentityHashes`: a row's own hash, plus the
  // `dedup-alias:` hashes it HOLDS (V1 — an alias whose closing leg no longer
  // holds quantity says nothing), so a joined lot and the sale it consumed are
  // ONE statement of one sale, not two.
  const held = new Map<string, number[]>();
  for (const r of rows) {
    for (const h of ctx.m.lots.heldIdentityHashes(r)) held.set(h, [...(held.get(h) ?? []), r.id]);
  }
  const inTrash = new Set<string>();
  for (const s of ctx.m.trash.listTrashSnapshots()) {
    for (const r of readEnvelope(ctx, s.id).trades) if (r.dedupHash) inTrash.add(r.dedupHash);
  }
  const fixtureIdentities: [string, string][] = [
    [ctx.ids.dqSaleHash, "the Data Quality sale"],
    [ctx.ids.dqBuyHash, "the Data Quality lot"],
    [ctx.ids.ipoHash, "the IPO-linked holding"],
    [ctx.ids.mtfHash, "the partly sold MTF row"],
  ];
  for (const [hash, label] of fixtureIdentities) {
    const ids = held.get(hash) ?? [];
    if (ids.length > 1) add("I1", `${label} (${hash}) is stated ${ids.length} times in the journal: #${ids.join(", #")}`);
    if (ids.length === 0 && !inTrash.has(hash)) add("I1", `${label} (${hash}) is in neither the journal nor any Trash envelope`);
  }
  // The duplicate is ONE hash carried by TWO books on purpose: it may be held
  // once per account, never twice inside one.
  const dupPerAccount = new Map<number, number>();
  for (const r of rows) {
    if (!ctx.m.lots.heldIdentityHashes(r).includes(ctx.ids.dupHash)) continue;
    dupPerAccount.set(r.accountId, (dupPerAccount.get(r.accountId) ?? 0) + 1);
  }
  for (const [acc, n] of dupPerAccount) {
    if (n > 1) add("I1", `the duplicate round trip is stated ${n} times inside account ${acc}`);
  }
  if (dupPerAccount.size === 0 && !inTrash.has(ctx.ids.dupHash)) {
    add("I1", `the duplicate round trip (${ctx.ids.dupHash}) is in neither book nor any Trash envelope`);
  }
  // v4.6.0 W6 — each overnight short's SALE is stated once per book: a post-W6
  // re-import of a pre-W6 pair must not add the sale a second time (R-6), before
  // or after the join. And a flat row that states a short reads short.
  for (const sym of [SYM.ovn, SYM.legacy]) {
    const perAccount = new Map<number, number>();
    for (const r of rows) if (r.tradingsymbol === sym && r.sellQty > 0) perAccount.set(r.accountId, (perAccount.get(r.accountId) ?? 0) + 1);
    for (const [acc, n] of perAccount) if (n > 1) add("I1", `${sym}: the overnight short's sale is stated ${n} times inside account ${acc}`);
    for (const r of rows) {
      if (r.tradingsymbol === sym && r.buyQty === r.sellQty && r.buyQty > 0 && ctx.m.lots.readsLong(r)) add("I1", `${sym} #${r.id}: a closed overnight short reads LONG`);
    }
  }
  // Fix wave (finding 1): a partly covered or multi-lot legacy short — the file's
  // sale AND purchase are each stated once per book, by QUANTITY (the pre-W6
  // book legitimately holds two sale rows for the two-sells shape).
  for (const [sym, st] of Object.entries(LEGACY_GROUP_STATEMENT)) {
    const per = new Map<number, { sold: number; bought: number }>();
    for (const r of rows) {
      if (r.tradingsymbol !== sym) continue;
      const p = per.get(r.accountId) ?? { sold: 0, bought: 0 };
      per.set(r.accountId, { sold: r2(p.sold + r.sellQty), bought: r2(p.bought + r.buyQty) });
    }
    for (const [acc, p] of per) {
      if (p.sold > st.sold) add("I1", `${sym}: account ${acc} states ${p.sold} sold, the file sold ${st.sold} — the sale is counted twice`);
      if (p.bought > st.bought) add("I1", `${sym}: account ${acc} states ${p.bought} bought, the file bought ${st.bought} — the purchase is counted twice`);
    }
  }

  // ── I3 BOOK-EQUALS-STATEMENT ──────────────────────────────────────────────
  // Per symbol across every book, the net quantity equals what the statement
  // said adjusted by the deltas the ops declared; and inside a book no symbol
  // may read SHORT when the fixture never sold one short (the phantom the merge
  // used to leave behind).
  // v4.8.0 X1 (review §Harness): the statement SUM is keyed through `pairKeyOf`
  // — after an OpenAlgo lot is sold through a native pull the −75 lives under
  // the lot's name and the op declared it under the sale's; both are one
  // contract. LEGITIMATE here and ONLY here: the phantom-short check below and
  // `mayReadShort` stay on the RAW name, because a split book (+75 under one
  // name, −75 under the other) nets to zero under the key — which IS the defect.
  const byKey = new Map<string, number>();
  const byAccountSymbol = new Map<string, number>();
  for (const r of rows) {
    const key = pairKeyOf(r.tradingsymbol);
    byKey.set(key, r2((byKey.get(key) ?? 0) + netOf(r)));
    const k = `${r.accountId}:${r.tradingsymbol}`;
    byAccountSymbol.set(k, r2((byAccountSymbol.get(k) ?? 0) + netOf(r)));
  }
  const expectedByKey = new Map<string, { expected: number; names: string[] }>();
  for (const [symbol, expected] of Object.entries(ctx.expectedQty)) {
    const key = pairKeyOf(symbol);
    const e = expectedByKey.get(key) ?? { expected: 0, names: [] };
    e.expected = r2(e.expected + expected);
    e.names.push(symbol);
    expectedByKey.set(key, e);
  }
  for (const [key, { expected, names }] of expectedByKey) {
    const actual = byKey.get(key) ?? 0;
    if (r2(actual) !== r2(expected)) add("I3", `${names.join(" / ")}: the journal holds ${actual}, the statement says ${expected}`);
  }
  for (const [k, qty] of byAccountSymbol) {
    if (qty >= 0) continue;
    if (ctx.mayReadShort.has(k.split(":")[1]!)) continue;
    add("I3", `${k} reads SHORT ${qty} — a phantom leg with no purchase beside it`);
  }

  // ── I8 NO UNDECLARED SPLIT (v4.8.0 X1) ───────────────────────────────────
  // No open single-sided lot sits beside a LATER opposite single-sided row at
  // pairLevel EXACT in one account, broker, segment and exchange, unless the op
  // declared it (`mayHoldSplit`). A sale of a held lot that lands as its own
  // row — whatever name either source wrote — is the class X1 fixed; a lot
  // whose closing trade is stored beside it is otherwise exactly what Data
  // Quality lists, and only an un-close, a superseded restatement or a restore
  // may leave it that way on purpose. A row with an unknown basis (an opening
  // sell) is not a lot (`openLotOf`), and neither is a staged one.
  {
    const single = (r: (typeof rows)[number]) => (r.buyQty > 0 && r.sellQty === 0) || (r.sellQty > 0 && r.buyQty === 0);
    const lotsOpen = rows.filter((r) => r.isOpen && !r.staged && r.acquisition !== "unknown" && r.accountId > 0 && single(r));
    for (const lot of lotsOpen) {
      const long = lot.buyQty > 0;
      const lotDate = long ? lot.buyDate : lot.sellDate;
      if (!lotDate) continue;
      if (ctx.mayHoldSplit.has(pairKeyOf(lot.tradingsymbol))) continue;
      for (const s of rows) {
        if (s.id === lot.id || !s.isOpen || s.accountId !== lot.accountId || s.broker !== lot.broker || s.segment !== lot.segment || s.exchange !== lot.exchange) continue;
        const opposite = long ? s.sellQty > 0 && s.buyQty === 0 : s.buyQty > 0 && s.sellQty === 0;
        if (!opposite) continue;
        const sDate = long ? s.sellDate : s.buyDate;
        if (!sDate || sDate < lotDate) continue;
        if (pairLevel(lot.tradingsymbol, s.tradingsymbol, sDate) !== "exact") continue;
        add("I8", `account ${lot.accountId}: open ${long ? "long" : "short"} #${lot.id} (${lot.tradingsymbol}, ${lotDate}) sits beside its later ${long ? "sale" : "cover"} #${s.id} (${s.tradingsymbol}, ${sDate}) — one contract stored as two open rows`);
      }
    }
  }

  // ── I4 NO-ACCOUNT-0 ───────────────────────────────────────────────────────
  // 0 is a view, not a place (invariant 9).
  for (const { table, stmt } of zeroAccountCounters(ctx)) {
    const n = (stmt.get() as { n: number }).n;
    if (n > 0) add("I4", `${table} holds ${n} row(s) in account 0`);
  }

  // ── I5 PARENT-EQUALS-LEGS ─────────────────────────────────────────────────
  // Invariant 5, read through the product's own collapse.
  const legs = ctx.t.db.select().from(ctx.t.schema.tradeLegs).all();
  if (legs.length > 0) {
    const byTrade = new Map<number, typeof legs>();
    for (const l of legs) byTrade.set(l.tradeId, [...(byTrade.get(l.tradeId) ?? []), l]);
    for (const [tradeId, ls] of byTrade) {
      const parent = rows.find((r) => r.id === tradeId);
      if (!parent) {
        add("I5", `trade_legs hold ${ls.length} leg(s) for trade #${tradeId}, which is not in the journal`);
        continue;
      }
      const direction = ctx.m.lots.readsLong(parent) ? "long" : "short";
      const agg = ctx.m.staged.parentAggregate(
        ls.map((l) => ({ id: l.id, kind: l.kind as "entry" | "exit", seq: l.seq, tradeDate: l.tradeDate, qty: l.qty, price: l.price })),
        direction,
      );
      if (r2(agg.buyQty) !== r2(parent.buyQty) || r2(agg.sellQty) !== r2(parent.sellQty)) {
        add(
          "I5",
          `#${tradeId} (${direction}) states ${parent.buyQty}/${parent.sellQty} but its ${ls.length} legs collapse to ${agg.buyQty}/${agg.sellQty}`,
        );
      }
    }
  }

  // ── I6 NO-NAN ─────────────────────────────────────────────────────────────
  // Read RAW (integer paise), so a NULL written into a money column that must
  // be stated is seen before `moneyPaise` turns it into a 0 at the boundary.
  for (const r of moneyReader(ctx).all()) {
    for (const col of [...MONEY_COLUMNS, ...LEVEL_COLUMNS]) {
      const v = r[col];
      if (typeof v !== "number" || !Number.isFinite(v)) add("I6", `trades #${r.id}.${col} is ${JSON.stringify(v)}`);
    }
  }

  // ── I7 CAP ROWS FOLLOW THE CAP ────────────────────────────────────────────
  // v4.4.0 D1, owner ruling OQ1: a per-trade cap is a UNIT, so after EVERY
  // operation each row that states it follows the cap holds the cap its OWN
  // bucket/segment resolves to now, and an R computed from it by the writers'
  // one formula (`capR`). Charges stay frozen on a rate edit because they are
  // money; a cap-R is not money. A staged position's R is frozen at its first
  // entry (invariant 4) and a `'frozen'` row is never re-priced at all, so
  // those rows must come back byte-identical.
  {
    const caps = ctx.m.riskCap.readCapRows(ctx.t.sqlite);
    for (const r of rows) {
      if (r.staged || r.riskSource === "frozen") {
        const sig = JSON.stringify([r.riskAmount, r.rMultiple, r.riskSource]);
        const first = ctx.frozenRisk.get(r.id);
        if (first === undefined) ctx.frozenRisk.set(r.id, sig);
        else if (first !== sig) add("I7", `#${r.id} is ${r.staged ? "staged" : "'frozen'"} and its risk moved: ${first} → ${sig}`);
        continue;
      }
      if (r.riskSource !== "cap") continue;
      const cap = ctx.m.limits.resolvePerTradeCap(caps, r.bucket, r.segment);
      if ((r.riskAmount ?? null) !== (cap ?? null)) {
        add("I7", `#${r.id} (${r.bucket}/${r.segment}) follows the cap but holds ${String(r.riskAmount)}, the resolver says ${String(cap)}`);
        continue;
      }
      const expected = ctx.m.riskCap.capR(r.netPnl, cap);
      if ((r.rMultiple ?? null) !== (expected ?? null)) {
        add("I7", `#${r.id} states R ${String(r.rMultiple)}, but ${r.netPnl} ÷ ${String(cap)} is ${String(expected)}`);
      }
    }
  }

  // ── I2 COUNTED-ONCE ───────────────────────────────────────────────────────
  // Capital, the tax base and the AIS sale side must agree with each other, in
  // EVERY view, about the one economic sale each row states.
  //
  // v4.5.0 wave TP — TWO SCOPES, NOT ONE. Capital stays ACCOUNT-scoped
  // (invariant 8), while the tax base and the AIS reconciliation are now
  // PERSON-scoped (lib/queries/tax-scope.ts, owner ruling T1). This fixture's
  // two books are ONE person (`seedSequenceBook`), so the person IS the whole
  // journal and the identity below is sharper than the old one rather than
  // looser: the person's realised total must equal the ALL-ACCOUNTS capital
  // total when read in EVERY view — a tax base that silently narrowed to the
  // selected book, or widened past the person, parts company here.
  const views = [ctx.ids.acctA, ctx.ids.acctB, 0].filter((id, i, a) => a.indexOf(id) === i);
  const per: Record<number, { capital: number; tax: number; sale: number; purchase: number }> = {};
  for (const view of views) {
    if (view > 0 && !accountExists(ctx, view)) continue;
    selectAccount(ctx, view);
    const cap = ctx.m.capital.getCapitalSummary();
    const base = ctx.m.taxItr.getTaxBase();
    const taxTotal = r2(base.cgTrades.reduce((s, t) => s + t.netPnl, 0));
    const ais = await aisTotals(ctx);
    per[view] = { capital: r2(cap.totalRealised), tax: taxTotal, sale: ais.sale, purchase: ais.purchase };
    // (b) the ONE economic sale rule, stated where everything is visible. The
    //     link is read off the `ipos` row itself: `IpoComputed` deliberately
    //     carries only the link FACTS the form needs, never the trade id.
    if (view === 0) {
      const linkOf = new Map(ctx.t.db.select().from(ctx.t.schema.ipos).all().map((r) => [r.id, r.tradeId ?? null]));
      const closedIds = new Set(base.closedTrades.map((x) => x.id));
      for (const ipo of ctx.m.ipoQ.getIposComputed().rows.filter((r) => r.realised)) {
        const link = linkOf.get(ipo.id) ?? null;
        const own = base.exitedIpos.some((r) => r.id === ipo.id);
        const throughTrade = link != null && closedIds.has(link);
        if (own && throughTrade) {
          add("I2", `IPO #${ipo.id} (${ipo.name}) is realised BOTH on its own row and through holding #${link}`);
        }
        if (!own && !throughTrade) {
          add("I2", `IPO #${ipo.id} (${ipo.name}) is realised nowhere: its own row is excluded and holding #${String(link)} is not counted`);
        }
      }
      // The fixture's own allotment, read the other way round: while its holding
      // is CLOSED in the book and the record also realises its own exit, one
      // sale is stated twice whatever the link column says.
      const holding = rows.find((r) => r.id === ctx.ids.ipoTrade && !r.isOpen);
      const stored = ctx.t.db.select().from(ctx.t.schema.ipos).all().find((r) => r.id === ctx.ids.ipoId);
      if (holding && stored && base.exitedIpos.some((r) => r.id === stored.id)) {
        add("I2", `the allotment is stated twice: holding #${holding.id} is closed in the book and IPO #${stored.id} realises its own exit`);
      }
    }
  }
  // (a) two modules, one realised total — the PERSON's. Both books are one tax
  //     person, so whichever view the selector names, the tax base must state
  //     exactly what the capital summary states for the whole journal.
  const wholeBook = per[0]?.capital;
  if (wholeBook != null) {
    for (const view of views) {
      if (!per[view]) continue;
      if (per[view].tax !== wholeBook) {
        add("I2", `account ${view}: the tax base realises ${per[view].tax}, the one tax person's whole book ${wholeBook}`);
      }
    }
  }
  // (c) capital is ACCOUNT-scoped, so the aggregate view is the sum of the two
  //     books — a double count shows up HERE and nowhere on screen (the wave-2L
  //     counted-once finding). The person-scoped figures (the tax base and both
  //     AIS sides) are NOT summed: they are one person's, so they must be
  //     IDENTICAL in every view, which is the stronger statement of the same
  //     property — a view that saw a sale twice would differ from its siblings.
  if (per[0] && per[ctx.ids.acctA] && per[ctx.ids.acctB]) {
    const sum = r2(per[ctx.ids.acctA].capital + per[ctx.ids.acctB].capital);
    if (r2(per[0].capital) !== sum) {
      add("I2", `All accounts states capital ${per[0].capital}, its two books state ${per[ctx.ids.acctA].capital} + ${per[ctx.ids.acctB].capital} = ${sum}`);
    }
    for (const key of ["tax", "sale", "purchase"] as const) {
      for (const view of [ctx.ids.acctA, ctx.ids.acctB]) {
        if (r2(per[view][key]) !== r2(per[0][key])) {
          add("I2", `the tax person's ${key} is ${per[view][key]} in account ${view} but ${per[0][key]} in All accounts — one person, one figure`);
        }
      }
    }
  }

  // ── I9 TICKET LINKS (v4.9.0 W2, FE-01) ────────────────────────────────────
  // A ticket names at most one trade, that trade is IN the journal, in the
  // ticket's OWN account, no trade is named by two tickets, and a ticket a
  // `writeTicket*` op linked still names a trade of the identity it was written
  // for (a merge re-point lands on the survivor of the SAME hash). No FK backs
  // any of this: every lifecycle site handles the link by hand.
  {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const holder = new Map<number, number>();
    for (const k of ctx.t.db.select().from(ctx.t.schema.tradeTickets).all()) {
      if (!(k.accountId > 0)) add("I9", `ticket #${k.id} is filed in account ${k.accountId} — 0 is a view, not a place`);
      if (k.matchedTradeId == null) continue;
      const tr = byId.get(k.matchedTradeId);
      if (!tr) {
        add("I9", `ticket #${k.id} names trade #${k.matchedTradeId}, which is not in the journal (a dangling link)`);
        continue;
      }
      if (tr.accountId !== k.accountId) add("I9", `ticket #${k.id} (account ${k.accountId}) names trade #${tr.id} in account ${tr.accountId}`);
      const other = holder.get(tr.id);
      if (other != null) add("I9", `trade #${tr.id} is named by two tickets, #${other} and #${k.id}`);
      holder.set(tr.id, k.id);
      const h = ctx.ticketHash?.get(k.id);
      if (h != null && tr.dedupHash !== h) add("I9", `ticket #${k.id} was written for identity ${h} and now names #${tr.id} (${tr.dedupHash})`);
    }
  }

  selectAccount(ctx, selectedBefore);
  return out;
}

/** A violation list, as a failure message names it. */
export const describeViolations = (v: Violation[]) => v.map((x) => `${x.code} ${x.detail}`);
