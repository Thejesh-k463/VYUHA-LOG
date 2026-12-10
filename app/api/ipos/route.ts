import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { accounts, ipos, trades } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import {
  hasSyncChargesNote,
  linkedSyncFor,
  syncOwnsClose,
  syncWouldWrite,
  tradePatchFromIpo,
  withoutSyncChargesNote,
  withSyncChargesNote,
  type IpoLinkInput,
  type LinkedSync,
} from "@/lib/analytics/ipo-link";
import { ipoChargeFactsOf, ipoHoldingCharges, isPriceableExitDate, type IpoInput } from "@/lib/analytics/ipo";
import { dayOf, normalizeDate, todayIstIso } from "@/lib/domain/trading-day";
import type { ChargeBreakdown } from "@/lib/engine/types";
import { loadRatesMap } from "@/lib/engine/rates-db";
import { resolvePlan } from "@/lib/engine/rates";
import { getSelectedAccountId, getWriteAccountId } from "@/lib/queries/accounts";
import { planAccountOf } from "@/lib/queries/broker-plan";
import { sellChargerFor } from "@/lib/queries/ipos";
import { hasLadder } from "@/lib/queries/staged";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";

const num = (v: unknown): number => {
  const x = Number(String(v ?? "").trim());
  return Number.isFinite(x) ? x : 0;
};
const numOrNull = (v: unknown): number | null => {
  const s = String(v ?? "").trim();
  if (s === "") return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : null;
};
const strOrNull = (v: unknown): string | null => {
  const s = String(v ?? "").trim();
  return s === "" ? null : s;
};

function revalidate() {
  for (const p of ["/ipos", "/settings", "/", "/trades", "/arjuns-eye", "/reports/performance"]) {
    revalidatePath(p);
  }
}

/**
 * D2 (v4.3.0 wave 2N) — the ISO day a stored or typed value states, or the value
 * itself when it states none.
 *
 * `values` stores each typed day as `normalizeDate(raw) ?? raw` (wave 2M), so a
 * legacy day-first '20-02-2026' written before that wave is compared against the
 * '2026-02-20' this save stores — and the two differ on `acquisitionDate`, which
 * made a notes-only save of a laddered link 409 STAGED and of a sold holding 409
 * "has a sale recorded in Trades" (ipo#0, the exact no-way-out L3 removed). ONE
 * fold, applied to BOTH sides, so a pure re-normalisation is no change at all.
 *
 * D4 / D8 (wave 2P): the fold is `dayOf` (lib/domain/trading-day), shared with
 * `sellLegIsIpoExit` and the trade editor, and a BLANK folds to null on both
 * sides. The private copy here handed '' back as '', so a stored '' / ' ' exit
 * date beside the null the form sends read as a different sale and a notes-only
 * save was a 409 "sale recorded in Trades" — the L3 no-way-out class again.
 */

/**
 * Push the IPO's numbers onto the holding it is linked to.
 *
 * Once linked, the IPO record is the SOURCE OF TRUTH for the two facts an
 * allotment-derived holding is missing: what it cost, and what it is worth.
 * Keeping them in one place is the whole point — a second copy would drift.
 *
 * Deliberately narrow: basis, mark and provenance, and (Z2, wave 2H) the charges of
 * an exit the IPO prices. Notes, tags, the journal entry and the setup all belong to
 * the trade and are never overwritten from here.
 */
function linkInput(values: Record<string, unknown>): IpoLinkInput {
  const exitDate = (values.exitDate ?? null) as string | null;
  return {
    appliedPrice: Number(values.appliedPrice) || 0,
    discountPerShare: Number(values.discountPerShare) || 0,
    allottedQty: Number(values.allottedQty) || 0,
    allotted: Boolean(values.allotted),
    listingPrice: (values.listingPrice ?? null) as number | null,
    exitPrice: (values.exitPrice ?? null) as number | null,
    allotmentDate: dayOf(values.allotmentDate as string | null),
    listingDate: dayOf(values.listingDate as string | null),
    exitDate: dayOf(exitDate),
    // Computed on the RAW value, BEFORE the fold above: a date the row never held
    // readably cannot be the date the sync wrote (Y2), and the fold must not take
    // that allowance away from the very rows it exists for.
    exitDateWasReadable: !((exitDate ?? "").trim() !== "" && !isPriceableExitDate((exitDate ?? "").trim())),
  };
}
function linkPatch(values: Record<string, unknown>) {
  return tradePatchFromIpo(linkInput(values));
}

