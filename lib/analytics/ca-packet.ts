// v4.9.0 W2 B-TAX (TX-14) — the CA packet's PURE half: the sheet model, its
// canonical JSON and the "changed since" comparison. No DB, no React, no
// node:crypto (invariant 2): the hasher is INJECTED, so lib/queries/ca-packet.ts
// hashes with node:crypto on the server and a test hashes with the same function.
//
// WHY HASH THE MODEL AND NOT THE FILE. The XLSX bytes are not deterministic
// (zip timestamps, vendor/xlsx-0.20.3), so a packet's identity is the sha256 of
// the canonical JSON of the cells it states — excluding the generation time and
// the app version, which change without any figure changing. Two generations of
// one unchanged book therefore hash equal, and an edited sell price changes the
// whole hash AND names the sheet (and the row) it moved.
//
// MONEY IN THE HASH. A finite number is rendered at PAISA precision for hashing
// only (Math.round(x * 100), an integer): a float that differs in the 1e-12th
// place between two summation orders must not read as "changed". A blank stays
// null — a blank cell and a 0 cell hash differently (invariant 6).

export type CellValue = string | number | null;
export interface PacketRow {
  /** Stable within a sheet: the row's identity across two generations. */
  key: string;
  cells: Record<string, CellValue>;
}
export interface PacketSheet {
  name: string;
  rows: PacketRow[];
}
export interface CaPacketModel {
  personKey: string;
  personLabel: string;
  /** Sorted ascending — the account set the packet covered. */
  accountIds: number[];
  fy: string;
  /** Bumped when the sheet/row layout changes, so an old hash is not compared cell by cell. */
  layoutVersion: number;
  sheets: PacketSheet[];
}
export const CA_PACKET_LAYOUT_VERSION = 1;

export type Hasher = (s: string) => string;

/** A value rendered for hashing: numbers at paise, non-finite as null, keys sorted. */
function canonical(v: unknown): unknown {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) : null;
  if (typeof v === "string" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) {
      if (o[k] === undefined) continue;
      out[k] = canonical(o[k]);
    }
    return out;
  }
  return String(v);
}

/** Canonical JSON: sorted keys at every depth, money at paise, blanks null. */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(canonical(v));
}

/**
 * Rows from plain export records, keyed by the named fields. A key that
 * repeats inside one sheet takes `#2`, `#3`… in input order, so two identical
 * label rows never collapse into one hash entry.
 */
export function rowsFrom<T extends Record<string, unknown>>(records: T[], keyFields: (keyof T & string)[]): PacketRow[] {
  const seen = new Map<string, number>();
  return records.map((r) => {
    const base = keyFields.map((f) => String(r[f] ?? "")).join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const cells: Record<string, CellValue> = {};
    for (const [k, v] of Object.entries(r)) {
      cells[k] = v == null ? null : typeof v === "number" || typeof v === "string" ? v : String(v);
    }
    return { key: n === 1 ? base : `${base}#${n}`, cells };
  });
}

export interface PacketDigests {
  cellsSha256: string;
  /** sheet name -> hash */
  sheetHashes: Record<string, string>;
  /** `${sheet}/${rowKey}` -> hash. Hashes only, never a figure. */
  rowHashes: Record<string, string>;
}

/**
 * The packet's three hash levels. The WHOLE hash covers identity (person,
 * account set, FY, layout) plus every sheet; the time and app version are not
 * in the model at all, so they cannot reach it.
 */
export function packetDigests(model: CaPacketModel, sha256: Hasher): PacketDigests {
  const sheetHashes: Record<string, string> = {};
  const rowHashes: Record<string, string> = {};
  for (const s of model.sheets) {
    sheetHashes[s.name] = sha256(canonicalJson(s.rows));
    for (const r of s.rows) rowHashes[`${s.name}/${r.key}`] = sha256(canonicalJson(r.cells));
  }
  const cellsSha256 = sha256(
    canonicalJson({
      personKey: model.personKey,
      accountIds: [...model.accountIds].sort((a, b) => a - b),
      fy: model.fy,
      layoutVersion: model.layoutVersion,
      sheets: model.sheets.map((s) => ({ name: s.name, rows: s.rows })),
    }),
  );
  return { cellsSha256, sheetHashes, rowHashes };
}

/** The slice of a Broker Truth FY line the packet stamps (lib/queries/reference.ts ReconcileLine). */
export interface BrokerTruthLineLike {
  fy: string | null;
  key: string;
  broker: string | null;
  stated: Record<string, number>;
  vyuha: Record<string, number>;
  delta: Record<string, number>;
  matched: boolean;
}
export interface BrokerTruthAccount {
  accountId: number;
  accountName: string;
  /** The statement sources imported for this account (registry labels). */
  sources: string[];
  /** reconcile(accountId).fy — this account's FY lines, never another's. */
  fyLines: BrokerTruthLineLike[];
}

/**
 * TX-15 — one stamp line PER ACCOUNT of the person, never summed across them
 * (two brokers' statements added together is a figure no statement states,
 * invariant 8), and never the word "verified": the stamp says what the
 * broker's statement and the book state, the gap, and whether the gap sits
 * inside the AIS tolerance. No statement imported → a blank stamp that says so.
 */
