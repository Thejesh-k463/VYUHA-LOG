// Angel One + Upstox importers (T1.1). Together with Groww/Zerodha/Dhan this
// covers the brokers holding the large majority of India's active retail
// accounts (Groww ~29%, Zerodha, Angel One ~15%, Upstox — NSE active-client
// data, mid-2026).
//
// Both brokers export two broad shapes, and both are handled here:
//   - TRADEBOOK  — one row per execution with a buy/sell side column; rows are
//                  aggregated per tradingsymbol+product into round-trips.
//   - P&L / holdings report — already aggregated per scrip.
// Header naming differs between the two brokers (and between their own report
// versions), so every column is resolved through a candidate list rather than a
// fixed index — the same resilient approach the Zerodha parser uses.

import Papa from "papaparse";
import * as XLSX from "xlsx";
import { extractTime } from "../time-parse";
import type { ChargeBreakdown, Execution, NormalizedTrade, ProductHint } from "@/lib/engine/types";
import type { Broker, Exchange } from "@/lib/domain/constants";
import type { ParseContext, ParsedFile } from "../types";
import { workbookOf } from "../types";
import { isCurrencyContract, statesCurrency, withCurrencyRefusals } from "./zerodha";
import { normalizeDate } from "@/lib/domain/trading-day";
import { statedSideOf } from "@/lib/domain/side";
import { TIMES_BY_SIDE_NOTE } from "@/lib/analytics/behaviour-events";

/**
 * A position's entry / exit times by SIDE (v4.9.0 FX-PAIR, CC-F1): entry = the
 * first fill of the OPENING side, exit = the last fill of the CLOSING side, both
 * in EXECUTION order (date, then time — the file's row order is not trusted).
 * The opening side is the one `sideOf` will read off the stored row: the larger
 * leg; on a flat row the earlier date; on a flat same-day row the side of the
 * first execution — and when that cannot be ordered (an untimed fill that day)
 * both times are null rather than guessed. Before this, entry was the first BUY
 * and exit the last SELL whatever the side, so a closed short's stamps were swapped.
 */
export function timesBySide(
  buyQty: number,
  sellQty: number,
  buyDate: string | null,
  sellDate: string | null,
  executions: readonly Execution[],
): { entryTime: string | null; exitTime: string | null; opening: "buy" | "sell" | null } {
  const ordered = executions
    .map((e, i) => ({ e, i, d: normalizeDate(e.date ?? null) ?? "" }))
    .sort((a, b) => a.d.localeCompare(b.d) || (a.e.time ?? "").localeCompare(b.e.time ?? "") || a.i - b.i)
    .map((x) => x.e);
  let opening: "buy" | "sell" | null;
  // Direction is read only through lib/domain/side.ts (tests/side-column.test.ts): the larger leg, else the earlier date.
  const stated = statedSideOf({ buyQty, sellQty, buyDate, sellDate });
  if (stated) opening = stated === "short" ? "sell" : "buy";
  else {
    // A flat same-day row states no side: the first execution decides, refused when that day has an untimed fill.
    const first = ordered[0];
    const firstDay = first ? normalizeDate(first.date ?? null) ?? "" : "";
    const sameDay = ordered.filter((e) => (normalizeDate(e.date ?? null) ?? "") === firstDay);
    opening = !first || sameDay.some((e) => !e.time) ? null : first.side;
  }
  if (!opening) return { entryTime: null, exitTime: null, opening: null };
  const closing = opening === "buy" ? "sell" : "buy";
  return {
    entryTime: ordered.find((e) => e.side === opening)?.time ?? null,
    exitTime: [...ordered].reverse().find((e) => e.side === closing)?.time ?? null,
    opening,
  };
}

const toNum = (v: unknown): number => {
  if (v == null) return 0;
  const x = Number(String(v).replace(/[,₹\s]/g, "").trim());
  return Number.isFinite(x) ? x : 0;
};

const norm = (s: string) => s.toLowerCase().replace(/[\s_.\-()]/g, "");

/** First sheet as a matrix, plus its name — the name is part of one
 *  fingerprint (Angel One's `TradesAndCharges`). */
function toBook(ctx: ParseContext): { rows: string[][]; sheet: string | null } {
  if (ctx.text != null) {
    return {
      rows: (Papa.parse<string[]>(ctx.text, { skipEmptyLines: true }).data ?? []).map((r) =>
        r.map((c) => String(c ?? "")),
      ),
      sheet: null,
    };
  }
  if (ctx.buffer) {
    const wb = workbookOf(ctx);
    const name = wb.SheetNames[0]!;
    const ws = wb.Sheets[name];
    return {
      rows: (XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "" }) as unknown[][]).map(
        (r) => r.map((c) => String(c ?? "")),
      ),
      sheet: name,
    };
  }
  return { rows: [], sheet: null };
}

function toMatrix(ctx: ParseContext): string[][] {
  return toBook(ctx).rows;
}

/** Header row = the first row carrying a symbol-ish column (reports often have
 *  several banner/summary rows above it — Angel One's Trades_History puts a
 *  30-row charges summary above its table, so the scan goes to 60). */
function findHeader(rows: string[][]): number {
  const wanted = ["symbol", "tradingsymbol", "scrip", "scripname", "scrip/contract", "instrument", "stockname", "company"];
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const cells = rows[i].map(norm);
    if (wanted.some((w) => cells.includes(w))) return i;
  }
  return -1;
}

