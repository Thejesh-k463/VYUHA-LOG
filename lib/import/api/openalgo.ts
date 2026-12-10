// OpenAlgo ApiImportSource — ONE adapter, EIGHT of Vyuha's ten brokers.
//
// WHY THIS EXISTS
// ---------------
// kite.ts, dhan.ts and angelone.ts are three hand-written pullers, each with
// its own auth ritual (Kite's daily token, Dhan's 24h token, Angel's TOTP
// login) and each covering exactly one broker. OpenAlgo (https://openalgo.in,
// AGPL-3.0, self-hosted) already normalises 35 Indian brokers behind ONE REST
// surface, and the user runs it on their own machine. So this file replaces
// "write a puller per broker" with "write a puller per PROTOCOL": Vyuha talks
// to 127.0.0.1:5000, OpenAlgo talks to the broker, and groww / upstox / paytm
// / kotakneo / fyers gain API auto-import for the first time with no code of their own.
//
// WHAT VYUHA NEVER SEES: the broker credential. OpenAlgo holds it. Vyuha
// stores an OpenAlgo API key and a host URL — both revocable from OpenAlgo's
// own UI without touching the broker account. That is strictly less credential
// exposure than the three native pullers, which hold live broker tokens.
//
// ── The two traps, both coded around ────────────────────────────────────────
//
// 1. `/tradebook` IS TODAY-ONLY, like Kite's /trades. Historical tradebooks
//    stay on the file path. This is the daily auto-pull, nothing more.
//
// 2. `quantity` CANNOT BE TRUSTED. OpenAlgo's own documented sample returns
//    `quantity: 0.0` with `average_price: 1180.1` and `trade_value: 1180.1` —
//    a quantity of zero on an executed trade, with the real size recoverable
//    only as trade_value ÷ average_price. The field is broker-plugin
//    dependent. A zero quantity silently imports a zero-size trade whose
//    charges and P&L are both zero and which no reconciliation would flag, so
//    the quantity is REPAIRED from trade_value when it arrives non-positive,
//    and every repair is counted and surfaced as a warning. Rows that cannot
//    be repaired are REFUSED, not guessed — same posture as the Angel One
//    puller's `refused`.
//
// Charges are not in the response and are not invented: the classify → charges
// → dedup → commit pipeline computes statutory charges as it does for every
// other source, and brokerage stays excluded from the accuracy claim.
//
// ── v4.6.0 W8: the bridge changes under us (LEDGER L-8) ─────────────────────
//
// OpenAlgo shipped 27 releases in 2026 with the API still at /api/v1, several
// changing what `/tradebook` MEANS without changing its shape (research R6,
// VYUHA/LIVE-DESK-RESEARCH/23-BROKERS-OPENALGO-2026-09-25/R6-OPENALGO-UPSTREAM.md):
//
// 3. SANDBOX FILLS. With analyzer mode on, an API tradebook call is routed to
//    the sandbox and answers `{status: "success", data, mode: "analyze"}` —
//    the same envelope as a live answer. The whole response is REFUSED
//    (`sandboxRefusal`); a simulated fill in the journal is a fabricated trade.
// 4. THE VERSION GATE. Groww prices above ₹100 arrived ÷100 before 2.0.2.4;
//    Zerodha MCX quantity was contracts before 2.0.2.6 (VYUHA's convention is
//    UNITS — the Dhan GTR's crude rows reconcile that way); three security
//    fixes (2.0.0.6, 2.0.1.8, 2.0.2.2). A pull from an instance older than
//    `OPENALGO_MIN_VERSION` is refused for EVERY broker (owner ruling
//    2026-09-25). The version comes from `GET /auth/app-info` — documented by
//    OpenAlgo itself (docs/design/30-upgrade-procedure, docs/userguide/
//    remote-mcp.md) and present since 2.0.0.0; a 404 there means older than
//    2.0.0.0, and anything unreadable is refused, never guessed.
// 5. EXCHANGE CODES VYUHA CANNOT PRICE. `NCO` (NSE commodities) and `NCDEX`
//    arrived with 2.0.2.2; a stated exchange `exchangeOf` cannot map is
//    refused with its code named — never filed under NSE or MCX (invariant 6).
// 6. MCX IS NOT QTY × PRICE. On Zerodha MCX `trade_value` is contracts ×
//    price multiplier × price, so trap 2's repair (trade_value ÷ price) would
//    invent a quantity: a zero-quantity MCX row is refused, not repaired.

import { todayIstIso } from "@/lib/domain/trading-day";
import type { NormalizedTrade, ProductHint } from "@/lib/engine/types";
import type { Broker, Exchange } from "@/lib/domain/constants";
import { COMMODITY_UNDERLYINGS, INDEX_UNDERLYINGS, BSE_INDEX_UNDERLYINGS } from "@/lib/domain/constants";
import type { ApiImportSource, ParsedFile } from "@/lib/import/types";

/** One executed trade from OpenAlgo POST /api/v1/tradebook. */
export interface OpenAlgoTradeRow {
  action: string; // BUY | SELL
  symbol: string;
  exchange: string; // NSE | BSE | NFO | BFO | CDS | BCD | MCX
  orderid?: string;
  product: string; // CNC | MIS | NRML | MTF
  quantity: number | string;
  average_price: number | string;
  /** Docs show TIME ONLY ("13:58:03"), but the Dhan plugin returns a full
   *  datetime ("2026-08-26 12:33:07" — verified against a real instance,
   *  2026-08-26). Either shape parses; the DATE is always the pull date. */
  timestamp?: string | null;
  trade_value?: number | string;
}

