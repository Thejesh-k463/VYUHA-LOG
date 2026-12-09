// THE NSE F&O CONTRACT KEY (PURE, no DB/React) — v4.9.0 W2, FE-02.
//
// One key that a JOURNAL ROW and a ROW OF NSE'S F&O BHAVCOPY
// (`BhavCopy_NSE_FO_0_0_0_<YYYYMMDD>_F_0000.csv`) both produce, so a stored
// contract mark (`fo_contract_marks`, migration 0085) can price an open option
// or future. It is built from the STRUCTURED columns — underlying `symbol`,
// `instrumentType`, `expiry`, `strike`, `optionType` — never from the
// `tradingsymbol`: brokers spell one contract five ways (see the header of
// `lib/import/contract-key.ts`, the import-side MONTH key that pairs names;
// that one is a different question and keeps its own function).
//
// The four traps the design review found (W2-B-REVISE FE-02):
//   1. a broker tradingsymbol never equals NSE's FinInstrmNm → structured fields;
//   2. a holiday-shifted expiry: NSE states the scheduled `XpryDt` AND the
//      actual `FininstrmActlXpryDt`; a journal row may carry either, so a file
//      row is indexed under BOTH (`foRowContractKeys`);
//   3. a REAL strike: 24000.0 and 24000 must be one contract → integer PAISE;
//   4. STO/IDO and STF/IDF: a journal row does not know whether its underlying
//      is an index or a stock, so the key carries the KIND (OPT | FUT) only.
//
// NO KEY (null) — the caller prints a dash and "not in the NSE file", it never
// guesses: an equity; an expiry that is not an ISO day; an option without a
// strike or CE/PE; any exchange other than NSE (MCX, BSE); a BSE-listed index
// underlying (SENSEX, BANKEX) even when a row mis-states NSE.

import { BSE_INDEX_UNDERLYINGS } from "@/lib/domain/constants";

const BSE_ONLY: ReadonlySet<string> = new Set(BSE_INDEX_UNDERLYINGS);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The journal columns the key reads (a structural subset of `Trade`). */
export interface ContractKeyInput {
  symbol: string | null;
  instrumentType: string | null;
  exchange?: string | null;
  expiry: string | null;
  strike: number | null;
  optionType: string | null;
}

/** A REAL strike as an integer paise key (24000.0 and 24000 → 2400000). */
export function strikeToPaise(strike: number): number {
  return Math.round(strike * 100);
}

function build(kind: "OPT" | "FUT", symbol: string, expiry: string, strikePaise: number | null, optnTp: string | null): string {
  return kind === "OPT" ? `OPT|${symbol}|${expiry}|${strikePaise}|${optnTp}` : `FUT|${symbol}|${expiry}`;
}

/**
 * The NSE F&O contract a journal row holds, or null (see the header for every
 * null). `OPT|NIFTY|2026-12-08|2600000|CE` / `FUT|BANKNIFTY|2026-12-29`.
 */
export function contractKeyOf(t: ContractKeyInput): string | null {
  const kind = t.instrumentType === "option" ? "OPT" : t.instrumentType === "future" ? "FUT" : null;
  if (!kind) return null;
  const exchange = (t.exchange ?? "NSE").trim().toUpperCase();
  if (exchange !== "NSE" && exchange !== "NFO") return null;
  const symbol = (t.symbol ?? "").trim().toUpperCase();
  if (!symbol || BSE_ONLY.has(symbol)) return null;
  const expiry = (t.expiry ?? "").trim();
  if (!ISO_DAY.test(expiry)) return null;
  if (kind === "FUT") return build("FUT", symbol, expiry, null, null);
  if (t.strike == null || !Number.isFinite(t.strike) || t.strike <= 0) return null;
  const optnTp = (t.optionType ?? "").trim().toUpperCase();
  if (optnTp !== "CE" && optnTp !== "PE") return null;
  return build("OPT", symbol, expiry, strikeToPaise(t.strike), optnTp);
}

/** The trade columns `openFoUnderlyings` reads; a row without `isOpen` counts as open. */
export interface FoUnderlyingRow {
  symbol: string | null;
  instrumentType: string | null;
  isOpen?: boolean | null;
}

/**
 * The distinct, sorted, upper-cased underlyings of the OPEN option/future rows —
 * the only chains a reader needs from `fo_contract_marks` (W2 box 2).
 */
