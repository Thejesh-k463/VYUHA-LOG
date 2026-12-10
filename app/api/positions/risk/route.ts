import { todayIstIso } from "@/lib/domain/trading-day";
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { trades } from "@/lib/db/schema";
import { DERIVATIVE_MARK_MESSAGE, isDerivativeInstrument, writeTypedMark } from "@/lib/queries/mtm";
import { eq, sql } from "drizzle-orm";
import { sideOf } from "@/lib/domain/side";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";

const numOrNull = (v: unknown): number | null => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Set per-position risk inputs (original SL, trailing SL, target) and the current
 * MTM price for an open position. Recomputes riskAmount (= |entry − SL| × open qty)
 * and R-multiple so the rest of the app uses the real stop, not the flat default.
 */
export const POST = tenantRoute(async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ ok: false, message: "Bad request" }, { status: 400 });

  const id = Number(body.tradeId);
  const t = db.select().from(trades).where(eq(trades.id, id)).get();
  if (!t) return NextResponse.json({ ok: false, message: "Trade not found" }, { status: 404 });

  // Only the fields PRESENT in the body are written. The risk dialog always
  // sends all five, so its saves behave as before ("" still clears a field);
  // a partial caller (the unmarked-holdings panel sends only mtmPrice) must
  // not silently wipe an existing stop or target.
  const has = (k: string) => k in (body as Record<string, unknown>);
  const originalSl = has("originalSl") ? numOrNull(body.originalSl) : t.slPlanned;
  const mtmPrice = numOrNull(body.mtmPrice);
  // Refused BEFORE any write: a typed 0 used to sit unread in a second row;
  // now that a typed mark replaces the day's row it would erase the real one.
  // It sits above the trades update on purpose — a 400 must mean NOTHING was
  // saved, or the dialog's "failed" toast lies over half-persisted stops
  // (fix wave 3 audit, ui F1).
  if (mtmPrice != null && !(mtmPrice > 0)) {
    return NextResponse.json({ ok: false, message: "A mark is a price above zero." }, { status: 400 });
  }
  // A premium typed on an option/future would be stored under the underlying
  // and erase its cash mark (see writeTypedMark), so the MARK is refused — but
  // never the stops beside it: the dialog pre-fills and sends a price on every
  // save, so refusing the whole request made SL/TSL/target/IV un-editable on
  // every derivative position (fix wave 3b audit). A request that carries
  // ONLY a price (the unmarked-holdings panel) is a mark request and gets the
  // 400; one that carries stops saves them and says the price was not stored.
  const marksOnly = !has("originalSl") && !has("trailingSl") && !has("target") && !has("impliedVol");
  const derivativeMark = mtmPrice != null && isDerivativeInstrument(t);
  if (derivativeMark && marksOnly) {
    return NextResponse.json({ ok: false, message: DERIVATIVE_MARK_MESSAGE }, { status: 400 });
  }

  // Short (sell-to-open) has its entry on the sell leg — avgBuyPrice is unset until covered.
  const isShort = sideOf(t) === "short";
  const openQty = Math.abs(t.buyQty - t.sellQty) || Math.max(t.buyQty, t.sellQty);
  const entryPrice = isShort ? t.avgSellPrice : t.avgBuyPrice;
  // D1 (v4.4.0) — a risk DERIVED FROM A STOP is the user's plan, so the row
  // becomes 'set' and no later cap edit moves it. Only then: a save with no
  // stop (a mark-only save, a dialog saved with SL blank) writes the row's own
  // risk back and leaves its source alone, so a cap-derived row keeps following
  // the cap (review S1 — the unconditional stamp froze one row in the old cap
  // while every other cap row moved).
  const slDerived = originalSl != null && openQty > 0;
  const riskAmount = slDerived
    ? Math.round(Math.abs(entryPrice - originalSl) * openQty * 100) / 100
    : t.riskAmount;
  const rMultiple =
    riskAmount && riskAmount > 0 ? Math.round((t.netPnl / riskAmount) * 100) / 100 : t.rMultiple;

  db.update(trades)
    .set({
      riskAmount,
      rMultiple,
      ...(slDerived ? { riskSource: "set" } : {}),
      updatedAt: sql`(datetime('now'))`,
      ...(has("originalSl") ? { slPlanned: originalSl } : {}),
      ...(has("trailingSl") ? { trailingSl: numOrNull(body.trailingSl) } : {}),
      ...(has("target") ? { targetPlanned: numOrNull(body.target) } : {}),
      ...(has("impliedVol") ? { impliedVol: numOrNull(body.impliedVol) } : {}),
    })
    .where(eq(trades.id, id))
    .run();

  if (mtmPrice != null && !derivativeMark) {
    // DELETE-THEN-INSERT for (symbol, IST day), not a bare insert: the number
    // the user just typed is the day's mark, and a plain insert made it the
    // row nobody reads. Every reader takes the FIRST row of the newest
    // `as_of_date` with no tiebreak — rowid order — so a mark typed after the
    // automatic 15:31 write (`lib/quotes/persist-mark.ts`) sat behind it and
    // changed nothing on screen. `writeTypedMark()` is the same one
    // transaction the feed and the bhavcopy apply already use.
    writeTypedMark({
      symbol: t.symbol,
      tradingsymbol: t.tradingsymbol,
      price: mtmPrice,
      asOfDate: todayIstIso(),
    });
  }

  // "/live" since v4.7.0 C4 (D11): the Positions tab's Edit levels saves here,
  // and the desk's stop cells, heat and Risk lens read these very columns.
  for (const p of ["/risk", "/equity", "/active", "/", "/trades", "/live"]) revalidatePath(p);
  return NextResponse.json({
    ok: true,
    message: derivativeMark ? `Saved. The current price was not stored: ${DERIVATIVE_MARK_MESSAGE.charAt(0).toLowerCase()}${DERIVATIVE_MARK_MESSAGE.slice(1)}` : "Saved.",
  });
});