export interface OpenAlgoCredentials {
  /** OpenAlgo API key (Settings → API Key in the OpenAlgo UI). */
  apiKey: string;
  /** Base URL of the user's OpenAlgo instance, e.g. http://127.0.0.1:5000 */
  host: string;
  /** Which broker the OpenAlgo instance is connected to — the user knows,
   *  because they configured it. Drives per-broker brokerage in the charges
   *  engine, so it is required rather than guessed from the payload. */
  broker: Broker;
}

/**
 * Which of Vyuha's TEN brokers can sit behind an OpenAlgo instance.
 *
 * This table is the whole point of the adapter. The three native pullers cover
 * zerodha / dhan / angelone; this one covers EIGHT of the ten through the
 * same code path, so groww, upstox, paytm, kotakneo and fyers gain API auto-import
 * for the first time without a line of broker-specific code.
 *
 * `broker` is VYUHA's id and it is the load-bearing field: it selects the
 * charge profile, so it must be the real broker and never a near neighbour.
 * The adapter NEVER sends an OpenAlgo broker id anywhere — an OpenAlgo
 * instance is already bound to one broker account before Vyuha calls it.
 * `label` is how OpenAlgo names it in their own broker list, shown so the user
 * can match the dropdown to what they actually configured.
 *
 * `supported: false` is a statement about OpenAlgo's plugin list, not a limit
 * of this file. Flipping one flag is the entire cost of adding a broker the
 * day OpenAlgo ships its plugin.
 */
export interface OpenAlgoBrokerSupport {
  /** Vyuha's broker id — drives the charge profile. */
  broker: Broker;
  /** OpenAlgo's own name for it, so the user can match their setup. */
  label: string;
  supported: boolean;
  /** Why it is unsupported, or what still needs confirming. */
  note?: string;
}

export const OPENALGO_BROKERS: readonly OpenAlgoBrokerSupport[] = [
  { broker: "zerodha", label: "Zerodha", supported: true },
  { broker: "dhan", label: "Dhan", supported: true },
  { broker: "angelone", label: "AngelOne", supported: true },
  { broker: "upstox", label: "Upstox", supported: true },
  { broker: "groww", label: "Groww", supported: true },
  { broker: "paytm", label: "Paytm", supported: true },
  {
    broker: "kotakneo",
    label: "Kotak Securities",
    supported: true,
    note:
      // Answered 2026-09-25 (research R8): OpenAlgo's `kotak` adapter calls the
      // Neo Trade API (`tradeApiLogin`, `/quick/user/trades`). Still no real
      // pull through it has been seen, which is what the note keeps saying.
      "OpenAlgo lists this as 'Kotak Securities'; its adapter is the Kotak Neo Trade API. No real pull through it has been checked yet, so compare the first one against your contract note.",
  },
  {
    broker: "sahi",
    label: "not available",
    supported: false,
    note:
      "OpenAlgo publishes no Sahi plugin. Sahi trades stay on the file-import path; nothing here can reach them.",
  },
  // v4.6.0 W9 (research R6/R7, 2026-09-25): OpenAlgo ships a `fyers` broker
  // plugin. Like Paytm and Groww it is documented, not yet exercised by Vyuha.
  { broker: "fyers", label: "Fyers", supported: true },
  {
    broker: "nuvama",
    label: "not available",
    supported: false,
    note:
      "OpenAlgo has no Nuvama plugin; its 'Nubra (Nuvama)' entry is Zanskar Securities. Nuvama trades stay on the file-import path (the P&L report).",
  },
] as const;

/** The dropdown the UI should render. Supported entries only. */
export function openAlgoBrokerOptions(): OpenAlgoBrokerSupport[] {
  return OPENALGO_BROKERS.filter((b) => b.supported);
}

// ── Multiple OpenAlgo instances ─────────────────────────────────────────────
//
// One OpenAlgo instance fronts ONE broker login, so a user with accounts at
// two brokers runs two instances on two ports (verified live 2026-08-26:
// Upstox on :5000 and Dhan on :5051 on the same machine). Each instance is a
// separate broker_connections row whose `broker` column is `openalgo:<broker>`
// — the underlying broker is the identity, because that is what selects the
// charge profile and what the user thinks of the connection as. One instance
// per underlying broker per account; the legacy id `openalgo` (single-instance
// era) is migrated to this form on read.

export const OPENALGO_ID_PREFIX = "openalgo";

/** `dhan` → `openalgo:dhan` — the broker_connections identity of an instance. */
export function openAlgoConnectionId(underlying: Broker): string {
  return `${OPENALGO_ID_PREFIX}:${underlying}`;
}

/** Anything stored or posted as an OpenAlgo connection — legacy `openalgo` or
 *  `openalgo:<broker>`. */
export function isOpenAlgoConnectionId(id: string): boolean {
  return id === OPENALGO_ID_PREFIX || id.startsWith(`${OPENALGO_ID_PREFIX}:`);
}

/** The underlying broker inside `openalgo:<broker>`, or null for the legacy
 *  bare `openalgo` (whose underlying lives only in its auth blob). */
export function openAlgoUnderlyingOf(id: string): string | null {
  if (!id.startsWith(`${OPENALGO_ID_PREFIX}:`)) return null;
  const rest = id.slice(OPENALGO_ID_PREFIX.length + 1);
  return rest || null;
}

/**
 * Refuse an unsupported broker AT CONSTRUCTION, with the reason.
 *
 * A pull that silently succeeded against the wrong charge profile would
 * produce numbers that look right and are not — precisely the failure the
 * charges-accuracy claim (exchange + SEBI within ₹0.02, tests/lb14-statutory-claim.test.ts) exists to rule out.
 */
export function assertOpenAlgoBroker(broker: Broker): void {
  const entry = OPENALGO_BROKERS.find((b) => b.broker === broker);
  if (!entry) {
    throw new Error(
      `${broker} is not a broker Vyuha knows. Expected one of: ${OPENALGO_BROKERS.map((b) => b.broker).join(", ")}.`,
    );
  }
  if (!entry.supported) {
    throw new Error(`OpenAlgo cannot connect to ${broker}. ${entry.note ?? ""}`.trim());
  }
}

