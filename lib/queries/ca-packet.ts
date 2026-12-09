import "server-only";
import { createHash } from "node:crypto";
import { desc, eq, gt, inArray, max } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLog, caPackets, chargeConfig, trades, type CaPacketRow } from "@/lib/db/schema";
import { getMapDigests } from "./atlas";
import { BROKER_TURNOVER_BASIS, TURNOVER_BASIS } from "@/lib/analytics/turnover";
import {
  CA_PACKET_LAYOUT_VERSION,
  comparePacket,
  packetDigests,
  rowsFrom,
  type CaPacketModel,
  type CellValue,
  type PacketChange,
  type PacketDigests,
  type PacketSheet,
} from "@/lib/analytics/ca-packet";
import { getDividendSummaries, getFySummaries, getItrExportRowsByFy, getTaxBase, itrModelOf } from "./tax-itr";
import { getSettings } from "./settings";
import { fyOf } from "@/lib/domain/trading-day";
import { currentFy as deriveCurrentFy } from "@/lib/analytics/tax";
import { classifyGain } from "@/lib/analytics/capital-gains";
import { buildItrPrefill, type ItrPrefill, type Prefill112ARow } from "@/lib/analytics/itr-prefill";
import { needsPersonChoice, resolveTaxScope } from "./tax-scope";
import { scheduleExportRows } from "@/lib/analytics/itr-schedule";
import { brokerTruthStampRows, type BrokerTruthAccount } from "@/lib/analytics/ca-packet";
import { summariseSources } from "@/lib/analytics/reconcile";
import { getReferenceRows, reconcile } from "./reference";
import { getAccounts } from "./accounts";
import { explainPacketChange, type PacketExplanation } from "@/lib/analytics/audit-diff";

/**
 * v4.9.0 W2 B-TAX (TX-14) — the CA packet's server half. Every figure comes
 * from `getItrModel` / `getFySummaries` / `getItrExportRows` (lib/queries/tax-itr.ts),
 * the composers /reports/itr and /reports/tax print, so the packet cannot state
 * a figure neither page states. `ca_packets` stores HASHES ONLY (no money
 * column): the packet is re-derived, never read back as figures.
 *
 * Scope: per TAX PERSON (lib/queries/tax-scope.ts, the one deliberate widening of
 * invariant 8). Under All accounts with more than one person there is no model —
 * the caller shows the picker, never a merged packet (invariant 6).
 */

