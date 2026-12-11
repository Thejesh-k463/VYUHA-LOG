import "server-only";
import fs from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type Database from "better-sqlite3";
import { db, sqlite, schema } from "@/lib/db";
import { rerunDataFixesAfterRestore } from "@/lib/db/data-fixes";
import { refreshChargeConfig, refreshMarginConfig } from "@/lib/db/seed-core";
import { tenantDirs } from "@/lib/db";
import {
  BACKUP_VERSION,
  BACKUP_TABLES,
  SETTINGS_MACHINE_COLUMNS,
  BROKER_SECRET_COLUMNS,
  ENCRYPTED_BACKUP_VERSION,
  SCRYPT_PARAMS_V2,
  scryptMaxmem,
  paramsOf,
  validateBackup,
  type BackupEnvelope,
  type BackupTable,
  type EncryptedBackupEnvelope,
  isEncryptedBackup,
  settingsMachineBlank,
} from "@/lib/backup-format";
import { webBrokerApiRefusal } from "@/lib/platform/broker-web-gate";

// P0.4 — backup/restore engine. Operates through the live Drizzle connection so it
// works without juggling file handles. Restore is transactional (all-or-nothing).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TABLE_MAP: Record<BackupTable, any> = {
  accounts: schema.accounts,
  clinic_experiments: schema.clinicExperiments,
  settings: schema.settings,
  settings_baseline: schema.settingsBaseline,
  charge_config: schema.chargeConfig,
  risk_config: schema.riskConfig,
  capital_snapshots: schema.capitalSnapshots,
  capital_goals: schema.capitalGoals,
  bf_loss_lots: schema.bfLossLots,
  weekly_reviews: schema.weeklyReviews,
  advance_tax_challans: schema.advanceTaxChallans,
  ca_packets: schema.caPackets,
  import_batches: schema.importBatches,
  trades: schema.trades,
  trade_tickets: schema.tradeTickets,
  classification_overrides: schema.classificationOverrides,
  mtm_prices: schema.mtmPrices,
  ipos: schema.ipos,
  restricted_securities: schema.restrictedSecurities,
  ledger_entries: schema.ledgerEntries,
  broker_reference: schema.brokerReference,
  audit_log: schema.auditLog,
  trade_legs: schema.tradeLegs,
  symbol_aliases: schema.symbolAliases,
  benchmark_prices: schema.benchmarkPrices,
  instruments: schema.instruments,
  instrument_indices: schema.instrumentIndices,
  mtf_margins: schema.mtfMargins,
  price_history: schema.priceHistory,
  fo_contract_marks: schema.foContractMarks,
  fo_ban_history: schema.foBanHistory,
  fo_ban_days: schema.foBanDays,
  corporate_actions: schema.corporateActions,
  playbooks: schema.playbooks,
  margin_config: schema.marginConfig,
  trade_attachments: schema.tradeAttachments,
  broker_connections: schema.brokerConnections,
  trading_sessions: schema.tradingSessions,
  regulatory_rule_packs: schema.regulatoryRulePacks,
  panel_dismissals: schema.panelDismissals,
};

/**
 * Every BACKUP_TABLES table read off `conn` into an envelope WITHOUT attachments.
 *
 * Reads through Drizzle with the app schema, never a raw `SELECT *`: the rows
 * must come out camelCase and in RUPEES (the `moneyPaise` column boundary,
 * invariant 1), exactly the shape `restoreDatabase` inserts back.
 *
 * Machine columns of `settings` are ALWAYS blanked (a journal never carries a
 * licence). Broker secrets are blanked only when `redactSecrets` — a file that
 * leaves the machine (`dumpDatabase`) redacts; a local snapshot being restored
 * onto the same machine (FE-14, lib/jobs/snapshots.ts) keeps them, because
 * `restoreDatabase` drops a broker row whose `apiKey` is blank.
 */