/**
 * Angel One's `Trades_History_<code>.xlsx` (verified on a real export,
 * 2026-09-04): one sheet `TradesAndCharges`; `ClientCode` / `DateOfDownload`
 * / a `Charges Summary` block of label-value rows above the table; the table
 * titled `TradeBook And Charges` with header
 *   `Scrip/Contract | Buy/Sell | Buy Price | Sell Price | Quantity | Brokerage
 *    | GST | STT | Sebi Tax | Exchange Turnover Charges | Stamp Duty | Other
 *    Charges | IPFT Charges | Order Type | Segment | Exchange | Order ID |
 *    Trade ID | Date`
 * The file never writes "Angel" anywhere — not in the filename, not in a
 * cell. The fingerprint is the FORMAT: that sheet name with `Scrip/Contract`,
 * `IPFT Charges`, `Order ID` and `Trade ID` together, which no other examined
 * broker's export carries (Zerodha has the ID pair but neither of the others).
 */
function isTradesHistoryHeader(cells: string[]): boolean {
  return (
    cells.includes("scrip/contract") &&
    cells.includes("ipftcharges") &&
    cells.includes("orderid") &&
    cells.includes("tradeid") &&
    cells.includes("buy/sell")
  );
}
const isTradesHistory = (sheet: string | null, cells: string[]) =>
  norm(sheet ?? "") === "tradesandcharges" && isTradesHistoryHeader(cells);

function colFinder(header: string[]) {
  const idx = header.map(norm);
  return (...cands: string[]): number => {
    for (const c of cands) {
      const i = idx.indexOf(norm(c));
      if (i >= 0) return i;
    }
    // Fall back to a contains-match so "Buy Value (₹)" still resolves.
    for (const c of cands) {
      const i = idx.findIndex((h) => h.includes(norm(c)));
      if (i >= 0) return i;
    }
    return -1;
  };
}

function exchangeFrom(raw: string): Exchange | null {
  const s = norm(raw);
  if (!s) return null;
  // Upstox's F&O exchange codes, verified on a real trade report (2026-09-16):
  // `FON` for NSE F&O (NIFTY options), `FOB` for BSE F&O (SENSEX options).
  if (s === "fon") return "NSE";
  if (s === "fob") return "BSE";
  if (s.startsWith("mcx")) return "MCX";
  if (s.startsWith("bse") || s.startsWith("bfo")) return "BSE";
  if (s.startsWith("nse") || s.startsWith("nfo")) return "NSE";
  return null;
}

/**
 * v4.7.0 Q4 (the Kite / Zerodha rule, builder FE): a currency-derivative row is
 * REFUSED, counted and named — `cds` used to be folded into NSE above, so a
 * USDINR future was priced as an equity future (no charge_config row covers
 * currency, invariant 3). A row is currency when its venue or segment cell
 * states it (CDS / BCD / CD / Currency), or — because Angel One's
 * Trades_History states the venue apart from the segment, and Upstox's
 * currency venue code has never been seen on a real report — when its
 * classified underlying is a currency pair (review R6: the stored symbol,
 * exact, never a tradingsymbol prefix; no equity or F&O contract matches).
 *
 * v4.8.0 CU (R3): the venue half is the SHARED rule (`statesCurrency`,
 * lib/import/currency-venue.ts). This file's own copy knew only the prefix
 * forms, so a compound cell (`NSE-CDS`, `NSE_CURRENCY`, `BSE_CURRENCY`) fell
 * through to `exchangeFrom`, which reads anything starting `nse` as NSE — the
 * row was stored there and priced as an equity contract.
 */
const statesCurrencyVenue = (raw: string | undefined): boolean => statesCurrency(raw);

/** Product codes: Angel One uses DELIVERY/INTRADAY/MARGIN/CARRYFORWARD,
 *  Upstox uses D/I/CO/OCO plus the long names. */
function productHint(raw: string): ProductHint {
  const s = norm(raw);
  if (!s) return null;
  if (s.startsWith("deliv") || s === "cnc" || s === "d") return "delivery";
  if (s.startsWith("intra") || s === "mis" || s === "i") return "intraday";
  if (s.startsWith("mtf") || s.startsWith("margin")) return "mtf";
  return null; // NRML / carryforward → let the classifier decide from the name
}

/**
 * Confidence that this file is THIS broker's export.
 *
 * ── The naming evidence is mandatory, and that is the whole point ──────────
 *
 * The shape signals below (a symbol column, a side column, a buy/sell value
 * pair) describe *every* Indian broker's tradebook, not Angel One's or
 * Upstox's specifically. Scoring on shape alone, this function used to return
 * 0.2 for any CSV that merely had a column called "Scrip" — enough to win the
 * registry outright. A Kotak Neo, Paytm Money or Sahi tradebook was therefore
 * imported silently AS ANGEL ONE: stamped with the wrong broker, priced with
 * Angel One's charge rates, and reconciling against nothing.
 *
 * So a broker-named parser now has to see the broker's NAME — in the filename
 * or in a fingerprint cell — before it claims anything. Shape only sharpens a
 * claim the name already justified. A file that names no broker falls through
 * to the generic column mapper, where the user says whose it is; that is a
 * question, which is always better than a confident wrong answer.
 */