/**
 * X1 (v4.3.0 wave 2H seam fix 5): may this save write to the linked holding? A holding
 * with a sale recorded in Trades that is not the IPO's own exit is never recomputed
 * from the IPO (lib/analytics/ipo-link.ts linkedSyncFor): a save that changes nothing
 * the sync writes leaves it alone, any other save is refused. `stored` is the IPO as
 * stored while the save keeps its link; null for a create or a new link.
 */
function linkedSync(tradeId: number, accountId: number, stored: Record<string, unknown> | null, values: Record<string, unknown>): LinkedSync {
  const trade = db
    .select({ sellQty: trades.sellQty, avgSellPrice: trades.avgSellPrice, sellDate: trades.sellDate })
    .from(trades)
    .where(inAccount(tradeId, accountId))
    .get();
  return linkedSyncFor({ stored: stored ? linkInput(stored) : null, next: linkInput(values), trade: trade ?? null });
}

/**
 * IPO-ACCOUNT (v4.3.0 wave 2I): every `trades` read and the UPDATE below are
 * scoped to the IPO's OWN account. An IPO and the holding it became belong to
 * one account's book (invariant 8) — a link pointing outside it (a record
 * written before this fix, when the insert defaulted every IPO to account 1, or
 * a restore) is inert rather than a cross-account write: the read finds no row
 * and `syncLinkedTrade` writes nothing. `getIposComputed`'s LEFT JOIN carries
 * the same condition, so such a row reads as not linked.
 */
const inAccount = (tradeId: number, accountId: number) => and(eq(trades.id, tradeId), eq(trades.accountId, accountId));

/** The account's name, for a refusal that says WHICH books it is talking about. */
const accountName = (id: number) =>
  db.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, id)).get()?.name ?? `account ${id}`;

/**
 * A holding the IPO may not rewrite: it carries `trade_legs` (or is staged), so
 * the sync — which sets quantity, basis and dates from the allotment with no leg
 * read and no leg write — would leave the parent no longer the sum of its ladder
 * (invariant 5). Refused for a new link, and for any save that would write to it.
 */
function holdingIsStaged(tradeId: number, accountId: number): boolean {
  const row = db.select({ staged: trades.staged }).from(trades).where(inAccount(tradeId, accountId)).get();
  if (!row) return false; // not this account's row: nothing is written to it at all
  // D5 (wave 2P): the ONE leg-count predicate (`hasLadder`, lib/queries/staged).
  return hasLadder(row, tradeId);
}
/**
 * L3 (v4.3.0 wave 2L): the refusal no longer names UNLINKING as the way out.
 *
 * Wave 2I refused every save of an IPO linked to a laddered holding — a notes-only
 * save included — and told the user to unlink it. The form sends no `tradeId` at all,
 * so that was unreachable there; and where it was reachable it re-created the double
 * count wave 2H's counted-once rule exists to prevent (measured on one 10-share
 * allotment: total realised 497.94 → 995.88, cgTrades 1 → 2, silently). A save that
 * writes nothing to the holding is now saved (see `syncWouldWrite`), and what is left
 * to refuse is a save that WOULD rewrite the parent — which belongs on the ladder in
 * Trades, where every other fill of that position is already recorded.
 */
const refuseStagedHolding = (writesToIt = false) =>
  NextResponse.json(
    {
      ok: false,
      code: "STAGED",
      message:
        "That holding is a staged position built from more than one fill. An IPO record would rewrite its parent row from the allotment and leave the ladder unsummed, so its quantity, prices and exits are booked on its own ladder in Trades. " +
        (writesToIt
          ? "Record this change on that ladder. Nothing was saved."
          : "Nothing was saved."),
    },
    { status: 409 },
  );
const refuseOtherAccount = (tradeAccountId: number, ipoAccountId: number) =>
  NextResponse.json(
    {
      ok: false,
      message:
        `That holding is in “${accountName(tradeAccountId)}” and this IPO is in “${accountName(ipoAccountId)}”. ` +
        "An IPO and the holding it became belong to one account's book. Nothing was saved.",
    },
    { status: 409 },
  );

/**
 * The account a holding is in, or null when there is no such row. Used only to
 * refuse a LINK the request is making across the boundary, naming both books —
 * a silent "not linked" would look like the link had been saved.
 */