export function dumpFrom(conn: Database.Database, opts: { redactSecrets: boolean }): BackupEnvelope {
  const src = conn === sqlite ? db : drizzle(conn, { schema });
  const tables: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  for (const name of BACKUP_TABLES) {
    let rows = src.select().from(TABLE_MAP[name]).all() as Record<string, unknown>[];
    // Licence and trial state never leave the machine in a backup: a shared
    // file was a shared key, and restoring an old one lowered the tamper
    // ratchet (v3, see SETTINGS_MACHINE_COLUMNS in backup-format.ts).
    if (name === "settings") {
      rows = rows.map((r) => {
        const clean = { ...r };
        for (const col of SETTINGS_MACHINE_COLUMNS) clean[col] = settingsMachineBlank(col);
        return clean;
      });
    }
    // Broker credentials never leave the machine either (v2.99.80) — the
    // rows travel so the user can see WHICH brokers were connected, but the
    // secrets are blanked and such rows are dropped on restore.
    if (name === "broker_connections" && opts.redactSecrets) {
      rows = rows.map((r) => {
        const clean = { ...r };
        for (const col of BROKER_SECRET_COLUMNS) clean[col] = "";
        return clean;
      });
    }
    tables[name] = rows;
    counts[name] = rows.length;
  }
  return { vyuhaBackup: true, version: BACKUP_VERSION, createdAt: new Date().toISOString(), counts, tables, attachments: [] };
}

/** Full JSON dump of every table. */
export function dumpDatabase(includeAttachments = true): BackupEnvelope {
  const { tables, counts } = dumpFrom(sqlite, { redactSecrets: true });
  const attachments: NonNullable<BackupEnvelope["attachments"]> = [];
  // v5.0 W2 (C-DATA, R1 §4 row 4 + R1-REVIEW revision 2): the tenant's own dir, resolved per call.
  // Never the poisoned const — `existsSync` on it answers false and a web backup silently lost its screenshots.
  const attachmentsDir = tenantDirs().attachments;
  if (includeAttachments && fs.existsSync(attachmentsDir)) {
    for (const row of db.select().from(schema.tradeAttachments).all()) {
      const stored = path.basename(row.storedName);
      const file = path.join(attachmentsDir, stored);
      if (fs.existsSync(file)) attachments.push({ storedName: stored, mime: row.mime, dataBase64: fs.readFileSync(file).toString("base64") });

      /**
       * The thumbnail sidecar, which has NO ROW of its own.
       *
       * Thumbnails are `thumb-<storedName>` by naming convention (see
       * app/api/trades/attachments/route.ts). Because this loop is driven by
       * `trade_attachments` rows, they were never enveloped — and restore
       * rebuilds the attachment directory purely from envelope entries, then
       * deletes the retired original. So every thumbnail on the machine was
       * destroyed by any attachment-carrying restore, including the automatic
       * pre-migration cycle: screenshots survived, previews silently went
       * blank. The comment at the write site asserted the opposite.
       *
       * Enveloping it by name needs nothing on the restore side — staging
       * writes each entry by `path.basename(storedName)`, and `thumb-…` is
       * already a safe basename. An older backup simply carries no thumbnail
       * entries, which is exactly today's behaviour, so this is backward
       * compatible in both directions and needs no BACKUP_VERSION bump.
       */
      const thumbName = `thumb-${stored}`;
      const thumbFile = path.join(attachmentsDir, thumbName);
      if (fs.existsSync(thumbFile)) {
        attachments.push({ storedName: thumbName, mime: "image/jpeg", dataBase64: fs.readFileSync(thumbFile).toString("base64") });
      }
    }
  }
  return { vyuhaBackup: true, version: BACKUP_VERSION, createdAt: new Date().toISOString(), counts, tables, attachments };
}