function detectFor(broker: Broker, nameRe: RegExp, ctx: ParseContext): number {
  const namedInFile = nameRe.test(ctx.filename);
  const { rows, sheet } = toBook(ctx);
  const h = findHeader(rows);
  if (h < 0) return namedInFile ? 0.3 : 0;

  const cells = rows[h].map(norm);
  // Only a string that NAMES the broker qualifies as a fingerprint. This used
  // to accept a bare `clientcode`/`clientid` column — generic broker
  // vocabulary that let a no-name file with a Client ID column score 0.8 as
  // Upstox (measured 2026-08-12). Those columns are refinement now, below.
  const namesBroker = (cs: string[]) =>
    broker === "angelone" ? cs.some((c) => c.includes("angel")) : cs.some((c) => c.includes("upstox"));
  const headerFingerprint = namesBroker(cells);

  // Upstox's real reports never repeat the broker name in the HEADER row: it
  // sits in the legal-entity banner above it ("UPSTOX SECURITIES PRIVATE
  // LIMITED", rows 0-2), and the filenames (trade_…, realizedPnL_…, ledger_…)
  // name nobody at all. Reading only the header therefore scored 0 on both
  // real reports, which then fell to the generic mapper — and it picked the
  // wrong header row out of the label block (verified 2026-08-20 against three
  // real exports). The banner IS an in-content fingerprint, so it counts as
  // equivalent to a named file. Angel One is deliberately not given the same
  // treatment: its scoring is unchanged and no evidence asked for it.
  const bannerFingerprint =
    broker === "upstox" && rows.slice(0, Math.min(13, h)).some((r) => namesBroker(r.map(norm)));
  // Angel One's Trades_History names nobody at all; its FORMAT is the
  // fingerprint (see isTradesHistoryHeader).
  const tradesHistoryFingerprint = broker === "angelone" && isTradesHistory(sheet, cells);
  const fingerprint = headerFingerprint || bannerFingerprint || tradesHistoryFingerprint;

  // No name, no claim.
  if (!namedInFile && !fingerprint) return 0;

  let score = namedInFile || bannerFingerprint || tradesHistoryFingerprint ? 0.4 : 0;
  if (fingerprint) score += 0.1;
  if (cells.includes("clientcode") || cells.includes("clientid")) score += 0.05;
  const hasSymbol = cells.some((c) => ["symbol", "tradingsymbol", "scrip", "scripname", "scrip/contract", "instrument"].includes(c));
  if (hasSymbol) score += 0.2;
  // Side column (tradebook) or an aggregated buy/sell pair (P&L report).
  if (cells.some((c) => ["buysell", "tradetype", "transactiontype", "side", "ordertype"].includes(c))) score += 0.25;
  const hasPair = (a: string, b: string) =>
    cells.some((c) => c.includes(a)) && cells.some((c) => c.includes(b));
  // "Buy Amt"/"Sell Amt" is Upstox's realised-P&L spelling of the same pair.
  if (hasPair("buyvalue", "sellvalue") || hasPair("buyamt", "sellamt")) score += 0.25;
  return Math.min(1, score);
}

/** Instrument-type values that mean "plain equity" in an Upstox trade report.
 *  Anything else is F&O: an OPTION row in the verified grammar below becomes
 *  a contract name, anything else (a future, an unseen label) is flagged
 *  rather than guessed. */
const EQUITY_INSTRUMENTS = new Set(["eq", "equity", "eqty", "stock", "stocks", "cash"]);
const isEquityInstrument = (raw: string) => {
  const s = norm(raw);
  return !s || EQUITY_INSTRUMENTS.has(s);
};

/**
 * Upstox writes a BSE index contract under BSE's own contract code, not the
 * index name: `BSX` for SENSEX. Verified on the 2026-09-16 trade report — a
 * `BSX` European Call on exchange `FOB`, strike 78,300, expiring Thursday
 * 03-09-2026 (SENSEX's weekly expiry day), traded beside NIFTY strikes
 * 24,000-24,350 (the SENSEX/NIFTY ratio). Only a code seen on a real file is
 * translated; any other is kept as printed.
 */