const num = (v: unknown): number => {
  const x = Number(String(v ?? "").replace(/,/g, "").trim());
  return Number.isFinite(x) ? x : 0;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

function productHintOf(product: string): ProductHint {
  const p = String(product ?? "").toUpperCase();
  if (p === "MIS") return "intraday";
  if (p === "CNC") return "delivery";
  if (p === "MTF") return "mtf";
  return null; // NRML (F&O / commodity) — the classifier decides from the symbol
}

/** v4.7.0 Q4 (the Kite rule, builder FE): OpenAlgo's currency-derivative
 *  venues. A fill on either is REFUSED, counted and named — CDS / BCD used to
 *  be folded into NSE / BSE and priced as equity futures (no charge_config row
 *  covers currency, invariant 3). Refused by its own branch, not trap 5's. */
const CURRENCY_EXCHANGES = new Set(["CDS", "BCD"]);
function isCurrencyExchange(exchange: unknown): boolean {
  return CURRENCY_EXCHANGES.has(String(exchange ?? "").trim().toUpperCase());
}

function exchangeOf(exchange: string): Exchange | null {
  const e = String(exchange ?? "").toUpperCase();
  if (e === "NSE" || e === "NFO" || e === "NSE_INDEX") return "NSE";
  if (e === "BSE" || e === "BFO" || e === "BSE_INDEX") return "BSE";
  if (e === "MCX") return "MCX";
  return null;
}

function isMcx(exchange: unknown): boolean {
  return String(exchange ?? "").trim().toUpperCase() === "MCX";
}

/**
 * Why a STATED exchange code is refused (trap 5). Only codes OpenAlgo documents
 * get a specific sentence; any other unmappable code is named as it arrived.
 * An ABSENT exchange is not refused here — it keeps a null hint and the
 * classifier decides, as before W8.
 */
const UNPRICEABLE_EXCHANGE: Record<string, string> = {
  NCO: "NSE's commodity segment (OpenAlgo's code NCO) — Vyuha has no charge rows for commodity contracts on NSE, and filing them under NSE or MCX would price them on the wrong exchange",
  NCDEX: "NCDEX, the agricultural-commodity exchange — Vyuha has no NCDEX charge rows",
};

/** The refusal reason for a stated exchange Vyuha cannot price, or null. */
export function unpriceableExchange(exchange: unknown): string | null {
  const e = String(exchange ?? "").trim().toUpperCase();
  if (!e || exchangeOf(e) !== null || isCurrencyExchange(e)) return null;
  return UNPRICEABLE_EXCHANGE[e] ?? `the exchange code ${e}, which Vyuha has no charge rows for`;
}

/** "13:58:03" or "2026-08-26 12:33:07" → "13:58" / "12:33". Anything else →
 *  null, never a fabricated session. The datetime shape is what the Dhan
 *  plugin actually sends, against the docs' time-only sample. */
function hhmm(timestamp: string | null | undefined): string | null {
  const m = /(?:^|\s)(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(timestamp ?? "").trim());
  if (!m) return null;
  return `${m[1]!.padStart(2, "0")}:${m[2]}`;
}

const MON: Record<string, string> = {
  JAN: "Jan", FEB: "Feb", MAR: "Mar", APR: "Apr", MAY: "May", JUN: "Jun",
  JUL: "Jul", AUG: "Aug", SEP: "Sep", OCT: "Oct", NOV: "Nov", DEC: "Dec",
};

const INDEX_SET = new Set<string>(INDEX_UNDERLYINGS);
const BSE_INDEX_SET = new Set<string>(BSE_INDEX_UNDERLYINGS);
const COMMODITY_SET = new Set<string>(COMMODITY_UNDERLYINGS);

/** A derivative exchange as OpenAlgo names it. Currency (CDS/BCD) is
 *  deliberately excluded — Vyuha has no currency segment vocabulary. */
function isDerivativeExchange(exchange: string): boolean {
  const e = String(exchange ?? "").toUpperCase();
  return e === "NFO" || e === "BFO" || e === "MCX";
}

/**
 * Canonicalise an OpenAlgo derivative symbol for the classifier.
 *
 * OpenAlgo's documented symbology is compact — `SENSEX27AUG2677400PE`,
 * `NIFTY29SEP26FUT` — which `parseInstrumentName` does not read, so every F&O
 * execution used to fall through to the equity branch and be charged equity
 * STT (the same defect the Dhan API adapter had; both found on the first real
 * F&O pull, 2026-08-26). The derivative FACT comes from the stated exchange
 * (NFO/BFO/MCX); only the contract details are parsed from the symbol, and a
 * symbol that will not parse keeps its raw name and is REPORTED, not guessed.
 *
 * Returns the canonical `OPT`/`FUT` name, or null for a non-derivative
 * exchange or an unparseable symbol.
 */
export function canonicalOpenAlgoSymbol(symbol: string, exchange: string): string | null {
  if (!isDerivativeExchange(exchange)) return null;
  const s = String(symbol ?? "").trim().toUpperCase();

  const opt = /^([A-Z][A-Z0-9&-]*?)(\d{2})([A-Z]{3})(\d{2})(\d+(?:\.\d+)?)(CE|PE)$/.exec(s);
  if (opt) {
    const mon = MON[opt[3]!];
    if (mon) return `OPT ${opt[1]} ${opt[2]} ${mon} 20${opt[4]} ${opt[5]} ${opt[6]}`;
  }
  const fut = /^([A-Z][A-Z0-9&-]*?)(\d{2})([A-Z]{3})(\d{2})FUT$/.exec(s);
  if (fut) {
    const mon = MON[fut[3]!];
    if (mon) return `FUT ${fut[1]} ${fut[2]} ${mon} 20${fut[4]}`;
  }
  return null;
}

/**
 * Detect a symbol whose underlying contradicts its stated exchange — a silver
 * option on NFO, an index option on MCX. A real instance mis-symbolled a PIIND
 * call as `SILVERM23NOV26236750PE` on NFO (2026-08-26). Such a row is REFUSED
 * with a warning naming it: its identity is corrupt, so there is no honest
 * charge profile for it (the engine proved this — commodity_option on NSE has
 * no charge_config row and never will), and a trade booked under a wrong
 * identity is worse than an absent trade the warning tells the user to import
 * from the broker's own record.
 */
export function underlyingExchangeConflict(underlying: string, exchange: string): string | null {
  const e = String(exchange ?? "").toUpperCase();
  if (COMMODITY_SET.has(underlying) && (e === "NFO" || e === "BFO")) {
    return `${underlying} is a commodity underlying but arrived on ${e}`;
  }
  if ((INDEX_SET.has(underlying) || BSE_INDEX_SET.has(underlying)) && e === "MCX") {
    return `${underlying} is an index underlying but arrived on MCX`;
  }
  return null;
}

/**
 * Recover the executed quantity.
 *
 * Returns the quantity, or `null` when the row carries no recoverable size.
 * `trade_value ÷ average_price` is the fallback because OpenAlgo's own sample
 * response ships quantity 0 on a real fill. A near-integer result is snapped
 * (float division of ₹ amounts does not land exactly); a result that is not
 * near an integer is returned as-is so a genuinely fractional broker figure is
 * not silently rounded into a different trade.
 */
export function recoverQuantity(row: OpenAlgoTradeRow): { qty: number; repaired: boolean } | null {
  const stated = num(row.quantity);
  if (stated > 0) return { qty: stated, repaired: false };
  // Trap 6: on MCX trade_value is not quantity × price, so the division below
  // would invent a size. No repair — the row is refused.
  if (isMcx(row.exchange)) return null;

  const value = num(row.trade_value);
  const price = num(row.average_price);
  if (!(value > 0) || !(price > 0)) return null;

  const derived = value / price;
  if (!(derived > 0) || !Number.isFinite(derived)) return null;
  const snapped = Math.round(derived);
  const qty = Math.abs(derived - snapped) < 0.01 && snapped > 0 ? snapped : derived;
  return { qty, repaired: true };
}

interface Agg {
  symbol: string;
  /** Canonical OPT/FUT name for a derivative, when the symbol parsed. */
  canonical: string | null;
  /** Identity is corrupt (underlying contradicts exchange) — never emitted. */
  suspect: boolean;
  /** Per-position caveats: unparseable F&O symbol, underlying/exchange conflict. */
  notes: string[];
  product: string;
  exchange: Exchange | null;
  buyQty: number;
  buyValue: number;
  sellQty: number;
  sellValue: number;
  entryTime: string | null;
  exitTime: string | null;
}

export interface OpenAlgoNormalizeResult {
  trades: NormalizedTrade[];
  /** Rows whose quantity had to be derived from trade_value ÷ average_price. */
  repaired: number;
  /** Rows dropped because no size was recoverable at all. */
  refused: number;
  /** Position-level caveats worth showing before a commit: an F&O symbol that
   *  would not parse, or an underlying that contradicts its exchange. */
  notes: string[];
  /** W8 trap 5: rows refused per stated exchange code Vyuha cannot price. */
  refusedByExchange: Record<string, number>;
  /** W8 trap 6: MCX rows that arrived with no quantity (never repaired). */
  refusedMcxNoQuantity: number;
  /** v4.7.0 Q4: one entry per refused CDS / BCD fill, its symbol as it would
   *  have been stored — the route counts and names them and looks for one
   *  still open (review R5). Always set by `normalizeOpenAlgoTrades`; optional
   *  so a result built before v4.7.0 still type-checks. */
  refusedCurrency?: string[];
}

/**
 * Aggregate executions into one NormalizedTrade per symbol+product.
 *
 * `tradeDate` is supplied by the caller (the pull date) because the endpoint
 * returns a TIME with no date — exactly the shape the Angel One puller already
 * handles. Both legs carry that same date, which is correct for a today-only
 * endpoint and is why this is a daily pull rather than a backfill.
 */
export function normalizeOpenAlgoTrades(
  rows: OpenAlgoTradeRow[],
  broker: Broker,
  tradeDate: string,
): OpenAlgoNormalizeResult {
  const groups = new Map<string, Agg>();
  let repaired = 0;
  let refused = 0;
  const refusedByExchange: Record<string, number> = {};
  let refusedMcxNoQuantity = 0;
  const refusedCurrency: string[] = [];
  /** Symbols whose stated MCX trade value disagrees with qty × price. */
  const mcxValueNoted = new Set<string>();

  for (const row of rows ?? []) {
    if (!row || !row.symbol) {
      refused += 1;
      continue;
    }
    if (isCurrencyExchange(row.exchange)) {
      refusedCurrency.push(row.symbol);
      continue;
    }
    if (unpriceableExchange(row.exchange)) {
      const code = String(row.exchange).trim().toUpperCase();
      refusedByExchange[code] = (refusedByExchange[code] ?? 0) + 1;
      continue;
    }
    if (isMcx(row.exchange) && !(num(row.quantity) > 0)) {
      refusedMcxNoQuantity += 1;
      continue;
    }
    const size = recoverQuantity(row);
    if (!size) {
      refused += 1;
      continue;
    }
    if (size.repaired) repaired += 1;

    const price = num(row.average_price);
    if (!(price > 0)) {
      refused += 1;
      continue;
    }

    const key = `${row.symbol}|${String(row.product ?? "").toUpperCase()}`;
    let g = groups.get(key);
    if (!g) {
      const canonical = canonicalOpenAlgoSymbol(row.symbol, String(row.exchange ?? ""));
      const notes: string[] = [];
      let suspect = false;
      if (!canonical && isDerivativeExchange(String(row.exchange ?? ""))) {
        notes.push(
          `${row.symbol} arrived on ${String(row.exchange).toUpperCase()} (a derivative exchange) but does not parse as an option or future — imported with its raw name; check its segment and charges.`,
        );
      }
      if (canonical) {
        const conflict = underlyingExchangeConflict(canonical.split(" ")[1]!, String(row.exchange ?? ""));
        if (conflict) {
          suspect = true;
          notes.push(
            `REFUSED — suspect symbol ${row.symbol}: ${conflict}. OpenAlgo has mislabelled a real trade this way before, and a trade booked under a corrupt identity cannot be charged honestly. Import this trade from the broker's own API or file instead.`,
          );
        }
      }
      g = {
        symbol: row.symbol,
        canonical,
        suspect,
        notes,
        product: String(row.product ?? "").toUpperCase(),
        exchange: exchangeOf(row.exchange),
        buyQty: 0,
        buyValue: 0,
        sellQty: 0,
        sellValue: 0,
        entryTime: null,
        exitTime: null,
      } satisfies Agg;
    }

    const value = size.qty * price;
    // Trap 6, the positive-quantity half: the row imports at qty × price (the
    // same convention as every other source), but when OpenAlgo's own trade
    // value disagrees the contract is quoted per a different unit than it is
    // traded in, and the turnover charges will be off — said, not hidden.
    const statedValue = num(row.trade_value);
    if (isMcx(row.exchange) && statedValue > 0 && Math.abs(statedValue - value) > Math.max(1, value * 0.005) && !mcxValueNoted.has(row.symbol)) {
      mcxValueNoted.add(row.symbol);
      g.notes.push(
        `${row.symbol} (MCX): OpenAlgo states a trade value of ₹${r2(statedValue)} where quantity × price is ₹${r2(value)} — the contract is priced per a different unit than it trades in. Vyuha values it at quantity × price, so check its turnover charges against the contract note.`,
      );
    }
    const at = hhmm(row.timestamp);
    if (String(row.action ?? "").toUpperCase() === "BUY") {
      g.buyQty += size.qty;
      g.buyValue += value;
      if (at && (g.entryTime == null || at < g.entryTime)) g.entryTime = at;
    } else {
      g.sellQty += size.qty;
      g.sellValue += value;
      if (at && (g.exitTime == null || at > g.exitTime)) g.exitTime = at;
    }
    groups.set(key, g);
  }

  const trades = [...groups.values()].filter((g) => !g.suspect).map((g): NormalizedTrade => {
    const closedQty = Math.min(g.buyQty, g.sellQty);
    const gross =
      closedQty > 0 && g.buyQty > 0 && g.sellQty > 0
        ? r2((g.sellValue / g.sellQty - g.buyValue / g.buyQty) * closedQty)
        : 0;
    return {
      broker,
      tradingsymbol: g.canonical ?? g.symbol,
      isin: null,
      buyQty: g.buyQty,
      avgBuyPrice: g.buyQty > 0 ? r2(g.buyValue / g.buyQty) : 0,
      buyValue: r2(g.buyValue),
      sellQty: g.sellQty,
      avgSellPrice: g.sellQty > 0 ? r2(g.sellValue / g.sellQty) : 0,
      sellValue: r2(g.sellValue),
      closingPrice: null,
      grossPnl: gross,
      unrealisedPnl: 0,
      buyDate: g.buyQty > 0 ? tradeDate : null,
      sellDate: g.sellQty > 0 ? tradeDate : null,
      productHint: productHintOf(g.product),
      exchangeHint: g.exchange,
      sourceFile: "openalgo-api",
      entryTime: g.entryTime,
      exitTime: g.exitTime,
      importNotes: g.notes.length ? g.notes : null,
    };
  });

  const notes = [...groups.values()].flatMap((g) => g.notes);
  return { trades, repaired, refused, notes, refusedByExchange, refusedMcxNoQuantity, refusedCurrency };
}

/** Normalise a user-typed host into a base URL, or throw with a usable message. */
export function normalizeHost(host: string): string {
  const raw = String(host ?? "").trim();
  if (!raw) throw new Error("OpenAlgo host is required, e.g. http://127.0.0.1:5000");
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`Not a valid OpenAlgo host: ${raw}. Expected something like http://127.0.0.1:5000`);
  }
  return `${url.protocol}//${url.host}`;
}