export function encryptBackup(dump: BackupEnvelope, password: string): EncryptedBackupEnvelope {
  if (password.length < 8) throw new Error("Backup password must be at least 8 characters.");
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const params = SCRYPT_PARAMS_V2;
  const key = scryptSync(password, salt, 32, { ...params, maxmem: scryptMaxmem(params) });
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(dump), "utf8"), cipher.final()]);
  return {
    vyuhaEncrypted: true,
    version: ENCRYPTED_BACKUP_VERSION,
    algorithm: "aes-256-gcm",
    kdf: "scrypt",
    kdfParams: params,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

/**
 * The last few derived restore keys, by (salt, params, password).
 *
 * A restore is TWO requests from the panel — `preview`, then `restore` with
 * the same file and password — and each derived the key from scratch: at
 * N=2^17 that is ~500 ms of blocked event loop, twice, for one key
 * (tests/load/b6-encrypted-backup.load.ts). The salt is per-file and random,
 * so the cache can only ever serve the same file with the same password
 * again; a different file or a mistyped password derives as before. Entries
 * are few, expire quickly, and hold a derived key — a secret already
 * equivalent to what the request body carried in plaintext moments earlier.
 */
const DERIVED_KEY_TTL_MS = 5 * 60 * 1000;
const DERIVED_KEY_MAX = 4;
const derivedKeys = new Map<string, { key: Buffer; at: number }>();

function deriveRestoreKey(password: string, salt: Buffer, params: ReturnType<typeof paramsOf>): Buffer {
  const id = createHash("sha256")
    .update(salt)
    .update(`|${params.N}|${params.r}|${params.p}|`)
    .update(password, "utf8")
    .digest("base64");
  const now = Date.now();
  for (const [k, v] of derivedKeys) if (now - v.at > DERIVED_KEY_TTL_MS) derivedKeys.delete(k);
  const hit = derivedKeys.get(id);
  if (hit) return hit.key;
  const key = scryptSync(password, salt, 32, { ...params, maxmem: scryptMaxmem(params) });
  if (derivedKeys.size >= DERIVED_KEY_MAX) derivedKeys.delete(derivedKeys.keys().next().value!);
  derivedKeys.set(id, { key, at: now });
  return key;
}

export function decryptBackup(value: unknown, password: string): unknown {
  if (!isEncryptedBackup(value)) return value;
  try {
    const salt = Buffer.from(value.salt, "base64");
    const iv = Buffer.from(value.iv, "base64");
    // Read the cost the file was SEALED with, not the current one, so raising
    // the cost never strands a backup already sitting on someone's disk.
    const params = paramsOf(value);
    const key = deriveRestoreKey(password, salt, params);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(Buffer.from(value.tag, "base64"));
    const raw = Buffer.concat([decipher.update(Buffer.from(value.ciphertext, "base64")), decipher.final()]);
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("Could not decrypt backup — check the password and file.");
  }
}

/**
 * v5.0 F4 — a broker row "holds a credential" when ANY secret column (apiKey / accessToken / authJson) is non-empty:
 * api_key is not always the secret (Dhan keeps its client id there and the token in access_token, dhan.ts:923 /
 * :1071). Web counting only; the desktop restore keeps its `!r.apiKey` skip unchanged.
 */
function carriesBrokerCredential(r: Record<string, unknown>): boolean {
  return BROKER_SECRET_COLUMNS.some((c) => !!r[c]);
}

export function previewBackup(value: unknown, password = "") {
  let decoded: unknown;
  try { decoded = decryptBackup(value, password); } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not decrypt backup." }; }
  const v = validateBackup(decoded);
  if (!v.ok) return v;
  const d = decoded as BackupEnvelope;
  // v5.0 W3a-0 — PLATFORM D48: on the web edition restoreDatabase drops every broker_connections row, so the
  // preview states them as dropped rather than counting them as restored. Desktop: the return below, unchanged.
  if (webBrokerApiRefusal() !== null) {
    // Only rows that CARRY a credential: a redacted row (every exported dump — dumpDatabase redacts) is skipped by
    // restoreDatabase on both editions before the web counter, so counting it here over-stated the drop.
    const brokerConnectionsDropped = ((v.tables?.broker_connections ?? []) as Record<string, unknown>[]).filter(carriesBrokerCredential).length;
    const counts: Record<string, number> = { ...(d.counts ?? {}) };
    if ("broker_connections" in counts) counts.broker_connections = 0;
    const message =
      brokerConnectionsDropped > 0
        ? `Backup is valid. ${brokerConnectionsDropped} broker connection${brokerConnectionsDropped === 1 ? "" : "s"} will not be restored — the web edition holds no broker credentials (BROKER_API_WEB_OFF).`
        : "Backup is valid.";
    return { ok: true, message, version: d.version, createdAt: d.createdAt, counts, totalRows: Object.values(counts).reduce((s, n) => s + Number(n || 0), 0), attachments: d.attachments?.length ?? 0, brokerConnectionsDropped, dump: d };
  }
  return { ok: true, message: "Backup is valid.", version: d.version, createdAt: d.createdAt, counts: d.counts, totalRows: Object.values(d.counts ?? {}).reduce((s, n) => s + Number(n || 0), 0), attachments: d.attachments?.length ?? 0, dump: d };
}

/**
 * Wipe every table and reload from a validated dump.
 *
 * A restore replaces a user's entire journal, so the ordering below is chosen so
 * that ANY failure leaves the existing data intact:
 *
 *   1. decode + stage the incoming attachment bytes to a sibling directory
 *      (a malformed payload fails here, before anything is touched)
 *   2. run the table swap inside one transaction (a bad row rolls the lot back)
 *   3. only after the commit, swap the staged directory into place
 *
 * Attachments are replaced ONLY when the backup actually carries some. A backup
 * exported without them says nothing about which files should exist, and the
 * asymmetry of guessing wrong is total: an orphaned file on disk is invisible
 * and reclaimable, a deleted screenshot is gone. So the files stay.
 */
export function restoreDatabase(dump: unknown): { ok: boolean; message: string; restored?: number; brokerConnectionsDropped?: number } {
  const v = validateBackup(dump);
  if (!v.ok) return { ok: false, message: v.message };
  const tables = v.tables!;
  const incoming = (dump as BackupEnvelope).attachments ?? [];

  // ---- 1. stage attachments -------------------------------------------------
  // `stagingDir` is a plain const rather than a nullable, and `replaceAttachments`
  // carries the decision: a `string | null` in the path.join below makes the
  // bundler's static file-pattern analysis widen to the whole project tree.
  // One resolution for the whole restore (v5.0 W2, C-DATA): staging and the swap use the same tenant dir.
  const attachmentsDir = tenantDirs().attachments;
  const stagingDir = `${attachmentsDir}.restoring`;
  const replaceAttachments = incoming.length > 0;
  if (replaceAttachments) {
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      fs.mkdirSync(stagingDir, { recursive: true });
      for (const a of incoming) {
        const safe = path.basename(a.storedName);
        if (!safe || safe !== a.storedName) continue; // never write outside the directory
        fs.writeFileSync(path.join(stagingDir, safe), Buffer.from(a.dataBase64, "base64"));
      }
    } catch (e) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      return { ok: false, message: `Could not unpack the backup's attachments — ${e instanceof Error ? e.message : "unknown error"}. Nothing was changed.` };
    }
  }

  // ---- 2. swap the tables ---------------------------------------------------
  // THIS machine's licence and trial state, read before the wipe and re-applied
  // after: the backup does not carry them (v3 redacts; older files that do are
  // ignored), because an entitlement and a tamper ratchet belong to the
  // machine, not to the journal being restored.
  const machineSettings = db.select().from(schema.settings).all()[0] as Record<string, unknown> | undefined;

  // v5.0 W3a-0 — PLATFORM D48 "the web tier never holds broker credentials": on the web edition EVERY
  // broker_connections row is dropped (an older unredacted backup or a local snapshot carries the apiKey),
  // inside the same transaction — no throw, so invariant 10 is untouched — and the result says so.
  // Desktop: `webBrokerOff` is false and the restore is byte-identical.
  const webBrokerOff = webBrokerApiRefusal() !== null;
  let brokerConnectionsDropped = 0;
  let result: { ok: boolean; message: string; restored: number; brokerConnectionsDropped?: number };
  try {
    result = db.transaction((tx) => {
      for (const name of [...BACKUP_TABLES].reverse()) {
        // A table the envelope does not KNOW (an older backup version) is left
        // exactly as it is — wiping it would destroy data the backup never
        // claimed to hold, e.g. a v2 file zeroing today's MTF margin uploads.
        // An empty array is different: the backup knew the table and it was
        // empty, so empty is the restored truth.
        if (tables[name] === undefined) continue;
        tx.delete(TABLE_MAP[name]).run();
      }
      let restored = 0;
      // Tables the ENVELOPE actually carried, not the tables this build knows
      // about. A v3.8 envelope restores 33 of 34, and reporting 34 states that
      // a table was restored when the envelope never held it (invariant 6: a
      // count must not describe rows nobody had).
      let tablesRestored = 0;
      for (const name of BACKUP_TABLES) {
        if (tables[name] === undefined) continue;
        tablesRestored++;
        const rows = tables[name] as Record<string, unknown>[];
        for (const r of rows) {
          // A redacted broker connection is a name without a credential —
          // restoring it would render a connection that cannot pull and can
          // only confuse. The user re-connects on the Import screen instead.
          // Web first (F4): EVERY row is dropped, and one is counted when it carries ANY credential column.
          if (name === "broker_connections" && webBrokerOff) {
            if (carriesBrokerCredential(r)) brokerConnectionsDropped++;
            continue;
          }
          if (name === "broker_connections" && !r.apiKey) continue;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          tx.insert(TABLE_MAP[name]).values(r as any).run();
          restored++;
        }
      }
      if ((tables.accounts ?? []).length === 0) tx.insert(schema.accounts).values({ id: 1, name: "Primary", isDefault: true }).run();

      // v4.7.0 release audit S-B1 (review R7): a PRE-4.7 envelope carries no
      // `clinic_experiments`, so the table is left as it was (the per-key rule
      // above) — while `accounts` WAS replaced. An OPEN experiment on an account
      // the backup does not carry would stay open on a book that no longer
      // exists: in no account's view, never checkable, holding the (account,
      // cell) open slot. Set it aside by the C2 rule — `abandoned`, never deleted
      // (the hypothesis is the user's own text), account_id kept — after the
      // Primary re-creation above, inside this transaction (invariant 10).
      if (tables.clinic_experiments === undefined) {
        tx.update(schema.clinicExperiments)
          .set({ status: "abandoned" })
          .where(sql`${schema.clinicExperiments.status} = 'open' AND ${schema.clinicExperiments.accountId} NOT IN (SELECT id FROM accounts)`)
          .run();
      }

      // The rate card the envelope carried is the DONOR release's card, which
      // may predate this build's corrections — a pre-4.3 backup brought back
      // F&O STT and exchange charges that 4.3.0 corrected, and the desktop
      // refresh runs only at sidecar start, so every import for the rest of the
      // session priced from it (v4.3.0 R7). The rows the user never edited are
      // brought onto this version's card here, inside this same transaction
      // (invariant 10: a failure rolls the lot back); user-edited rows and
      // their windows stay pinned by the launch refresh's own guard. A backup
      // that did not carry charge_config left the table as it was, so it is
      // left as it was.
      if (tables.charge_config !== undefined) refreshChargeConfig(tx);
      // SM-1 (v4.6.0 fix wave): the margin rows this build ships that the
      // envelope lacked (a 4.5.0 backup has no Fyers / Nuvama rows) are added
      // here, in this transaction. INSERT OR IGNORE: every restored row stands.
      refreshMarginConfig(tx);

      // Re-apply the machine's own licence/trial state over whatever the
      // envelope carried — restoring a journal must neither install someone
      // else's key nor reopen this machine's trial. This runs even when the
      // settings table was EMPTY pre-restore (machineSettings undefined):
      // there is no machine state to keep then, but the envelope's machine
      // columns must still be blanked exactly as a dump blanks them — a
      // FORGED envelope's consent/credential/stamp values must never land
      // verbatim just because the install was fresh.
      {
        const restored0 = tx.select().from(schema.settings).all()[0] as Record<string, unknown> | undefined;
        if (restored0) {
          const keep: Record<string, unknown> = {};
          for (const col of SETTINGS_MACHINE_COLUMNS) keep[col] = machineSettings?.[col] ?? settingsMachineBlank(col);
          // v4.9.0 release audit D6 (SA-F4 / SB2-F1): `last_fo_marks_date` is the
          // bhavcopy job's once-a-session stamp, and it describes THIS machine's
          // `fo_contract_marks` — which an envelope carrying that table has just
          // replaced. Kept, the job would skip today's session and the donor's
          // newest marks would be priced as current. Cleared here, so the next
          // run fetches; an envelope without the table leaves the stamp alone.
          if (tables.fo_contract_marks !== undefined) keep.lastFoMarksDate = null;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          tx.update(schema.settings).set(keep as any).run();
        }
      }
      // The Atlas cache is DERIVED from `price_history`, and `price_history`
      // was just replaced. Migration 0065's header states the rule: a snapshot
      // is bound to its inputs by `input_checksum`, so once the bars change it
      // is "stale EVIDENCE — something that was true of inputs we no longer
      // have — and never re-served as data". The three tables are outside
      // BACKUP_TABLES precisely because they are reproducible, which is also
      // why they can be dropped here without asking: the next read recomputes
      // them from the restored bars. Restoring an OLDER backup was the case
      // that made this necessary — the surviving rows carried a LATER `as_of`
      // than anything the restored bars can produce, and `getStoredSnapshot()`
      // reads max(as_of), so the desk served a snapshot of a market it no
      // longer had. Inside the transaction, so invariant 10 holds: a restore
      // that rolls back leaves the cache exactly as it was.
      tx.delete(schema.atlasStaleness).run();
      tx.delete(schema.atlasMetric).run();
      tx.delete(schema.atlasDaily).run();
      // v4.9.0 W2 (migration 0088) — the breadth history is the same kind of
      // cache, bound to the replaced bars by `input_checksum`: dropped with the
      // other three and rebuilt by the next Atlas refresh.
      tx.delete(schema.atlasBreadthHistory).run();
      // v4.9.0 W2 B-TICKET (session ruling): an envelope that replaced `trades`
      // but carries NO `trade_tickets` (a pre-v4.9.0 backup) left this machine's
      // tickets in place while every trade id under them was replaced — a
      // ticket would then name an unrelated trade (and prove it "planned").
      // Every link is cleared, in this transaction (invariant 10); the tickets
      // themselves stand, and the next import's matcher may link them afresh.
      if (tables.trades !== undefined && tables.trade_tickets === undefined) {
        tx.update(schema.tradeTickets).set({ matchedTradeId: null, matchSource: null, matchedAt: null }).run();
      }
      // v4.9.0 release audit SA-F1 / SB2-F2 — the S-B1 rule (clinic experiments
      // above) for tickets: `accounts` may have been replaced while this
      // machine's tickets stayed (a pre-v4.9.0 envelope), so an OPEN ticket on
      // an account the restored book does not hold sits in no account's view,
      // can never be cancelled or graded, and joins another book if the id is
      // reused. Set aside — `cancelled_at` stamped, never deleted (the thesis is
      // the user's own text), account_id kept. AFTER the link-clear above, which
      // turns every matched ticket back into an open one. Unconditional: a ticket
      // on a missing account is orphaned whatever the envelope carried.
      tx.update(schema.tradeTickets)
        .set({ cancelledAt: sql`datetime('now')`, updatedAt: sql`datetime('now')` })
        .where(
          sql`${schema.tradeTickets.cancelledAt} IS NULL AND ${schema.tradeTickets.matchedTradeId} IS NULL AND ${schema.tradeTickets.accountId} NOT IN (SELECT id FROM accounts)`,
        )
        .run();
      // v4.7.0 C2 — the Edge Clinic's cached reports are DERIVED from the book
      // that was just replaced (migration 0079; not in BACKUP_TABLES). A cached
      // row could never be served as fresh — its digest hashes the old input —
      // but a STALE report of a book that no longer exists is still shown with
      // its age, so it goes here, inside the transaction (invariant 10).
      tx.delete(schema.clinicCache).run();

      // The rows above are the DONOR's, keyed however its release keyed them;
      // this database's data-fix markers say nothing about them. Forget the
      // markers and re-run the fixes on the restored rows, inside this same
      // transaction (`sqlite` is the connection `db` wraps, so the raw
      // statements join it; the fix's own transaction() becomes a savepoint).
      rerunDataFixesAfterRestore(sqlite);
      const message = `Restored ${restored} rows across ${tablesRestored} table${tablesRestored === 1 ? "" : "s"}.`;
      if (webBrokerOff) {
        const dropped =
          brokerConnectionsDropped > 0
            ? ` ${brokerConnectionsDropped} broker connection${brokerConnectionsDropped === 1 ? " was" : "s were"} not restored — the web edition holds no broker credentials (BROKER_API_WEB_OFF); import your tradebook files instead.`
            : "";
        return { ok: true, message: `${message}${dropped}`, restored, brokerConnectionsDropped };
      }
      return { ok: true, message, restored };
    });
  } catch (e) {
    if (replaceAttachments) fs.rmSync(stagingDir, { recursive: true, force: true });
    return { ok: false, message: `Restore failed and was rolled back — ${e instanceof Error ? e.message : "unknown error"}. Your journal is unchanged.` };
  }

  // ---- 3. swap the attachment directory in ----------------------------------
  if (replaceAttachments) {
    const retired = `${attachmentsDir}.replaced`;
    try {
      fs.rmSync(retired, { recursive: true, force: true });
      if (fs.existsSync(attachmentsDir)) fs.renameSync(attachmentsDir, retired);
      fs.renameSync(stagingDir, attachmentsDir);
      fs.rmSync(retired, { recursive: true, force: true });
    } catch (e) {
      // The journal is already restored and correct; only the screenshots are
      // in doubt. Say so plainly rather than reporting a clean success.
      return { ok: true, message: `${result.message} Screenshots could not be swapped in (${e instanceof Error ? e.message : "unknown error"}) — see ${path.basename(stagingDir)}.`, restored: result.restored, ...(result.brokerConnectionsDropped !== undefined ? { brokerConnectionsDropped: result.brokerConnectionsDropped } : {}) };
    }
  }

  return result;
}

/** Raw SQLite file bytes (WAL checkpointed first for a consistent snapshot). */
export function readSqliteFile(): Buffer {
  try {
    sqlite.pragma("wal_checkpoint(TRUNCATE)");
  } catch {
    /* ignore */
  }
  return fs.readFileSync(sqlite.name);
}

/**
 * Row count per table, for the /backup page.
 *
 * `COUNT(*)`, not `.all().length`: the previous form materialised every row of
 * all 29 tables through Drizzle on every render of a force-dynamic page —
 * 125,195 rows and ~420 ms for a HEAVY-tier book, to print 29 numbers
 * (tests/load/b5-backup-restore.load.ts). SQLite answers a bare COUNT(*) from
 * the table's B-tree without decoding a row.
 */
export function dbCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const name of BACKUP_TABLES) {
    const row = db.select({ n: sql<number>`count(*)` }).from(TABLE_MAP[name]).get();
    counts[name] = Number(row?.n ?? 0);
  }
  return counts;
}