export function brokerTruthStampRows(accounts: BrokerTruthAccount[], fy: string): Record<string, CellValue>[] {
  return accounts.flatMap((a): Record<string, CellValue>[] => {
    const lines = a.fyLines.filter((l) => (l.fy ?? l.key) === fy);
    if (lines.length === 0) {
      return [{
        account: a.accountName, broker: null, sources: a.sources.join("; "),
        statedGross: null, bookGross: null, deltaGross: null,
        stamp: a.sources.length === 0 ? "No broker statement imported for this account" : `No broker figure stated for FY ${fy}`,
      }];
    }
    return lines.map((l) => ({
      account: a.accountName,
      broker: l.broker,
      sources: a.sources.join("; "),
      statedGross: l.stated.grossPnl ?? null,
      bookGross: l.vyuha.grossPnl ?? null,
      deltaGross: l.delta.grossPnl ?? null,
      stamp: l.matched ? "Broker statement and book agree within tolerance (max ₹10, 0.5%)" : "Broker statement and book differ beyond tolerance — see Broker Truth",
    }));
  });
}

export interface PacketChange {
  /** The whole hash differs (authoritative). */
  changed: boolean;
  /** The stored packet covered a different account set than the person has now. */
  scopeChanged: boolean;
  /** A layout bump: the hashes are not comparable cell by cell. */
  layoutChanged: boolean;
  sheetsChanged: string[];
  rowsAdded: string[];
  rowsRemoved: string[];
  rowsChanged: string[];
}

/**
 * "Changed since" — RECOMPUTED hashes against the stored ones. This is the
 * authoritative answer; the audit log only explains it (lib/analytics/audit-diff.ts).
 */
export function comparePacket(
  stored: PacketDigests & { accountIds: number[]; layoutVersion: number | null },
  current: PacketDigests & { accountIds: number[]; layoutVersion: number },
): PacketChange {
  const ids = (a: number[]) => [...a].sort((x, y) => x - y).join(",");
  const scopeChanged = ids(stored.accountIds) !== ids(current.accountIds);
  const layoutChanged = stored.layoutVersion !== current.layoutVersion;
  const sheetNames = [...new Set([...Object.keys(stored.sheetHashes), ...Object.keys(current.sheetHashes)])].sort();
  const sheetsChanged = sheetNames.filter((n) => stored.sheetHashes[n] !== current.sheetHashes[n]);
  const rowsAdded: string[] = [];
  const rowsRemoved: string[] = [];
  const rowsChanged: string[] = [];
  if (!layoutChanged) {
    for (const k of Object.keys(current.rowHashes).sort()) {
      if (!(k in stored.rowHashes)) rowsAdded.push(k);
      else if (stored.rowHashes[k] !== current.rowHashes[k]) rowsChanged.push(k);
    }
    for (const k of Object.keys(stored.rowHashes).sort()) if (!(k in current.rowHashes)) rowsRemoved.push(k);
  }
  return {
    changed: stored.cellsSha256 !== current.cellsSha256,
    scopeChanged,
    layoutChanged,
    sheetsChanged,
    rowsAdded,
    rowsRemoved,
    rowsChanged,
  };
}

/** One worksheet of the packet file: a header row, then one row per packet row. */
export interface PacketWorksheet {
  name: string;
  aoa: (string | number | null)[][];
}

/**
 * The packet as worksheets, cell for cell from the model the hash covers — the
 * XLSX states nothing the model does not. A cover sheet names the person, the
 * accounts, the FY, the hash and the generation; a blank stays an empty cell,
 * never 0 (invariant 6). Sheet names are cut to Excel's 31 characters.
 */
export function packetWorksheets(
  model: CaPacketModel,
  meta: { generatedAt: string; appVersion: string | null; cellsSha256: string; accountNames: string[] },
  omitted: { definition: string; reason: string }[] = [],
): PacketWorksheet[] {
  const cover: PacketWorksheet = {
    name: "Packet",
    aoa: [
      ["Tax person", model.personLabel],
      ["Accounts", meta.accountNames.join(", ")],
      ["Financial year", model.fy],
      ["Generated", meta.generatedAt],
      ["App version", meta.appVersion ?? ""],
      ["Cells sha256", meta.cellsSha256],
      ["Status", "Informational preparation pack for you and your CA — not a filed return, not a verification."],
    ],
  };
  const sheets = model.sheets.map((s): PacketWorksheet => {
    const cols = [...new Set(s.rows.flatMap((r) => Object.keys(r.cells)))];
    return { name: s.name.slice(0, 31), aoa: [cols, ...s.rows.map((r) => cols.map((c) => r.cells[c] ?? null))] };
  });
  const out = [cover, ...sheets];
  if (omitted.length) out.push({ name: "ITR-3 prefill omitted", aoa: [["Schedule", "Reason"], ...omitted.map((o) => [o.definition, o.reason])] });
  return out;
}