/**
 * OpenAlgo's default WebSocket port (v4.7.0 C7, design D2 / review R6 d) — its
 * `.sample.env` `WEBSOCKET_PORT='8765'` (research R11 C1–C2). THE ONE PLACE the
 * number is written: every copy that names the streaming port interpolates this
 * constant (or is pinned equal to it).
 */
export const OPENALGO_WS_PORT = 8765;

/**
 * Is a URL's `hostname` this machine's loopback? THE SAME RULE as
 * `isLocalOpenAlgoHost` in lib/domain/openalgo-disclosure.ts (localhost,
 * 127.0.0.0/8, ::1) — restated, not imported, because that module imports
 * `OPENALGO_WS_PORT` from THIS one at its top level (`OPENALGO_FEED_ITEMS`), and
 * the import back would be an ESM cycle whose outcome depends on which module
 * the bundle loads first. tests/openalgo-gate.test.ts pins the two equal over
 * a host table, so they cannot drift apart unseen.
 */
function isLoopbackHostname(hostname: string): boolean {
  const h = String(hostname ?? "").toLowerCase();
  if (h === "localhost" || h === "::1" || h === "[::1]") return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** The plain reason a streaming address on another machine is refused with. */
const STREAM_SAME_MACHINE = "The streaming address must be on the same machine as the bridge address";

/**
 * Validate a user-typed OpenAlgo streaming address against the saved bridge
 * address, or THROW with a plain reason (owner answer D2', 2026-10-05).
 *
 * WHY IT EXISTS: OpenAlgo's REST and WebSocket ports are configured
 * independently (R11 C3), and two instances on one machine cannot both sit on
 * the default 8765 — the owner's own Upstox and Dhan instances stream on 4051
 * and 4052. So the user may paste the instance's `WEBSOCKET_URL`. What they may
 * NOT do is point the stream at a different machine: the API key travels in the
 * authenticate message, and the disclosure promises it goes only to the host
 * they saved. Hence: scheme `ws:` or `wss:` (a missing scheme reads as `ws://`),
 * no user name or password, and a hostname EQUAL to the bridge host's
 * (case-folded by `URL`; an IPv6 literal keeps its brackets on both sides) OR
 * both hostnames loopback (v4.7.0 audit UJ-6, review R9): `localhost`,
 * `127.0.0.0/8` and `::1` are one machine, so a bridge saved as
 * `http://localhost:5000` accepts `ws://127.0.0.1:8765`. A LAN IP against a
 * loopback bridge is still refused — that IS another address on the wire.
 * The path is kept (a reverse proxy exposes the stream at `/ws`, R11 C6); a
 * query string or fragment is dropped.
 */
export function normalizeOpenAlgoStreamUrl(wsUrl: string, host: string): string {
  const raw = String(wsUrl ?? "").trim();
  if (!raw) throw new Error("The streaming address is empty — leave the box empty to use OpenAlgo's default.");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `ws://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`Not a valid streaming address: ${raw}. Expected OpenAlgo's WEBSOCKET_URL, e.g. ws://127.0.0.1:${OPENALGO_WS_PORT}`);
  }
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new Error(
      `The streaming address must start with ws:// or wss:// (OpenAlgo's WEBSOCKET_URL), e.g. ws://127.0.0.1:${OPENALGO_WS_PORT} — not ${url.protocol}//`,
    );
  }
  if (url.username || url.password) throw new Error("The streaming address must not carry a user name or password.");
  const bridge = new URL(normalizeHost(host));
  const sameName = url.hostname.toLowerCase() === bridge.hostname.toLowerCase();
  if (!sameName && !(isLoopbackHostname(url.hostname) && isLoopbackHostname(bridge.hostname))) {
    throw new Error(`${STREAM_SAME_MACHINE} (${bridge.hostname}), not ${url.hostname}.`);
  }
  const path = url.pathname === "/" ? "" : url.pathname;
  return `${url.protocol}//${url.host}${path}`;
}