const UPSTOX_UNDERLYING: Record<string, string> = { BSX: "SENSEX" };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * One Upstox trade-report OPTION row → the canonical contract name every
 * other broker's options land as (`OPT NIFTY 01 Sep 2026 24000 PE`, the
 * grammar `classify` reads). VERIFIED 2026-09-16 on a populated report: six
 * rows, `Instrument Type` = `European Put` / `European Call`, `Strike Price`
 * a plain number, `Expiry` dd-mm-yyyy (day-first like the report's `Date`
 * column; 01-09-2026 is a Tuesday, NIFTY's expiry day). Returns null — and the
 * row stays flagged — for anything outside that grammar: a future, a blank
 * or zero strike, an unreadable expiry, or an expiry BEFORE the trade date
 * (an option cannot trade after it expires, so that reading is refused).
 */
export function upstoxOptionContract(p: {
  underlying: string;
  instrumentType: string;
  strike: string;
  expiry: string;
  tradeDate: string;
}): { tradingsymbol: string; note: string } | null {
  const it = norm(p.instrumentType ?? "");
  const optionType = it === "europeancall" ? "CE" : it === "europeanput" ? "PE" : null;
  if (!optionType) return null;
  const strike = Number(String(p.strike ?? "").replace(/[,₹\s]/g, ""));
  if (!Number.isFinite(strike) || strike <= 0) return null;
  const e = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(p.expiry ?? "").trim());
  if (!e) return null;
  const month = Number(e[2]), day = Number(e[1]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const expiryIso = `${e[3]}-${e[2]}-${e[1]}`;
  const t = /^(\d{2})-(\d{2})-(\d{4})/.exec(String(p.tradeDate ?? "").trim());
  if (t && `${t[3]}-${t[2]}-${t[1]}` > expiryIso) return null;
  const code = String(p.underlying ?? "").trim().toUpperCase();
  const underlying = UPSTOX_UNDERLYING[code] ?? code;
  if (!/^[A-Z0-9&-]+$/.test(underlying)) return null;
  const tradingsymbol = `OPT ${underlying} ${e[1]} ${MON[month - 1]} ${e[3]} ${strike} ${optionType}`;
  const via = underlying !== code ? ` (${code} is BSE's contract code for ${underlying})` : "";
  return {
    tradingsymbol,
    note: `Upstox F&O row: ${String(p.instrumentType).trim()}, strike ${strike}, expiry ${String(p.expiry).trim()} on ${code}${via} read as ${tradingsymbol}`,
  };
}

function parseFor(broker: Broker, ctx: ParseContext): ParsedFile {
  const label = broker === "angelone" ? "Angel One" : "Upstox";
  const rows = toMatrix(ctx);
  const h = findHeader(rows);
  if (h < 0) {
    return {
      sourceId: broker,
      broker,
      format: "unknown",
      trades: [],
      warnings: [`Could not find a recognizable header row in the ${label} file.`],
    };
  }
  const header = rows[h];
  const find = colFinder(header);
  const dataRows = rows.slice(h + 1).filter((r) => r.some((c) => c.trim() !== ""));

  const headerCells = header.map(norm);
  const tradesHistory = broker === "angelone" && isTradesHistoryHeader(headerCells);
  const cSymbol = find("tradingsymbol", "symbol", "scrip name", "scrip", "scrip/contract", "instrument", "stock name", "company");
  const cIsin = find("isin");
  const cSide = find("buy/sell", "trade type", "transaction type", "side", "order type", "type");
  const cQty = find("quantity", "qty", "traded quantity", "filled quantity");
  const cPrice = find("price", "trade price", "average price", "avg price", "executed price");
  // Trades_History states the product as `Order Type` (Intraday / Delivery).
  // Only when it is not ALSO the side column — in a file where "Order Type"
  // means BUY/SELL it would split every symbol into two groups.
  const cProductPlain = find("product", "product type", "producttype");
  const cOrderType = tradesHistory ? find("order type") : -1;
  const cProduct = cProductPlain >= 0 ? cProductPlain : cOrderType >= 0 && cOrderType !== cSide ? cOrderType : -1;
  const cExch = find("exchange", "exch", "segment");
  const cDate = find("trade date", "order execution time", "date", "trade time", "executed on");
  // Upstox's trade report splits the clock off into its own column ("Trade
  // Time"), so the date cell carries no time at all and entryTime/exitTime came
  // back null for every imported row. Resolved separately; the date cell stays
  // the fallback for the brokers that keep one timestamp.
  const cTime = find("trade time", "order execution time", "execution time", "time");
  const warnings: string[] = [];

  if (cSide >= 0 && cQty >= 0) {
    // ---- Tradebook: aggregate executions per tradingsymbol + product ----
    // Upstox states the instrument type (and strike/expiry) per row. An F&O row
    // is flagged, not decoded: no real Upstox derivatives export has been seen,
    // so its tradingsymbol grammar is unknown and inventing one would silently
    // misclassify the trade AND mis-charge it.
    const cInstrType = broker === "upstox" ? find("instrument type", "instrumenttype") : -1;
    const cStrike = cInstrType >= 0 ? find("strike price", "strike") : -1;
    const cExpiry = cInstrType >= 0 ? find("expiry", "expiry date") : -1;
    type Acc = {
      symbol: string; isin: string | null; product: string; exch: string;
      buyDate: string | null; sellDate: string | null;
      buyQty: number; buyVal: number; sellQty: number; sellVal: number;
      executions: Execution[]; notes: string[];
      charges: Partial<ChargeBreakdown> | null;
    };
    // Trades_History: a price per SIDE, a charge per row, dates as Excel
    // serials rendered m/d/yy, and no clock at all.
    const cBuyPrice = tradesHistory ? find("buy price") : -1;
    const cSellPrice = tradesHistory ? find("sell price") : -1;
    const chargeCols: [keyof ChargeBreakdown, number][] = tradesHistory
      ? (
          [
            ["brokerage", find("brokerage")], ["gst", find("gst")], ["sttCtt", find("stt")],
            ["sebi", find("sebi tax", "sebi")], ["exchangeTxn", find("exchange turnover charges", "exchange turnover")],
            ["stampDuty", find("stamp duty")], ["ipft", find("ipft charges", "ipft")],
          ] as [keyof ChargeBreakdown, number][]
        ).filter((c) => c[1] >= 0)
      : [];
    const cOther = tradesHistory ? find("other charges") : -1;
    let sourceRows = 0;
    let chargeOnlyRows = 0;
    // v4.7.0 Q4: the segment cell, when the file states it apart from the venue.
    const cSeg = headerCells.indexOf("segment") !== cExch ? headerCells.indexOf("segment") : -1;
    /** One entry per refused currency fill — the name it would have been stored under. */
    const refusedCurrency: string[] = [];
    /** Date cells no calendar could hold (month above 12) — dropped, not guessed. */
    const undatedRows: string[] = [];
    // A month-first (m/d/yy) file never refuses a numeric date; a DAY-first one
    // refuses every row whose first token is above 12 and reads the rest
    // swapped — `05/08/26` (5 Aug) stored as 2026-05-08. Mixed verdicts mean
    // the file's order is unknown, and half a book read backwards is worse than
    // no book, so the file is refused whole. Same ruling `readGtr` makes for
    // Dhan; evidence of the ambiguity is a cell READABLE DAY-FIRST AND ONLY
    // day-first — first token above 12, second token 12 or under. A cell no
    // order can read (`13/13/26`, both tokens above 12) says nothing about
    // the file's order and takes the ordinary skip path, as does a day token
    // above 31.
    if (tradesHistory && cDate >= 0) {
      let accepted = 0;
      let ambiguous = 0;
      let sample: string | null = null;
      for (const r of dataRows) {
        if (!(r[cSymbol] ?? "").trim()) continue;
        if (!/^(b|s)/.test(norm(r[cSide] ?? ""))) continue;
        const raw = String(r[cDate] ?? "").trim();
        const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?!\d)/);
        if (!m) continue;
        if (usDateToIso(raw)) accepted++;
        else if (Number(m[1]) > 12 && Number(m[2]) <= 12) {
          ambiguous++;
          sample ??= raw;
        }
      }
      if (accepted > 0 && ambiguous > 0) {
        return {
          sourceId: broker,
          broker,
          format: "tradebook",
          trades: [],
          warnings: [
            `Nothing was imported: this export's dates are ambiguous. ${ambiguous} row${ambiguous === 1 ? "" : "s"} carr${ambiguous === 1 ? "ies" : "y"} a date whose first token is above 12 (first sample: "${sample}") while other rows read cleanly as m/d/yy, so the file is written day-first and every date Vyuha could read would be read backwards. Vyuha will not import half a book in the wrong order — please report this file so the grammar can be extended.`,
          ],
        };
      }
    }
    const groups = new Map<string, Acc>();
    for (const r of dataRows) {
      const rawSymbol = (r[cSymbol] ?? "").trim();
      if (!rawSymbol) continue;
      // The trailing "NOTE: Data Accurate Till …" line has a symbol cell and a
      // date where the side should be — a row without a Buy/Sell is not a row.
      if (tradesHistory && !/^(b|s)/.test(norm(r[cSide]))) continue;
      let symbol = tradesHistory ? canonicalAngelContract(rawSymbol) : rawSymbol;
      // An Upstox F&O row in the VERIFIED option grammar becomes its contract
      // name BEFORE grouping, so a PE and a CE on the same underlying are two
      // positions, not one. Anything outside the grammar stays flagged.
      let foNote: string | null = null;
      if (cInstrType >= 0 && !isEquityInstrument(r[cInstrType] ?? "")) {
        const read = upstoxOptionContract({
          underlying: rawSymbol,
          instrumentType: r[cInstrType] ?? "",
          strike: cStrike >= 0 ? r[cStrike] ?? "" : "",
          expiry: cExpiry >= 0 ? r[cExpiry] ?? "" : "",
          tradeDate: cDate >= 0 ? r[cDate] ?? "" : "",
        });
        if (read) {
          symbol = read.tradingsymbol;
          foNote = read.note;
        } else {
          foNote =
            `Upstox F&O row: instrument type ${(r[cInstrType] ?? "").trim() || "—"}, ` +
            `strike ${(cStrike >= 0 ? r[cStrike] : "").trim() || "—"}, ` +
            `expiry ${(cExpiry >= 0 ? r[cExpiry] : "").trim() || "—"} — outside the option grammar ` +
            `verified on a real Upstox report (European Call/Put, strike, dd-mm-yyyy expiry); tradingsymbol grammar ` +
            `unverified for this row; check the classification`;
        }
      }
      // v4.7.0 Q4: never coerced — counted (a per-order charge line is not a
      // fill) and named below; its charges go with it.
      if (
        statesCurrencyVenue(cExch >= 0 ? r[cExch] : "") ||
        statesCurrencyVenue(cSeg >= 0 ? r[cSeg] : "") ||
        isCurrencyContract(symbol)
      ) {
        if (toNum(r[cQty]) > 0) refusedCurrency.push(symbol);
        continue;
      }
      sourceRows++;
      const product = cProduct >= 0 ? r[cProduct] : "";
      const key = `${symbol}|${product}`;
      const acc = groups.get(key) ?? {
        symbol,
        isin: cIsin >= 0 ? r[cIsin] || null : null,
        product,
        exch: cExch >= 0 ? r[cExch] : "",
        buyDate: null,
        sellDate: null,
        buyQty: 0, buyVal: 0, sellQty: 0, sellVal: 0,
        executions: [], notes: [],
        charges: null,
      };
      if (tradesHistory && symbol !== rawSymbol) {
        const note = `Angel One contract "${rawSymbol}" read as ${symbol}`;
        if (!acc.notes.includes(note)) acc.notes.push(note);
      }
      const qty = toNum(r[cQty]);
      const side = norm(r[cSide]);
      const price = tradesHistory
        ? toNum(r[side.startsWith("b") ? cBuyPrice : cSellPrice])
        : toNum(r[cPrice]);
      const rawDate = cDate >= 0 ? (r[cDate] || null) : null;
      const date = tradesHistory ? usDateToIso(rawDate) : rawDate;
      // A date cell that names no real calendar day is refused, not guessed —
      // an undated row would be stored with a month above 12 and price at the
      // wrong rate epoch. The row (and its charges) is dropped and counted.
      if (tradesHistory && rawDate && date === null) {
        undatedRows.push(String(rawDate).trim());
        continue;
      }
      const time = tradesHistory ? null : (extractTime(cTime >= 0 ? r[cTime] : null) ?? extractTime(date));
      if (tradesHistory) {
        // Charges are stated PER ROW, including rows with quantity 0 — the
        // flat per-order F&O brokerage lines (₹20 + GST, no Trade ID). Those
        // are money that left the account for this contract, so they are
        // summed into the position's charges and never into its quantity.
        const c: Partial<ChargeBreakdown> = { ...(acc.charges ?? {}) };
        let rowTotal = 0;
        for (const [k, col] of chargeCols) {
          const v = toNum(r[col]);
          c[k] = Math.round(((c[k] ?? 0) + v) * 100) / 100;
          rowTotal += v;
        }
        if (cOther >= 0) rowTotal += toNum(r[cOther]);
        c.total = Math.round(((c.total ?? 0) + rowTotal) * 100) / 100;
        acc.charges = c;
        if (qty <= 0) {
          chargeOnlyRows++;
          groups.set(key, acc);
          continue;
        }
      }
      if (foNote && !acc.notes.includes(foNote)) acc.notes.push(foNote);
      if (side.startsWith("b")) {
        acc.buyQty += qty;
        acc.buyVal += qty * price;
        if (!acc.buyDate) acc.buyDate = date;
      } else {
        acc.sellQty += qty;
        acc.sellVal += qty * price;
        if (!acc.sellDate) acc.sellDate = date;
      }
      // Keep the fill itself, not just its contribution to the average — this
      // is what the staged-position ladder is rebuilt from.
      if (qty > 0) {
        acc.executions.push({
          side: side.startsWith("b") ? "buy" : "sell",
          qty,
          price,
          date,
          time,
        });
      }
      groups.set(key, acc);
    }
    const trades: NormalizedTrade[] = [];
    for (const a of groups.values()) {
      const times = timesBySide(a.buyQty, a.sellQty, a.buyDate, a.sellDate, a.executions);
      // The marker says the stamps are by side; written on a short only, where
      // the old buy/sell reading differed (the consumer guard reads it there).
      const notes = times.opening === "sell" && !a.notes.includes(TIMES_BY_SIDE_NOTE) ? [...a.notes, TIMES_BY_SIDE_NOTE] : a.notes;
      trades.push({
        broker,
        tradingsymbol: a.symbol,
        isin: a.isin,
        buyQty: a.buyQty,
        avgBuyPrice: a.buyQty ? a.buyVal / a.buyQty : 0,
        buyValue: a.buyVal,
        sellQty: a.sellQty,
        avgSellPrice: a.sellQty ? a.sellVal / a.sellQty : 0,
        sellValue: a.sellVal,
        closingPrice: null,
        grossPnl: a.buyQty > 0 && a.sellQty > 0 ? a.sellVal - a.buyVal : 0,
        unrealisedPnl: 0,
        buyDate: a.buyDate,
        entryTime: times.entryTime,
        exitTime: times.exitTime,
        sellDate: a.sellDate,
        productHint: productHint(a.product),
        exchangeHint: exchangeFrom(a.exch),
        sourceFile: ctx.filename,
        executions: a.executions,
        importNotes: notes.length ? notes : null,
        ...(a.charges ? { reportedCharges: a.charges } : {}),
      });
    }
    warnings.push(`${label} tradebook aggregated per tradingsymbol+product; verify F&O classification and re-tag MTF rows once (overrides persist).`);
    // The note AND the stranded-open side channel (`currencyRefusalsOf`, read by
    // app/api/import/route.ts) come from one helper, as for Zerodha files.
    if (!tradesHistory) return withCurrencyRefusals({ sourceId: broker, broker, format: "tradebook", trades, warnings }, refusedCurrency, "fill");

    // ── Trades_History extras: the file's own charges summary ──────────────
    const reported = readChargesSummary(rows.slice(0, h));

    // Conserve to the file's own Total Trade Charges. The per-row figures are
    // Angel's rounded-to-the-paisa statements, and its summary is computed
    // from the unrounded ones: on the real 24-row export the rows sum to
    // 157.76 against a stated 157.79 (GST 22.84 vs 22.85, SEBI 0.00 vs 0.02).
    // The fold above loses nothing — the gap is the broker's own rounding —
    // but a journal that disagrees with the contract note's total by ₹0.03
    // is what the user sees, so the residual goes to the last contract, per
    // head where the summary states the head, and is said on that trade.
    const lastTrade = trades[trades.length - 1];
    if (reported.totalCharges != null && lastTrade?.reportedCharges) {
      const b = lastTrade.reportedCharges;
      const headKeys: [keyof ChargeBreakdown, string][] = [
        ["brokerage", "brokerage"], ["gst", "gst"], ["sttCtt", "stt"], ["sebi", "sebi"],
        ["exchangeTxn", "exchangeTxn"], ["stampDuty", "stamp"], ["ipft", "ipft"],
      ];
      // The fold is CAPPED at the rounding it exists to absorb — one paisa per
      // contract, floor ₹0.05. Above the cap the gap is not rounding: a row the
      // parser DROPPED (an unreadable date) leaves its whole charge bill inside
      // the summary, and folding it moves another contract's money onto
      // whichever position happens to be last while calling it rounding
      // (₹100.12 of BETA's brokerage landed on ALPHA — audit finding 1). Then
      // Vyuha says so and every position keeps the file's own figures.
      const foldCap = Math.max(0.05, trades.length * 0.01);
      const deltas: [keyof ChargeBreakdown, number][] = [];
      for (const [k, rk] of headKeys) {
        if (reported[rk] == null) continue;
        const got = trades.reduce((s, t) => s + (t.reportedCharges?.[k] ?? 0), 0);
        deltas.push([k, Math.round((reported[rk] - got) * 100) / 100]);
      }
      const given = trades.reduce((s, t) => s + (t.reportedCharges?.total ?? 0), 0);
      const residual = Math.round((reported.totalCharges - given) * 100) / 100;
      if (Math.abs(residual) > foldCap || deltas.some(([, d]) => Math.abs(d) > foldCap)) {
        warnings.push(
          `The file's Total Trade Charges (₹${reported.totalCharges}) differ from the positions' own charges (₹${(Math.round(given * 100) / 100).toFixed(2)}) by ₹${Math.abs(residual).toFixed(2)} — more than the ₹${foldCap.toFixed(2)} this file's rounding can explain${
            undatedRows.length > 0
              ? `, and ${undatedRows.length} row${undatedRows.length === 1 ? " was" : "s were"} skipped for an unreadable date`
              : ""
          }, so it was NOT folded into any position. Every position keeps the charges the file states for it.`,
        );
      } else {
        for (const [k, d] of deltas) {
          if (d !== 0) b[k] = Math.round(((b[k] ?? 0) + d) * 100) / 100;
        }
        if (residual !== 0) {
          b.total = Math.round(((b.total ?? 0) + residual) * 100) / 100;
          lastTrade.importNotes = [
            ...(lastTrade.importNotes ?? []),
            `Carries ₹${residual.toFixed(2)} of the file's own rounding so the book's charges equal its Total Trade Charges (₹${reported.totalCharges}) to the paisa — the per-row figures are rounded, the summary is not.`,
          ];
        }
      }
    }
    warnings.push(
      `Angel One Trades_History: ${sourceRows} rows read, ${chargeOnlyRows} of them per-order charge lines (quantity 0) folded into their contract's charges. Charges are the broker's stated figures per row; product comes from Order Type; there are no fill times.`,
    );
    if (undatedRows.length > 0) {
      warnings.push(
        `${undatedRows.length} row${undatedRows.length === 1 ? " was" : "s were"} skipped: the date cell names no real calendar day (first sample: "${undatedRows[0]}"). Vyuha will not guess whether such a file is day-first or month-first — please report it so the grammar can be extended.`,
      );
    }
    if (reported.statedTotalCharges != null && reported.nonTradeCharges != null) {
      warnings.push(
        `The file's Total Charges ₹${reported.statedTotalCharges} includes ₹${reported.nonTradeCharges} of non-trade charges (DP, AMC, interest, pledge) that belong to the ledger, not to these trades.`,
      );
    }
    return withCurrencyRefusals({ sourceId: broker, broker, format: "tradebook", trades, warnings, sourceRows, reported }, refusedCurrency, "fill");
  }

  // ---- Aggregated P&L / holdings report ----
  const cBuyQty = find("buy quantity", "buy qty", "quantity bought");
  const cSellQty = find("sell quantity", "sell qty", "quantity sold");
  const cBuyVal = find("buy value", "buy amount", "buy amt", "total buy value");
  const cSellVal = find("sell value", "sell amount", "sell amt", "total sell value");
  const cBuyAvg = find("buy average", "buy avg", "average buy price", "buy price", "buy rate");
  const cSellAvg = find("sell average", "sell avg", "average sell price", "sell price", "sell rate");
  const cPnl = find("realized p&l", "realised p&l", "realized pnl", "realised pnl", "profit/loss", "net p&l", "total pl", "total p&l", "total p/l", "pnl", "profit");
  // Upstox's realised-P&L report dates both legs of the round trip.
  const cBuyDate = find("buy date");
  const cSellDate = find("sell date");
  // …and states the tax bucket rather than the product. Speculation is the
  // Income-Tax Act's name for an intraday equity trade; Short/Long Term means
  // it was delivered. That is a DERIVED product, flagged as such — the file
  // never says "MIS" or "CNC".
  const cSpeculation = find("speculation");
  const cShortTerm = find("short term");
  const cLongTerm = find("long term");
  const hasTaxBuckets = cSpeculation >= 0 || cShortTerm >= 0 || cLongTerm >= 0;

  const trades: NormalizedTrade[] = [];
  /** v4.7.0 Q4: one entry per refused currency row. */
  const refusedCurrencyRows: string[] = [];
  for (const r of dataRows) {
    const symbol = cSymbol >= 0 ? (r[cSymbol] ?? "").trim() : "";
    if (!symbol) continue;
    const qty = cQty >= 0 ? toNum(r[cQty]) : 0;
    const buyQty = cBuyQty >= 0 ? toNum(r[cBuyQty]) : qty;
    const sellQty = cSellQty >= 0 ? toNum(r[cSellQty]) : qty;
    const buyAvg = cBuyAvg >= 0 ? toNum(r[cBuyAvg]) : 0;
    const sellAvg = cSellAvg >= 0 ? toNum(r[cSellAvg]) : 0;
    const buyVal = cBuyVal >= 0 ? toNum(r[cBuyVal]) : buyQty * buyAvg;
    const sellVal = cSellVal >= 0 ? toNum(r[cSellVal]) : sellQty * sellAvg;
    if (buyQty <= 0 && sellQty <= 0) continue;
    if (statesCurrencyVenue(cExch >= 0 ? r[cExch] : "") || isCurrencyContract(symbol)) {
      refusedCurrencyRows.push(symbol);
      continue;
    }

    let derivedProduct: ProductHint = null;
    let productDerived = false;
    if (cProduct < 0 && hasTaxBuckets) {
      const speculation = cSpeculation >= 0 ? toNum(r[cSpeculation]) : 0;
      const shortTerm = cShortTerm >= 0 ? toNum(r[cShortTerm]) : 0;
      const longTerm = cLongTerm >= 0 ? toNum(r[cLongTerm]) : 0;
      if (speculation !== 0) derivedProduct = "intraday";
      else if (shortTerm !== 0 || longTerm !== 0) derivedProduct = "delivery";
      productDerived = derivedProduct != null;
    }

    trades.push({
      broker,
      tradingsymbol: symbol,
      isin: cIsin >= 0 ? r[cIsin] || null : null,
      buyQty,
      avgBuyPrice: buyAvg || (buyQty ? buyVal / buyQty : 0),
      buyValue: buyVal,
      sellQty,
      avgSellPrice: sellAvg || (sellQty ? sellVal / sellQty : 0),
      sellValue: sellVal,
      closingPrice: null,
      grossPnl: cPnl >= 0 ? toNum(r[cPnl]) : sellVal - buyVal,
      unrealisedPnl: 0,
      buyDate: (cBuyDate >= 0 ? r[cBuyDate] : cDate >= 0 ? r[cDate] : "") || null,
      sellDate: (cSellDate >= 0 ? r[cSellDate] : "") || null,
      productHint: cProduct >= 0 ? productHint(r[cProduct]) : derivedProduct,
      exchangeHint: cExch >= 0 ? exchangeFrom(r[cExch]) : null,
      sourceFile: ctx.filename,
      ...(productDerived
        ? {
            productDerived: true,
            importNotes: [
              "Product derived from the Speculation / Short Term / Long Term columns — the file states a tax bucket, not a product code.",
            ],
          }
        : {}),
    });
  }
  warnings.push(`${label} P&L report is aggregated per scrip; segment/MTF may need re-tagging (overrides persist across re-imports).`);
  return withCurrencyRefusals({ sourceId: broker, broker, format: "pnl-report", trades, warnings }, refusedCurrencyRows, "row");
}