export const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** The packet model for one person and FY, or null when the person must be chosen first. */
export function getCaPacketModel(personParam: string | null | undefined, fy: string): CaPacketModel | null {
  const scope = resolveTaxScope(personParam);
  if (needsPersonChoice(scope) || scope.accountIds.length === 0) return null;
  // ONE tax-base read for the whole model, handed to every sheet builder.
  const base = getTaxBase(personParam);
  const m = itrModelOf(personParam, base);
  const sheets: PacketSheet[] = [];

  // /reports/tax's own per-FY head summary (THE figures, getFySummaries).
  const summary = getFySummaries(personParam, base).filter((s) => s.fy === fy);
  sheets.push({ name: "Tax summary", rows: rowsFrom(summary as unknown as Record<string, unknown>[], ["fy"]) });

  // /reports/itr's head-wise pack (turnover on both bases).
  sheets.push({ name: "ITR heads", rows: rowsFrom(m.packExportRows.filter((r) => r.fy === fy), ["head"]) });

  // Schedule CG / BP / CFL line items in the return's own codes.
  sheets.push({
    name: "Schedules",
    rows: rowsFrom(scheduleExportRows(m.schedules).filter((r) => r.fy === fy), ["schedule", "code", "label"]),
  });

  // Set-off result for the FY: tax due (blank with reasons), carry-out (blank when a choice decides it).
  const t = m.timeline.find((r) => r.fy === fy);
  sheets.push({
    name: "Set-off",
    rows: t
      ? rowsFrom(
          [
            {
              fy,
              taxableStcg: t.taxableStcg,
              taxableLtcg: t.taxableLtcg,
              taxableSpeculative: t.taxableSpeculative,
              taxableNonSpeculative: t.taxableNonSpeculative,
              taxDue: t.taxDue,
              taxDueBlankReasons: t.taxDueBlankReasons.join(" "),
              alternatives: t.taxDueAlternatives.length,
              carryForwardBlankReason: t.carryForwardBlankReason,
            },
          ],
          ["fy"],
        )
      : [],
  });
  sheets.push({
    name: "Carry forward",
    rows:
      t && t.carryForwardBlankReason == null
        ? rowsFrom(t.newCarryForward.map((l) => ({ bucket: l.bucket, fyIncurred: l.fyIncurred, amount: l.amount })), ["bucket", "fyIncurred"])
        : [],
  });

  // Schedule IT — challans; a blank amount stays blank.
  sheets.push({
    name: "Taxes paid",
    rows: rowsFrom(m.challanExportRows.filter((r) => r.fy === fy), ["paidOn", "bsrCode", "challanSerial"]),
  });

  // Per-sale rows (capital gains AND business heads), filed in the FY `taxByFy`
  // files them in — the closing leg's day, undated rows in today's FY — never
  // re-derived from the sale date here.
  const perSale = getItrExportRowsByFy(personParam, base).filter((x) => x.fy === fy).map((x) => x.row);
  sheets.push({ name: "Per-sale rows", rows: rowsFrom(perSale, ["scrip", "acquired", "sold"]) });

  // F2 (owner ruling, D2): where a loss had more than one lawful target the year
  // states NO total — each distinct outcome is listed, none chosen.
  sheets.push({
    name: "Set-off alternatives",
    rows: rowsFrom(
      (t?.taxDueAlternatives ?? []).map((a) => ({
        alternative: a.label,
        taxDue: a.taxDue,
        carryForward: a.newCarryForward.map((l) => `${l.bucket} ${l.fyIncurred} ${l.amount}`).join("; "),
      })),
      ["alternative"],
    ),
  });

  // IND-6 dividends per company (the person's ledger, /reports/tax's rows).
  sheets.push({
    name: "Dividends",
    rows: rowsFrom(
      getDividendSummaries(personParam, base)
        .filter((d) => d.fy === fy)
        .map((d) => ({ symbol: d.symbol, gross: d.grossTotal, tdsEstimate: d.tdsTotal, net: d.netTotal, thresholdCrossed: d.thresholdCrossed ? "yes" : "no" })),
      ["symbol"],
    ),
  });

  // AIS: reconciled on upload and NOT stored (app/api/ais), so the packet states
  // no AIS figure — one line saying so, never an empty sheet read as "agrees".
  sheets.push({
    name: "AIS",
    rows: rowsFrom([{ note: "The AIS is reconciled when you upload it on /reports/tax and is not stored; this packet carries no AIS figure. Upload it there and compare before filing." }], ["note"]),
  });

  // TX-16 assumptions register: the bundled data snapshots (sha256 + as-of) and
  // the charge_config epochs in force during the FY for the person's brokers.
  sheets.push({ name: "Assumptions", rows: rowsFrom(assumptionRows(scope.accountIds, fy, m.fyStartMonth), ["kind", "item"]) });

  // TX-15 Broker Truth: reconcile() falls back to the SELECTED account when given
  // none, so it is called once per account of the person — one stamp per account.
  const names = new Map(getAccounts().map((a) => [a.id, a.name]));
  const truth: BrokerTruthAccount[] = [...scope.accountIds].sort((a, b) => a - b).map((id) => ({
    accountId: id,
    accountName: names.get(id) ?? `Account ${id}`,
    sources: summariseSources(getReferenceRows(id)).map((s) => s.label),
    fyLines: reconcile(id).fy,
  }));
  sheets.push({ name: "Broker Truth", rows: rowsFrom(brokerTruthStampRows(truth, fy), ["account", "broker"]) });

  return {
    personKey: scope.personKey,
    personLabel: scope.label,
    accountIds: [...scope.accountIds].sort((a, b) => a - b),
    fy,
    layoutVersion: CA_PACKET_LAYOUT_VERSION,
    sheets,
  };
}

/**
 * TX-13 — the ITR-3 prefill for one person and FY. The s.112A rows come from
 * THE tax base (getTaxBase: FIFO realised rows, exited IPOs) and THE classifier,
 * filed by taxByFy's FY rule, so Σ Balance equals the summary's taxable s.112A gain.
 */