/**
 * The ONE source of the URL the live feed's socket opens (review R6 b —
 * `tests/egress-guard.test.ts` pins that `lib/quotes/openalgo-stream.ts` binds
 * its constructor argument from this call and nothing else).
 *
 * A stored `wsUrl` wins when present (re-validated against the host: a stored
 * value that no longer matches gives NO stream rather than a guessed one);
 * otherwise `ws://<the saved host's hostname>:${OPENALGO_WS_PORT}` — only the
 * hostname is reused, never the REST port. An `https://` bridge with no stored
 * `wsUrl` → null: it sits behind a reverse proxy (R11 C6), whose streaming path
 * Vyuha cannot guess, so the feed polls and says why. An unreadable host → null.
 */
export function openAlgoStreamUrl(host: string, wsUrl?: string | null): string | null {
  try {
    if (wsUrl != null && String(wsUrl).trim() !== "") return normalizeOpenAlgoStreamUrl(String(wsUrl), host);
    const bridge = new URL(normalizeHost(host));
    if (bridge.protocol !== "http:") return null;
    return `ws://${bridge.hostname}:${OPENALGO_WS_PORT}`;
  } catch {
    return null;
  }
}

/** OpenAlgo's success envelope. `mode` is present on a SANDBOX answer (trap 3). */
interface OpenAlgoEnvelope<T> {
  data: T;
  mode?: unknown;
}