/**
 * `OPTSTK ICICIBANK Sep 29 2026 1550.00 CE (BT)` → `OPT ICICIBANK 29 Sep 2026
 * 1550 CE` — the canonical name the classifier reads (the grammar the Angel
 * SmartAPI puller and the tax P&L parser already build). Index options on BSE
 * come as `BSXOPT SENSEX …`; futures as `FUT…`. Anything that does not match
 * is returned untouched, so a plain equity name is never rewritten.
 */
export function canonicalAngelContract(raw: string): string {
  const m = raw.trim().match(
    /^([A-Z]*(?:OPT|FUT)[A-Z]*)\s+([A-Z0-9&-]+)\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})(?:\s+([\d.]+)\s+(CE|PE))?/i,
  );
  if (!m) return raw.trim();
  const kind = /FUT/i.test(m[1]) ? "FUT" : "OPT";
  const mon = m[3][0].toUpperCase() + m[3].slice(1, 3).toLowerCase();
  const date = `${m[4].padStart(2, "0")} ${mon} ${m[5]}`;
  if (kind === "FUT" || !m[6] || !m[7]) return `FUT ${m[2].toUpperCase()} ${date}`;
  const strike = Number(m[6]);
  return `OPT ${m[2].toUpperCase()} ${date} ${Number.isFinite(strike) ? String(strike) : m[6]} ${m[7].toUpperCase()}`;
}