export function getItrPrefill(personParam: string | null | undefined, fy: string): ItrPrefill | null {
  const scope = resolveTaxScope(personParam);
  if (needsPersonChoice(scope) || scope.accountIds.length === 0) return null;
  const { realisedTrades, exitedIpos, cgTrades } = getTaxBase(personParam);
  const fyStartMonth = getSettings()?.fyStartMonth ?? 4;
  const fallbackFy = deriveCurrentFy(fyStartMonth);
  const rows: Prefill112ARow[] = [];
  cgTrades.forEach((t, i) => {
    const g = classifyGain(t);
    if (!g || g.bucket !== "ltcg112A" || g.head?.head === "ltcgExempt1038") return;
    if (fyOf(t.fyDate, fyStartMonth, fallbackFy) !== fy) return;
    const isIpo = i >= realisedTrades.length;
    const r = isIpo ? null : realisedTrades[i];
    const ipo = isIpo ? exitedIpos[i - realisedTrades.length] : null;
    rows.push({
      isin: r?.isin ?? null,
      name: r ? r.symbol : `${ipo!.name} (IPO)`,
      qty: r ? r.sellQty : ipo!.allottedQty,
      sellValue: t.sellValue,
      buyValue: t.buyValue,
      netPnl: t.netPnl,
      fmvTotal: t.fmv31Jan2018 ?? null,
      sttCtt: t.sttCtt ?? null,
      addedBackStt: g.addedBackStt,
      addedBackMtf: g.addedBackMtf,
      grandfatherEligible: g.head?.grandfatherEligible ?? false,
    });
  });
  return buildItrPrefill(fy, rows);
}

/**
 * TX-16 — what the figures assume: the bundled snapshots (getMapDigests, the
 * Atlas's figure), the two turnover bases, the FIFO tax basis, and every
 * charge_config epoch that overlaps the FY for a broker the person traded with.
 */
function assumptionRows(accountIds: readonly number[], fy: string, fyStartMonth: number): Record<string, CellValue>[] {
  const y = Number(fy.slice(0, 4));
  const mm = String(fyStartMonth).padStart(2, "0");
  const start = `${y}-${mm}-01`;
  const endExcl = `${y + 1}-${mm}-01`;
  const out: Record<string, CellValue>[] = getMapDigests().map((d) => ({
    kind: "Bundled data", item: d.label, detail: d.file, asOf: d.asOf, sha256: d.sha256,
  }));
  out.push({ kind: "Method", item: "Turnover (ICAI 11th ed.)", detail: TURNOVER_BASIS, asOf: null, sha256: null });
  out.push({ kind: "Method", item: "Turnover (broker basis)", detail: BROKER_TURNOVER_BASIS, asOf: null, sha256: null });
  out.push({ kind: "Method", item: "Tax cost basis", detail: "FIFO tranche cost per sale (s.45(2A)); P&L screens use the weighted average.", asOf: null, sha256: null });
  if (accountIds.length === 0) return out;
  const brokers = new Set(
    db.selectDistinct({ b: trades.broker }).from(trades).where(inArray(trades.accountId, [...accountIds])).all().map((r) => r.b),
  );
  const rates = db
    .select()
    .from(chargeConfig)
    .all()
    .filter((r) => brokers.has(r.broker) && (r.effectiveFrom ?? "1970-01-01") < endExcl && (r.effectiveTo == null || r.effectiveTo >= start))
    .sort((a, b) => `${a.broker}|${a.plan}|${a.segment}|${a.exchange}|${a.effectiveFrom}`.localeCompare(`${b.broker}|${b.plan}|${b.segment}|${b.exchange}|${b.effectiveFrom}`));
  for (const r of rates) {
    out.push({
      kind: "Charge rates",
      item: `${r.broker} · ${r.plan ?? "default"} · ${r.segment} · ${r.exchange}`,
      detail: `STT ${r.sttPct}% (${r.sttSide}) · exchange ${r.exchangeTxnPct}% · SEBI ${r.sebiPct}% · stamp ${r.stampPct}% · GST ${r.gstPct}% · brokerage ${r.brokeragePct}% / ₹${r.brokerageFlat} (cap ${r.brokerageCap ?? "—"})`,
      asOf: `${r.effectiveFrom ?? "1970-01-01"} → ${r.effectiveTo ?? "open"}`,
      sha256: null,
    });
  }
  return out;
}

export function caPacketDigests(model: CaPacketModel): PacketDigests {
  return packetDigests(model, sha256Hex);
}

/** Records one generation: hashes only. Returns the new row id. */
export function recordCaPacket(model: CaPacketModel, appVersion: string | null): number {
  const d = caPacketDigests(model);
  const hw = db.select({ m: max(auditLog.id) }).from(auditLog).get()?.m ?? null;
  const row = db
    .insert(caPackets)
    .values({
      personKey: model.personKey,
      personLabel: model.personLabel,
      accountIdsJson: JSON.stringify(model.accountIds),
      fy: model.fy,
      appVersion,
      layoutVersion: model.layoutVersion,
      cellsSha256: d.cellsSha256,
      sheetHashesJson: JSON.stringify(d.sheetHashes),
      rowHashesJson: JSON.stringify(d.rowHashes),
      auditHighWaterId: hw,
    })
    .returning({ id: caPackets.id })
    .get();
  return row.id;
}

/**
 * The packets this person can see: same person key, OR an account set that
 * overlaps the person's accounts (a regrouped identity still finds its old
 * packets — and reads "scope changed").
 */