async function openAlgoPost<T>(
  creds: OpenAlgoCredentials,
  path: string,
  extra: Record<string, unknown> = {},
): Promise<OpenAlgoEnvelope<T>> {
  const base = normalizeHost(creds.host);
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apikey: creds.apiKey, ...extra }),
      cache: "no-store",
    });
  } catch (e) {
    // The single most common failure by far: OpenAlgo simply is not running.
    throw new Error(
      `Cannot reach OpenAlgo at ${base} (${(e as Error).message}). Start your OpenAlgo instance and confirm the host in Settings.`,
    );
  }

  const json = (await res.json().catch(() => null)) as
    | { status?: string; data?: unknown; message?: string; mode?: unknown }
    | null;

  if (res.status === 429) {
    throw new Error("OpenAlgo rate limit hit (429). The default is 50 requests/second — retry in a moment.");
  }
  if (!res.ok || !json || json.status !== "success") {
    const why = json?.message ?? `HTTP ${res.status}`;
    const hint =
      res.status === 403 || res.status === 401
        ? " (wrong API key? Copy it again from OpenAlgo → API Key.)"
        : "";
    throw new Error(`OpenAlgo /${path}: ${why}${hint}`);
  }
  return { data: json.data as T, mode: json.mode };
}

/**
 * Trap 3: the refusal for a tradebook answered from OpenAlgo's SANDBOX, or null
 * for a live answer. A live answer carries no `mode`; "live" is accepted too.
 * Any other value — "analyze", or a mode this file has never seen — is refused:
 * a fill Vyuha cannot prove is real never enters the journal.
 */