/** SheetJS renders a date cell as `8/27/26 0:00` (m/d/yy) when read with
 *  raw:false — US order, because that is Excel's default short date. ISO
 *  dates pass through; anything else is left for the committer to refuse.
 *
 *  A cell whose FIRST token is above 12 is not US order at all (`27/08/26` is
 *  day-first), and composing it anyway produced `2026-27-08` — a string the
 *  committer stored verbatim, so a trade sat under a month that does not
 *  exist. That is refused (null) the way `parseGtrDate` refuses a numeric
 *  month above 12, and the caller drops the row rather than guessing which
 *  order the file meant. */
export function usDateToIso(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?!\d)/);
  if (!m) return s;
  const mm = Number(m[1]);
  const dd = Number(m[2]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${yyyy}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

const SUMMARY_KEYS: Record<string, string> = {
  totaltrades: "totalTrades",
  totalcharges: "statedTotalCharges",
  totaltradecharges: "totalCharges",
  totalnontradecharges: "nonTradeCharges",
  brokerage: "brokerage",
  gst: "gst",
  sebitax: "sebi",
  stt: "stt",
  exchangeturnovercharges: "exchangeTxn",
  stampduty: "stamp",
  othercharges: "otherCharges",
  ipftcharges: "ipft",
  dpcharges: "dpCharges",
  interestcharges: "interestCharges",
  monthlyaccountmaintenancecharges: "amc",
  pledgecharges: "pledgeCharges",
};

/** The `Charges Summary` label/value rows above the table. `Total Charges`
 *  is the file's grand total INCLUDING non-trade charges, so it is stored as
 *  `statedTotalCharges`; `totalCharges` is the trade-charges figure the
 *  reconciliation compares against the rows. */
function readChargesSummary(preamble: string[][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of preamble) {
    const key = SUMMARY_KEYS[norm(r[0] ?? "")];
    if (!key || r[1] === undefined || r[1] === "") continue;
    out[key] = toNum(r[1]);
  }
  return out;
}

export const detectAngelOne = (ctx: ParseContext) => detectFor("angelone", /angel|angelone|angelbroking/i, ctx);
export const parseAngelOne = (ctx: ParseContext) => parseFor("angelone", ctx);

export const detectUpstox = (ctx: ParseContext) => detectFor("upstox", /upstox|rksv/i, ctx);
export const parseUpstox = (ctx: ParseContext) => parseFor("upstox", ctx);