const accountOfTrade = (tradeId: number) =>
  db.select({ accountId: trades.accountId }).from(trades).where(eq(trades.id, tradeId)).get()?.accountId ?? null;
const refuseHoldingSold = () =>
  NextResponse.json(
    { ok: false, message: "The linked holding has a sale recorded in Trades. Change its quantity or prices there, or remove the sale first. Nothing was saved." },
    { status: 409 },
  );

/**
 * H5 (v4.3.0 wave 2H): would syncLinkedTrade write this save's exit date onto the
 * linked trade as a NEW sell date? True when the patch closes the holding and the
 * trade is still open or carries a different sell date. A trade an earlier save
 * already closed on the same date gets that same date back and writes nothing new.
 */
function syncWritesSellDate(tradeId: number, accountId: number, values: Record<string, unknown>): boolean {
  const patch = linkPatch(values);
  if (!patch?.sellDate) return false;
  const row = db.select({ isOpen: trades.isOpen, sellDate: trades.sellDate }).from(trades).where(inAccount(tradeId, accountId)).get();
  if (!row) return false; // syncLinkedTrade writes nothing to a trade that is not there
  // D13 (v4.3.0 wave 2O) — the two sides are compared as the DAYS they state, the
  // fold `sellLegIsIpoExit` now makes. A 4.2.x row holds the same day-first string
  // in BOTH columns ('20-02-2026'), and `linkInput` hands this patch the ISO day:
  // byte for byte that reads as a NEW sell date, so an exit-PRICE correction that
  // the pairing had just stopped refusing (409) was refused here instead (400),
  // over a day the holding already carries. A REAL change of day is still a new
  // write, and an unreadable stored value still compares to itself.
  return row.isOpen || dayOf(row.sellDate) !== dayOf(patch.sellDate);
}

/**
 * S4 (v4.3.0 wave 2H seam): would syncLinkedTrade CLOSE the linked trade, as a new
 * write, on an exit date that is empty or unreadable? The form opens an unreadable
 * stored date as a blank input and sends '', so H5's check above never saw it:
 * measured before, 200 and the holding closed with sell_date NULL, which the tax
 * base files in the current financial year. A trade already closed on that same
 * date gets the same values back and writes nothing new, so it is not refused.
 */
function syncClosesUndated(tradeId: number, accountId: number, values: Record<string, unknown>): boolean {
  const patch = linkPatch(values);
  if (!patch || patch.isOpen) return false;
  if (patch.sellDate != null && isPriceableExitDate(patch.sellDate)) return false;
  const row = db.select({ isOpen: trades.isOpen, sellDate: trades.sellDate }).from(trades).where(inAccount(tradeId, accountId)).get();
  if (!row) return false; // syncLinkedTrade writes nothing to a trade that is not there
  return row.isOpen || row.sellDate !== patch.sellDate;
}
const refuseUndatedClose = () =>
  NextResponse.json(
    { ok: false, message: "An exit needs a readable exit date — enter the date the shares were sold." },
    { status: 400 },
  );

/**
 * Z2 (v4.3.0 wave 2H): the IPO's own computed exit charges for these values, exactly as
 * /ipos prices the saved row (getIposComputed: computeIpo over sellChargerFor, which reads
 * charge_config at the exit date — invariant 3). Null when the exit is not priced (no exit,
 * an unreadable date) or charge_config has no row to price it from; the caller then keeps
 * the trade's own charges rather than write a 0 it does not know (invariant 6).
 */
function ipoExitCharges(values: Record<string, unknown>, accountId: number): ChargeBreakdown | number | null {
  try {
    const input = { id: 0, ...values } as IpoInput;
    // D4 (wave 2N): the SAME pure helper `computeIpo` prices the listing through
    // and the trade editor re-prices an `acquisition:'ipo'` holding through, fed
    // the record's own facts — so the sync, the page and the editor can never
    // state three different bills for one sale.
    const facts = ipoChargeFactsOf(input);
    if (!facts) return null;
    // Wave U — the SAME plan /ipos prices the saved row on (getIposComputed),
    // resolved from the IPO's own account against the IPO's own broker, so the
    // sync and the page cannot state two bills for one sale.
    const ratesMap = loadRatesMap();
    const plan = resolvePlan(planAccountOf(accountId), input.broker, input.exitDate || todayIstIso(), ratesMap);
    return ipoHoldingCharges(facts, sellChargerFor(input.broker, input.exchange, input.exitDate ?? null, ratesMap, plan));
  } catch {
    return null;
  }
}
/** The eight heads the IPO model prices. */
const HEADS = ["brokerage", "sttCtt", "exchangeTxn", "sebi", "stampDuty", "ipft", "gst", "dpCharges"] as const;
/**
 * The two it prices NEITHER of, so the sync never writes them (wave 2I). An
 * allotment is not brokered on margin and holds no pledge, so any figure in
 * these columns is the holding's own record of money that really moved — Z2
 * zeroed ₹100 of accrued MTF interest on a holding it closed. They are preserved
 * verbatim and carried into the total the row states, so the heads still sum to
 * `chargesTotal`.
 */