export function sandboxRefusal(mode: unknown): string | null {
  if (mode == null) return null;
  const m = String(mode).trim().toLowerCase();
  if (m === "" || m === "live") return null;
  if (m === "analyze") {
    return "OpenAlgo is in Analyzer (sandbox) mode, so its tradebook holds SIMULATED fills, not your broker's — nothing was imported. Switch OpenAlgo back to Live mode (the Analyzer toggle in its dashboard), then pull again.";
  }
  return `OpenAlgo answered the tradebook in a mode Vyuha does not recognise ("${String(mode)}"), so nothing was imported — only a live answer is trusted as your broker's fills.`;
}

/** POST /api/v1/tradebook — today's executed trades. Throws on a sandbox answer. */
export async function fetchOpenAlgoTradebook(creds: OpenAlgoCredentials): Promise<OpenAlgoTradeRow[]> {
  const { data, mode } = await openAlgoPost<OpenAlgoTradeRow[]>(creds, "tradebook");
  const sandbox = sandboxRefusal(mode);
  if (sandbox) throw new Error(sandbox);
  return Array.isArray(data) ? data : [];
}

// ── Trap 4: the version gate ────────────────────────────────────────────────

/** The oldest OpenAlgo Vyuha pulls from (owner rulings B3 + 2026-09-25). */
export const OPENALGO_MIN_VERSION = "2.0.2.6";

/** The upgrade, as OpenAlgo's own upgrade guide gives it (R6 §2, docs.openalgo.in). */
export const OPENALGO_UPGRADE_STEPS =
  "stop OpenAlgo and back up its folder (the db folder and .env), then run git pull, uv sync and uv run upgrade/migrate_all.py in it (on Windows, install\\update.bat does the same), and start it again. Never copy .sample.env over an existing .env";

/** "2.0.2.6" → [2, 0, 2, 6]; anything that is not 2–4 dotted numbers → null. */
export function parseOpenAlgoVersion(v: unknown): number[] | null {
  const m = /^\s*v?(\d+(?:\.\d+){1,3})\s*$/i.exec(String(v ?? ""));
  return m ? m[1]!.split(".").map(Number) : null;
}

/** Negative when a < b, 0 when equal, positive when a > b (missing parts are 0). */
export function compareOpenAlgoVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export type OpenAlgoVersionRead =
  | { state: "ok"; version: string }
  /** Nothing answered at all — OpenAlgo stopped, or a wrong host/port. Not a version fact. */
  | { state: "unreachable"; reason: string }
  /** `base` answered 404 for `/auth/app-info` — every release since 2.0.0.0 serves it,
   *  so it is an older OpenAlgo OR not OpenAlgo at all (a port typo). */
  | { state: "pre-2.0"; base?: string }
  | { state: "unreadable"; reason: string };

/**
 * Read the running version from `GET /auth/app-info` — `{status, version,
 * name}`, no API key, documented by OpenAlgo's own upgrade procedure ("Open
 * `/auth/app-info` and verify the expected application version"). Never throws.
 */
export async function readOpenAlgoVersion(host: string, fetchImpl: typeof fetch = fetch): Promise<OpenAlgoVersionRead> {
  let base: string;
  try {
    base = normalizeHost(host);
  } catch (e) {
    return { state: "unreadable", reason: (e as Error).message };
  }
  let res: Response;
  try {
    res = await fetchImpl(`${base}/auth/app-info`, { method: "GET", cache: "no-store" });
  } catch (e) {
    return { state: "unreachable", reason: `Cannot reach OpenAlgo at ${base} (${(e as Error).message})` };
  }
  if (res.status === 404) return { state: "pre-2.0", base };
  if (!res.ok) return { state: "unreadable", reason: `/auth/app-info answered HTTP ${res.status}` };
  const json = (await res.json().catch(() => null)) as { version?: unknown } | null;
  if (!parseOpenAlgoVersion(json?.version)) {
    return { state: "unreadable", reason: "/auth/app-info answered without a version Vyuha can read" };
  }
  return { state: "ok", version: String(json!.version).trim().replace(/^v/i, "") };
}

export interface OpenAlgoVersionVerdict {
  ok: boolean;
  /** The version as OpenAlgo stated it, or null when none was read. */
  version: string | null;
  /** Why a pull is refused, with the fix — null when `ok`. */
  message: string | null;
}

/** Pure: is this instance new enough to pull from? `broker` sharpens the reason. */
export function openAlgoVersionVerdict(read: OpenAlgoVersionRead, broker?: Broker): OpenAlgoVersionVerdict {
  const fix = `Upgrade OpenAlgo to ${OPENALGO_MIN_VERSION} or later first: ${OPENALGO_UPGRADE_STEPS}.`;
  // A stopped instance or a wrong port says nothing about the VERSION — the
  // same sentence the tradebook call gives when nothing answers, no upgrade advice.
  if (read.state === "unreachable") {
    return {
      ok: false,
      version: null,
      message: `${read.reason}. Start your OpenAlgo instance and confirm the host and port in Import → OpenAlgo; nothing was pulled.`,
    };
  }
  if (read.state === "unreadable") {
    return {
      ok: false,
      version: null,
      message: `Vyuha could not read your OpenAlgo's version (${read.reason}), so nothing was pulled — releases older than ${OPENALGO_MIN_VERSION} import some brokers' fills at the wrong price or size. If OpenAlgo is running, ${fix}`,
    };
  }
  if (read.state === "pre-2.0") {
    return {
      ok: false,
      version: null,
      message: `The server at ${read.base ?? "the saved host"} does not answer /auth/app-info, which every OpenAlgo release since 2.0.0.0 (January 2026) does — so it is either not OpenAlgo (check the host and port in Import → OpenAlgo) or an OpenAlgo older than ${OPENALGO_MIN_VERSION}. Nothing was pulled. If it is OpenAlgo: ${fix}`,
    };
  }
  const running = parseOpenAlgoVersion(read.version)!;
  if (compareOpenAlgoVersions(running, parseOpenAlgoVersion(OPENALGO_MIN_VERSION)!) >= 0) {
    return { ok: true, version: read.version, message: null };
  }
  const why =
    broker === "groww"
      ? " Before 2.0.2.4 its Groww plugin reported every fill above ₹100 at one hundredth of its price."
      : broker === "zerodha"
        ? " Before 2.0.2.6 its Zerodha plugin reported MCX quantity in contracts, not units."
        : " Older releases carry fixed security holes and tradebook bugs.";
  return {
    ok: false,
    version: read.version,
    message: `Your OpenAlgo is ${read.version}, older than ${OPENALGO_MIN_VERSION}, so nothing was pulled.${why} ${fix}`,
  };
}