export function listCaPackets(personParam?: string | null): CaPacketRow[] {
  const scope = resolveTaxScope(personParam);
  if (scope.accountIds.length === 0) return [];
  const mine = new Set(scope.accountIds);
  return db
    .select()
    .from(caPackets)
    .orderBy(desc(caPackets.id))
    .all()
    .filter((r) => r.personKey === scope.personKey || parseIds(r.accountIdsJson).some((id) => mine.has(id)));
}

/**
 * The person's recorded packets, newest first — the CHEAP half of the
 * /reports/itr list (stored columns only, no model). "Changed since" is computed
 * LAZILY per packet, on demand, through GET /api/ca-packet?id= (caPacketChange):
 * rebuilding a model per listed packet on every render cost a full book read each.
 */
export function caPacketListItems(personParam?: string | null, limit = 5) {
  return listCaPackets(personParam)
    .slice(0, limit)
    .map((r) => ({ id: r.id, fy: r.fy, generatedAt: r.generatedAt, cellsSha256: r.cellsSha256 }));
}

/** One packet's "changed since", serialisable for the panel; null when the person cannot see it. */
export function caPacketChange(id: number, personParam?: string | null) {
  const c = caPacketChangedSince(id, personParam);
  if (!c) return null;
  return {
    id,
    changed: c.changed,
    scopeChanged: c.scopeChanged,
    layoutChanged: c.layoutChanged,
    sheetsChanged: c.sheetsChanged,
    rowsChangedCount: c.rowsChanged.length + c.rowsAdded.length + c.rowsRemoved.length,
    rowsChanged: c.rowsChanged,
    rowsAdded: c.rowsAdded,
    rowsRemoved: c.rowsRemoved,
    notItemisedReason: c.explanation.reason,
    explainedEntries: c.explanation.entries.map((e) => ({ id: e.id, ts: e.ts, summary: e.summary })),
  };
}
export type CaPacketChange = NonNullable<ReturnType<typeof caPacketChange>>;

/** The stored generation time (UTC, the row default) — the cover sheet states THIS, not a client clock. */
export function caPacketGeneratedAt(id: number): string | null {
  return db.select({ g: caPackets.generatedAt }).from(caPackets).where(eq(caPackets.id, id)).get()?.g ?? null;
}

/** The names of the accounts a packet covers, for its cover sheet. */
export function accountNamesOf(ids: readonly number[]): string[] {
  const names = new Map(getAccounts().map((a) => [a.id, a.name]));
  return ids.map((id) => names.get(id) ?? `Account ${id}`);
}

function parseIds(json: string): number[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : [];
  } catch {
    return [];
  }
}
function parseHashes(json: string): Record<string, string> {
  try {
    const v: unknown = JSON.parse(json);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** "Changed since": recompute today's model for the stored packet's FY and compare hashes. */
export function caPacketChangedSince(packetId: number, personParam?: string | null): (PacketChange & { packet: CaPacketRow; explanation: PacketExplanation }) | null {
  const packet = db.select().from(caPackets).where(eq(caPackets.id, packetId)).get();
  if (!packet) return null;
  // Only a packet the person can LIST may be compared: same rule as listCaPackets.
  if (!listCaPackets(personParam).some((r) => r.id === packet.id)) return null;
  const model = getCaPacketModel(personParam, packet.fy);
  if (!model) return null;
  const cur = caPacketDigests(model);
  const change = comparePacket(
    {
      cellsSha256: packet.cellsSha256,
      sheetHashes: parseHashes(packet.sheetHashesJson),
      rowHashes: parseHashes(packet.rowHashesJson),
      accountIds: parseIds(packet.accountIdsJson),
      layoutVersion: packet.layoutVersion,
    },
    { ...cur, accountIds: model.accountIds, layoutVersion: model.layoutVersion },
  );
  // The audit log EXPLAINS (never decides): entries after the packet's high-water mark.
  const hw = packet.auditHighWaterId ?? 0;
  const currentMaxId = db.select({ m: max(auditLog.id) }).from(auditLog).get()?.m ?? null;
  const entries = db.select().from(auditLog).where(gt(auditLog.id, hw)).orderBy(auditLog.id).all();
  const explanation = explainPacketChange(entries, {
    highWater: packet.auditHighWaterId,
    currentMaxId,
    accountIds: model.accountIds,
    accountOfEntity: (entity, entityId) =>
      entity === "trade" && entityId != null
        ? db.select({ a: trades.accountId }).from(trades).where(eq(trades.id, entityId)).get()?.a ?? null
        : null,
  });
  return { ...change, packet, explanation };
}