const KEPT_HEADS = ["mtfInterest", "pledgeCharges"] as const;
const headsOf = (b: ChargeBreakdown | null) => Object.fromEntries(HEADS.map((k) => [k, b ? b[k] : 0])) as Record<(typeof HEADS)[number], number>;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The ten charge columns of a holding, as stored (rupees at the paisa), and whose they are. */
type ChargeColumns = Record<(typeof HEADS)[number] | (typeof KEPT_HEADS)[number], number> & {
  chargesTotal: number;
  importNotes: string | null;
};

/**
 * J4 (v4.3.0 wave 2J), rebuilt in L3 (wave 2L): are the charges this holding states the
 * ones the SYNC ITSELF wrote?
 *
 * Only then may they be recomputed for a new exit. A figure the user stated (a contract
 * note's brokerage, an imported total) is never rewritten, even on a close the sync owns
 * — that is owner ruling F1, and it is why ownership of the close is not enough on its own.
 *
 * L3: proved by the MARKER the sync writes beside them (`IPO_SYNC_CHARGES_NOTE`), the
 * repo's provenance pattern — never by re-pricing the stored exit against the live rate
 * card. That recomputation stopped agreeing the moment `charge_config` was corrected
 * (invariant 3 makes it the only rate source, and the charge editor writes it), so
 * ownership was lost for good and the charges froze at the old bill while price, gross
 * and net followed the new exit: a ₹5,000 sale carrying a ₹1,500 sale's ₹2.06, ₹71.69 of
 * net too high in capital, the tax base and the ITR export, with /ipos reading one figure
 * and the Trades row another.
 *
 * A holding synced BEFORE this build carries no marker: it also carried no charges (the
 * sync wrote none until wave 2H), so `statesNoCharges` admits it and nothing is stranded.
 */
function syncWroteCharges(row: ChargeColumns): boolean {
  return hasSyncChargesNote(row.importNotes);
}

/**
 * L3 (v4.3.0 wave 2L): would this save RE-OPEN a close the sync does NOT own?
 *
 * Clearing an IPO's exit takes the sale off the linked holding and zeroes the eight
 * heads the IPO prices. That is right for a close the sync itself wrote, and it deletes
 * a contract note's brokerage when the sale was recorded in Trades — the very heads the
 * same route refuses to rewrite on a RE-price (J4 case (c)). Ownership is read the same
 * two ways: the marker beside the charges, or a sale that IS the stored exit carrying no
 * priced head at all (nothing stated is destroyed by zeroing zeros). `mtfInterest` and
 * `pledgeCharges` are never written from here either way, so they are not in the question.
 */
function reopensAForeignClose(
  tradeId: number,
  accountId: number,
  values: Record<string, unknown>,
  stored: Record<string, unknown> | null,
): boolean {
  const patch = linkPatch(values);
  if (!patch || !patch.isOpen) return false; // not a re-open: this save records an exit
  const row = db.select().from(trades).where(inAccount(tradeId, accountId)).get();
  if (!row || row.isOpen || !(row.sellQty > 0)) return false; // no close to take off
  if (hasSyncChargesNote(row.importNotes)) return false; // the sync wrote these charges
  const ownsClose = syncOwnsClose({ stored: stored ? linkInput(stored) : null, trade: row });
  return !(ownsClose && HEADS.every((k) => row[k] === 0));
}
const refuseForeignClose = () =>
  NextResponse.json(
    {
      ok: false,
      code: "CLOSE_IN_TRADES",
      message:
        "The linked holding's sale carries charges of its own, so clearing the exit here would delete them. Re-open or change that sale in Trades, where it is recorded. Nothing was saved.",
    },
    { status: 409 },
  );