/**
 * The LIVE FEED's reading of the same version (spec W8: "the feed warns"). Prices
 * keep flowing — the upstream bugs are in the tradebook, not in quotes — but the
 * user is told the pull will refuse and how to fix it. Null when new enough.
 */
export function openAlgoFeedVersionWarning(read: OpenAlgoVersionRead): string | null {
  if (openAlgoVersionVerdict(read).ok) return null;
  const which =
    read.state === "ok"
      ? `Your OpenAlgo is ${read.version}, older than ${OPENALGO_MIN_VERSION}`
      : read.state === "pre-2.0"
        ? `Your OpenAlgo is older than 2.0.0.0 (it does not answer /auth/app-info)`
        : `Vyuha could not read your OpenAlgo's version (${read.reason})`; // unreachable or unreadable
  return `${which}: prices still update, but trade pulls are refused until it is upgraded to ${OPENALGO_MIN_VERSION} or later — ${OPENALGO_UPGRADE_STEPS}.`;
}

/** The pull's gate: resolves to the running version, or throws the refusal. */
export async function assertOpenAlgoVersion(creds: OpenAlgoCredentials, fetchImpl: typeof fetch = fetch): Promise<string> {
  const verdict = openAlgoVersionVerdict(await readOpenAlgoVersion(creds.host, fetchImpl), creds.broker);
  if (!verdict.ok) throw new Error(verdict.message!);
  return verdict.version!;
}

export function openAlgoImportSource(creds: OpenAlgoCredentials): ApiImportSource {
  assertOpenAlgoBroker(creds.broker);
  return {
    id: "openalgo-api",
    label: "OpenAlgo (today's executions)",
    broker: creds.broker,
    kind: "api",
    async fetchTrades(opts: { from?: string; to?: string } = {}) {
      const date = opts.to ?? opts.from ?? todayIstIso();
      await assertOpenAlgoVersion(creds);
      return normalizeOpenAlgoTrades(await fetchOpenAlgoTradebook(creds), creds.broker, date).trades;
    },
  };
}

/** Wrap an OpenAlgo pull in the ParsedFile shape preview/commit expects. */
export function toParsedFile(broker: Broker, result: OpenAlgoNormalizeResult, notes: string[] = []): ParsedFile {
  const warnings: string[] = [];
  // v4.6.0 audit DA-8: "no executions" is said only when NOTHING was refused.
  // When every row was refused, the day had executions — the lines below say
  // why each was dropped, and this line must not contradict them.
  // v4.7.0 Q4: refused currency fills count here; their sentence (and any
  // stranded-open note) is composed by the route and arrives in `notes`.
  const refusedRows =
    result.refused +
    Object.values(result.refusedByExchange ?? {}).reduce((a, n) => a + n, 0) +
    (result.refusedMcxNoQuantity ?? 0) +
    (result.refusedCurrency?.length ?? 0);
  if (result.trades.length === 0 && refusedRows === 0) {
    warnings.push(
      "OpenAlgo returned no executions for today — /tradebook only covers the current trading day. Use the file import for older trades.",
    );
  } else if (result.trades.length === 0) {
    warnings.push(
      `OpenAlgo returned executions for today, but ${refusedRows === 1 ? "its one row was" : `all ${refusedRows} rows were`} refused — nothing can be imported from this pull. The reasons follow.`,
    );
  }
  if (result.repaired > 0) {
    warnings.push(
      `${result.repaired} row${result.repaired === 1 ? "" : "s"} arrived with quantity 0 and had the size recovered from trade value ÷ average price. Check the sizes against your broker's contract note before committing.`,
    );
  }
  if (result.refused > 0) {
    warnings.push(
      `${result.refused} row${result.refused === 1 ? " was" : "s were"} skipped: no usable quantity or price. Nothing was guessed.`,
    );
  }
  for (const [code, n] of Object.entries(result.refusedByExchange ?? {})) {
    warnings.push(
      `REFUSED — ${n} row${n === 1 ? "" : "s"} on ${unpriceableExchange(code)}. Nothing was imported for ${n === 1 ? "it" : "them"}; add these trades from the broker's contract note if you need them in the journal.`,
    );
  }
  if (result.refusedMcxNoQuantity > 0) {
    const n = result.refusedMcxNoQuantity;
    warnings.push(
      `REFUSED — ${n} MCX row${n === 1 ? "" : "s"} arrived with quantity 0. On MCX the trade value is not quantity × price, so the size cannot be recovered from it; nothing was guessed. Import ${n === 1 ? "this trade" : "these trades"} from the broker's own file.`,
    );
  }
  warnings.push(...result.notes, ...notes);
  return {
    sourceId: "openalgo-api",
    broker,
    format: "api",
    trades: result.trades,
    warnings,
  };
}