export function openFoUnderlyings(rows: readonly FoUnderlyingRow[]): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.isOpen === false) continue;
    if (r.instrumentType !== "option" && r.instrumentType !== "future") continue;
    const s = (r.symbol ?? "").trim().toUpperCase();
    if (s) out.add(s);
  }
  return [...out].sort();
}

/** One bhavcopy row's identity, as stored in `fo_contract_marks`. */
export interface FoRowIdentity {
  tckrSymb: string;
  instr: string; // STO | IDO | STF | IDF
  xpryDt: string;
  actlXpryDt: string;
  strikePaise: number | null;
  optnTp: string | null;
}

/**
 * The keys one bhavcopy row answers to: its scheduled expiry AND its actual
 * one (one key when they agree). Empty for an instrument outside STO/IDO/STF/IDF.
 */
export function foRowContractKeys(r: FoRowIdentity): string[] {
  const kind = r.instr === "STO" || r.instr === "IDO" ? "OPT" : r.instr === "STF" || r.instr === "IDF" ? "FUT" : null;
  if (!kind) return [];
  const symbol = r.tckrSymb.trim().toUpperCase();
  if (kind === "OPT" && (r.strikePaise == null || (r.optnTp !== "CE" && r.optnTp !== "PE"))) return [];
  const days = r.xpryDt === r.actlXpryDt ? [r.actlXpryDt] : [r.actlXpryDt, r.xpryDt];
  return days.map((d) => build(kind, symbol, d, kind === "OPT" ? r.strikePaise : null, kind === "OPT" ? r.optnTp : null));
}

/**
 * A stored contract mark, as every reader receives it (FE-02 mark rule):
 *   price    — an option's ClsPric, a future's SttlmPric (never SttlmPric for
 *              an option: on expiry day NSE writes the UNDERLYING there);
 *   asOf     — the bhavcopy's TradDt (every contract mark carries its day);
 *   untraded — zero volume that day: NSE carried the previous close forward,
 *              and the desk says "untraded on <asOf>".
 */
export interface ContractMark {
  price: number;
  asOf: string;
  untraded: boolean;
  /** The contract's ACTUAL expiry (FininstrmActlXpryDt). */
  actlExpiry: string;
}

export type ContractMarkMap = ReadonlyMap<string, ContractMark>;

/** The stored columns the mark rule reads. */
export interface FoMarkRow extends FoRowIdentity {
  tradDt: string;
  clsPric: number | null;
  sttlmPric: number | null;
  ttlTradgVol: number | null;
}

/**
 * THE MARK RULE (FE-02 item 3), one row → one mark or null. An option reads
 * ClsPric (the premium; zero volume → `untraded`, NSE's ClsPric is then the
 * previous close), a future reads SttlmPric. A non-positive or absent price is
 * no mark (invariant 6), and so is a row dated after the contract's actual
 * expiry.
 */
export function foMarkOfRow(r: FoMarkRow): ContractMark | null {
  const option = r.instr === "STO" || r.instr === "IDO";
  const future = r.instr === "STF" || r.instr === "IDF";
  if (!option && !future) return null;
  const price = option ? r.clsPric : r.sttlmPric;
  if (price == null || !Number.isFinite(price) || price <= 0) return null;
  if (r.tradDt > r.actlXpryDt) return null;
  return { price, asOf: r.tradDt, untraded: (r.ttlTradgVol ?? 0) <= 0, actlExpiry: r.actlXpryDt };
}

/**
 * Index rows into a key → mark map. `rows` NEWEST FIRST (trad_dt DESC): the
 * first mark per key wins, so the map holds each contract's latest day.
 */
export function buildContractMarkMap(rows: readonly FoMarkRow[]): Map<string, ContractMark> {
  const m = new Map<string, ContractMark>();
  for (const r of rows) {
    const mark = foMarkOfRow(r);
    if (!mark) continue;
    for (const k of foRowContractKeys(r)) if (!m.has(k)) m.set(k, mark);
  }
  return m;
}

/**
 * The stored contract mark for a journal row, or null: no key, no row, or a
 * mark dated after the contract's actual expiry (an expired contract is never
 * read as current).
 */
export function contractMarkFor(t: ContractKeyInput, marks: ContractMarkMap | null | undefined): ContractMark | null {
  if (!marks || marks.size === 0) return null;
  const key = contractKeyOf(t);
  if (!key) return null;
  const mark = marks.get(key) ?? null;
  if (!mark || mark.asOf > mark.actlExpiry) return null;
  return mark;
}