/**
 * `stored` is the IPO as stored BEFORE this save, while the save keeps the same link;
 * null for a create or a save that links a different holding. It is what decides whether
 * the close the holding carries is the sync's own (J4) — never what is written.
 */
function syncLinkedTrade(tradeId: number, accountId: number, values: Record<string, unknown>, stored: Record<string, unknown> | null) {
  const priced = ipoExitCharges(values, accountId);
  const patch = tradePatchFromIpo(linkInput(values), typeof priced === "number" ? priced : priced?.total ?? null);
  // An application that was not allotted produced no shares, so there is
  // nothing to write — the trade is left exactly as it was.
  if (!patch) return;

  const row = db.select().from(trades).where(inAccount(tradeId, accountId)).get();
  if (!row) return;

  const grossPnl = patch.grossPnl;
  // Z2: a priced exit writes the IPO's charges (every head it prices) and net =
  // gross − charges. Re-opening a holding this sync closed takes that sale's
  // charges off with the sale. Otherwise (open and staying open, or an unpriced
  // exit) the trade's own charges stand, as before.
  //
  // F1 (owner ruling, wave 2I): STORED CHARGES ARE NEVER REWRITTEN. Z2 wrote the
  // IPO's exit charges over all ten heads of any holding it synced, so a holding
  // that carried charges of its own lost them and its net P&L was overstated —
  // which feeds capital (CAP-IPO-LINK counts the TRADE), the tax base, the ITR
  // export and the /trades KPIs. The IPO's figures are written only where nothing
  // stated is destroyed by them: when the sync itself writes the close (the
  // holding carried no sale of its own, so no sale charges either), or when the
  // holding states no charges at all. A holding that already carries stated
  // charges for the sale that IS this IPO's exit keeps every head and its total,
  // and nets gross − its own charges.
  //
  // J4 (wave 2J): "the sale IS this IPO's exit" was two histories under one name.
  // A sale equal to the exit as STORED is the sync's own earlier write, so re-pricing
  // the exit left the holding's price and gross on the new sale and its charges on the
  // old one — a stale figure the sync itself wrote, and /ipos then read one net while
  // the holding (and capital, the tax base, the ITR export) read another. Such a close
  // is recomputed, but only while the charges on it are also the sync's own
  // (`syncWroteCharges`): a sale the user recorded in Trades with the broker's own
  // charges, or any head the IPO never priced, still keeps every figure (F1).
  const reopens = patch.isOpen && !row.isOpen;
  const heldOwnSale = row.sellQty > 0;
  const ownsClose = syncOwnsClose({ stored: stored ? linkInput(stored) : null, trade: row });
  const statesNoCharges = row.chargesTotal === 0 && [...HEADS, ...KEPT_HEADS].every((k) => row[k] === 0);
  const writesCharges =
    patch.chargesTotal != null && (!heldOwnSale || statesNoCharges || (ownsClose && syncWroteCharges(row)));
  const kept = r2(row.mtfInterest + row.pledgeCharges);
  const chargesTotal = writesCharges ? r2(patch.chargesTotal! + kept) : reopens ? kept : row.chargesTotal;
  const heads = writesCharges
    ? (typeof priced === "object" && priced ? headsOf(priced) : patch.chargesTotal === 0 ? headsOf(null) : {})
    : reopens ? headsOf(null) : {};
  const netPnl = r2(grossPnl - chargesTotal);

  db.update(trades)
    .set({
      acquisition: patch.acquisition,
      // Only a POSITIVE cost counts as a supplied basis. Leaving it null while
      // the issue price is still blank keeps the holding out of win rate and
      // expectancy, which is correct: it has no basis yet.
      acquisitionPrice: patch.acquisitionPrice > 0 ? patch.acquisitionPrice : null,
      acquisitionDate: patch.acquisitionDate,
      // v4.6.0 W6 (contract D3): an allotment is a LONG's entry.
      side: "long",
      buyQty: patch.buyQty,
      avgBuyPrice: patch.avgBuyPrice,
      buyValue: patch.buyValue,
      buyDate: patch.acquisitionDate ?? row.buyDate,
      closingPrice: patch.closingPrice,
      unrealisedPnl: patch.unrealisedPnl,
      sellQty: patch.sellQty ?? 0,
      avgSellPrice: patch.avgSellPrice ?? 0,
      sellValue: patch.sellValue ?? 0,
      sellDate: patch.sellDate,
      isOpen: patch.isOpen,
      grossPnl,
      chargesTotal,
      ...heads,
      // L3 (wave 2L) — say on the row itself who computed the charges now on it, so a
      // later exit edit can ask rather than re-price (`syncWroteCharges`). Written
      // beside every other note, dropped again when the re-open takes those charges
      // off. A save that keeps the holding's own charges writes neither.
      ...(writesCharges
        ? { importNotes: withSyncChargesNote(row.importNotes) }
        : reopens
          ? { importNotes: withoutSyncChargesNote(row.importNotes) }
          : {}),
      netPnl,
      realisedPct: !patch.isOpen && patch.buyValue > 0
        ? Math.round((grossPnl / patch.buyValue) * 10000) / 100
        : null,
      updatedAt: sql`(datetime('now'))`,
    })
    .where(inAccount(tradeId, accountId))
    .run();
}

export const POST = tenantRoute(async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ ok: false, message: "Bad request" }, { status: 400 });

  const name = strOrNull(body.name);
  if (!name) return NextResponse.json({ ok: false, message: "IPO name is required." }, { status: 400 });

  // IPO-EXITDATE (v4.3.0): an exit date is stored only if it is a real
  // YYYY-MM-DD day from 1875 on — the same rule computeIpo reads it by (N13).
  // A half-typed date input ('0002-06-15') or a day-first date ('15-03-2011')
  // used to be saved as typed and then read as "not yet priced"; it is refused
  // while the user can still fix it: on a create, and on an edit that CHANGES
  // the exit date (L3, wave 2G) or USES it (H5, wave 2H: see the edit branch).
  // An edit that sends back the value already stored, and does not use it,
  // passes it through — a row written unreadable before 4.3.0 would otherwise
  // refuse every edit, notes included — and clearing is always allowed.
  const exitDate = strOrNull(body.exitDate);
  const exitDateRefused = (): boolean => exitDate != null && !isPriceableExitDate(exitDate);
  const refuseExitDate = () =>
    NextResponse.json(
      { ok: false, message: "The exit date must be a real calendar day written year-month-day, such as 2026-06-15, with a year from 1875 on. Nothing was saved." },
      { status: 400 },
    );

  // D2 (v4.3.0 wave 2M, seam finding F29) — the other three typed days.
  //
  // `allotment_date` was stored exactly as typed, three lines from an exit date
  // that is refused unless it is a real ISO day: a day-first `20-02-2026` went
  // in verbatim and then read as NO day to the IPO↔holding pairing (so a 4.2.x
  // restore wrote no link and the one sale stayed counted twice), and as no day
  // to the ST/LT split that dates a holding period. Each is now stored as the
  // ISO day it states, and a non-empty value that states no day is refused in
  // the exit date's own words, naming the field.
  //
  // The edit rule is L3's: refused on a create, or on an edit that CHANGES the
  // value. A value stored unreadable before this wave passes through unchanged
  // — otherwise the form, which sends the stored value back, could never save a
  // note again — and clearing is always allowed.
  const appliedDateRaw = strOrNull(body.appliedDate);
  const allotmentDateRaw = strOrNull(body.allotmentDate);
  const listingDateRaw = strOrNull(body.listingDate);
  const typedDays = [
    { label: "applied date", column: "appliedDate" as const, raw: appliedDateRaw },
    { label: "allotment date", column: "allotmentDate" as const, raw: allotmentDateRaw },
    { label: "listing date", column: "listingDate" as const, raw: listingDateRaw },
  ].filter((d) => d.raw != null && normalizeDate(d.raw) == null);
  const refuseDay = (label: string) =>
    NextResponse.json(
      { ok: false, message: `The ${label} must be a real calendar day written year-month-day, such as 2026-06-15. Nothing was saved.` },
      { status: 400 },
    );

  const allotted = Boolean(body.allotted);
  const values = {
    name,
    broker: strOrNull(body.broker),
    exchange: strOrNull(body.exchange) ?? "NSE",
    board: body.board === "sme" ? "sme" : "mainboard",
    category: strOrNull(body.category),
    discountPerShare: Math.max(0, num(body.discountPerShare)),
    appliedPrice: num(body.appliedPrice),
    lotSize: Math.max(1, Math.round(num(body.lotSize)) || 1),
    lotsApplied: Math.max(1, Math.round(num(body.lotsApplied)) || 1),
    allotted,
    allottedQty: allotted ? num(body.allottedQty) : 0,
    listingPrice: numOrNull(body.listingPrice),
    exitPrice: numOrNull(body.exitPrice),
    appliedDate: dayOf(appliedDateRaw),
    allotmentDate: dayOf(allotmentDateRaw),
    listingDate: dayOf(listingDateRaw),
    exitDate,
    notes: strOrNull(body.notes),
  };

  // Null clears a link; a number sets one. Undefined leaves it untouched so an
  // ordinary edit never silently unlinks a holding.
  const linkedTradeId =
    body.tradeId === undefined ? undefined : (numOrNull(body.tradeId) ?? null);

  const id = Number(body.id);
  if (Number.isFinite(id) && id > 0) {
    // Scoped like every other account-bound mutation (invariant 8): an IPO id
    // from an account the user is not viewing reads as "not found", never as
    // something a stale tab can edit across the boundary.
    const before = db.select().from(ipos).where(eq(ipos.id, id)).get();
    const viewing = getSelectedAccountId();
    if (!before || (viewing > 0 && before.accountId !== viewing)) {
      return NextResponse.json({ ok: false, message: "That IPO is not in the account you are viewing." }, { status: 404 });
    }
    // D2: only a day this request CHANGES is checked (L3's rule), and the
    // refusal comes before every write, so "Nothing was saved" is the fact.
    const changedDay = typedDays.find((d) => d.raw !== strOrNull(before[d.column]));
    if (changedDay) return refuseDay(changedDay.label);
    const link = linkedTradeId === undefined ? before.tradeId ?? null : linkedTradeId;
    // A link this request MAKES must point inside the IPO's own book, and the
    // refusal names both (invariant 8). A link it merely keeps is read in scope
    // and is inert if it points outside — never re-pointed silently.
    if (linkedTradeId != null && linkedTradeId !== (before.tradeId ?? null)) {
      const tradeAccount = accountOfTrade(linkedTradeId);
      if (tradeAccount != null && tradeAccount !== before.accountId) return refuseOtherAccount(tradeAccount, before.accountId);
      // A link this save MAKES is refused exactly as a create's is: from the moment it
      // is made, the IPO is that holding's source of truth and the sync writes it whole.
      if (holdingIsStaged(linkedTradeId, before.accountId)) return refuseStagedHolding();
    }
    // X1: the stored IPO is compared only while the save keeps the same link.
    const storedForLink = link === (before.tradeId ?? null) ? before : null;
    const sync = link ? linkedSync(link, before.accountId, storedForLink, values) : null;
    // L3 (v4.3.0 wave 2L): a holding booked on its own ladder is never rewritten from
    // the allotment (invariant 5) — but a save that changes nothing the sync would write
    // does not touch it at all, so it is saved and the holding is left as it is. Wave 2I
    // refused those too (notes included), and named a remedy that counts the sale twice.
    const laddered = !!link && holdingIsStaged(link, before.accountId);
    if (laddered && syncWouldWrite({ stored: storedForLink ? linkInput(storedForLink) : null, next: linkInput(values) })) {
      return refuseStagedHolding(true);
    }
    /** Would this save write to the linked trade at all? Every guard below protects that write. */
    const writesTrade = !!link && sync === "sync" && !laddered;
    // H5 (v4.3.0 wave 2H): the stored value passes through only while the save does
    // not USE it. It is checked when the request changes it, when this save makes
    // the IPO exited (an exit price where there was none), or when the sync would
    // write it onto the linked trade as its sell date. Measured before: an open
    // linked holding was closed with sell_date '2026-02-30' and a realised P&L.
    if (exitDateRefused()) {
      const changed = exitDate !== strOrNull(before.exitDate);
      const becomesExited = values.allotted && values.exitPrice != null && !(before.allotted && before.exitPrice != null);
      if (changed || becomesExited || (writesTrade && syncWritesSellDate(link!, before.accountId, values))) return refuseExitDate();
    }
    if (sync === "refuse") return refuseHoldingSold();
    if (writesTrade && syncClosesUndated(link!, before.accountId, values)) return refuseUndatedClose();
    if (writesTrade && reopensAForeignClose(link!, before.accountId, values, storedForLink)) return refuseForeignClose();
    db.update(ipos)
      .set({
        ...values,
        ...(linkedTradeId === undefined ? {} : { tradeId: linkedTradeId }),
        updatedAt: sql`(datetime('now'))`,
      })
      .where(eq(ipos.id, id))
      .run();

    if (writesTrade) syncLinkedTrade(link!, before.accountId, values, storedForLink);

    revalidate();
    return NextResponse.json({
      ok: true,
      id,
      message: !link
        ? "IPO updated."
        : laddered
          ? "IPO updated. The linked holding is a staged position booked on its own ladder in Trades and was left as it is."
          : sync === "leave"
            ? "IPO updated. The linked holding has a sale recorded in Trades and was left as it is."
            : "IPO updated — the linked holding's cost basis and mark were updated with it.",
    });
  }

  // A create has no stored value to pass through: any unreadable exit date is refused.
  if (exitDateRefused()) return refuseExitDate();
  // D2: nor any other typed day it cannot read.
  if (typedDays.length > 0) return refuseDay(typedDays[0].label);

  // Invariant 9: 0 is a view, not a place. Defect D9 (2026-08-12) swapped
  // `getSelectedAccountId() || 1` for getWriteAccountId() and the comment here
  // claimed the misfiling was gone — it was not: until v3.8 the resolver's own
  // no-selection fallback was the lowest account id, which reproduced `|| 1`
  // exactly (probed: two-account temp DB, selected_account_id = 0, POST
  // /api/ipos → 200, ipos.account_id = 1). The resolver now THROWS on that
  // question; the aggregate view is still refused BEFORE it is asked so the
  // answer keeps the house shape (lib/queries/challans.ts, /api/bf-losses):
  // 403 for the aggregate-view write ban, 400 for everything else. An account
  // picker on /ipos (as /import and /trades have) would be friendlier; UI work.
  //
  // The EDIT branch above needs no such guard: it locates the row first and
  // only lets the aggregate view touch rows it can already see, which is the
  // same rule DELETE uses.
  if (getSelectedAccountId() === 0) {
    return NextResponse.json(
      {
        ok: false,
        forbidden: true,
        message: "An IPO application belongs to one account's book — pick an account in the sidebar first. The All-accounts view only reads.",
      },
      { status: 403 },
    );
  }

  // The book this application lands in — and the only one a holding it links may
  // be in (invariant 8; invariant 9 is enforced by the 403 above).
  const writeAccountId = getWriteAccountId();
  if (linkedTradeId) {
    const tradeAccount = accountOfTrade(linkedTradeId);
    if (tradeAccount != null && tradeAccount !== writeAccountId) return refuseOtherAccount(tradeAccount, writeAccountId);
    if (holdingIsStaged(linkedTradeId, writeAccountId)) return refuseStagedHolding();
  }
  // X1: a create has no stored IPO, so linking a holding whose sale is not this exit is refused.
  if (linkedTradeId && linkedSync(linkedTradeId, writeAccountId, null, values) === "refuse") return refuseHoldingSold();
  if (linkedTradeId && syncClosesUndated(linkedTradeId, writeAccountId, values)) return refuseUndatedClose();

  const row = db
    .insert(ipos)
    .values({ accountId: writeAccountId, ...values, ...(linkedTradeId ? { tradeId: linkedTradeId } : {}) })
    .returning({ id: ipos.id })
    .get();
  // A create has no stored IPO: any sale the holding carries predates the link and is
  // the user's own record, charges included (J4).
  if (linkedTradeId) syncLinkedTrade(linkedTradeId, writeAccountId, values, null);
  revalidate();
  return NextResponse.json({ ok: true, message: "IPO added.", id: row!.id });
});

export const DELETE = tenantRoute(async function DELETE(req: Request) {
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isFinite(id)) return NextResponse.json({ ok: false, message: "Bad id" }, { status: 400 });
  // Account enforcement mirrors lib/queries/delete.ts: the aggregate view may
  // delete anywhere it can see, a single-account view only inside itself.
  const row = db.select({ accountId: ipos.accountId }).from(ipos).where(eq(ipos.id, id)).get();
  const viewing = getSelectedAccountId();
  if (!row || (viewing > 0 && row.accountId !== viewing)) {
    return NextResponse.json({ ok: false, message: "That IPO is not in the account you are viewing." }, { status: 404 });
  }
  db.delete(ipos).where(eq(ipos.id, id)).run();
  revalidate();
  return NextResponse.json({ ok: true, message: "IPO deleted." });
});
