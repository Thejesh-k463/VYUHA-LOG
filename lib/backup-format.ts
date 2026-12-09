// P0.4 — backup envelope format (PURE, no DB). Shared by the dump/restore engine
// and validated before any destructive restore.

// v3 (2026-08-12): four tables the list had silently fallen behind on —
// instrument_indices, mtf_margins, settings_baseline, panel_dismissals. A
// backup taken on v2 restored with every uploaded MTF margin list and all NSE
// index membership gone, and the guard test could not see it because it
// asserted a COUNT of 26 rather than the schema. v3 also redacts licence and
// trial state out of the settings row on dump (see lib/backup.ts).
//
// capital_goals (v3.6) joins the list WITHOUT a version bump, deliberately:
// since v3, restore semantics are per-key — an envelope that does not carry a
// table leaves it alone, one that carries it (even empty) is the restored
// truth. So a pre-goals v3 file restores into v3.6 cleanly (goals untouched),
// and a v3.6 file restores into v3.6 completely. Bumping to 4 would have
// bought nothing except older builds refusing new files whole. The one cost —
// a pre-3.6 build silently ignoring a newer file's goals — is inherent to any
// added table and is bounded at one row per account per bucket.
//
// bf_loss_lots (v3.6) joins on the same per-key rationale, no bump: an
// envelope without the key leaves today's lots alone, one carrying it is the
// restored truth; the bounded cost is a pre-3.6 build ignoring a newer file's
// hand-entered lots (a handful of rows the user can restate from filed ITRs).
//
// weekly_reviews and advance_tax_challans (v3.7) join on the SAME rationale and
// the version STAYS 3. Both are per-key like the two above, so a pre-3.7 file
// restores into v3.7 cleanly (reviews and challans untouched) and a v3.7 file
// restores completely; bumping to 4 would only make older builds refuse newer
// files whole — a strictly worse trade for the same bounded cost (a pre-3.7
// build ignoring a newer file's weekly notes and challan rows). Both are the
// user's own hand-entered records, so both TRAVEL in full: a weekly note is
// prose the user wrote, and a challan is a payment they can prove.
export const BACKUP_VERSION = 3;

// Order is insert-order for restore (parents-ish first); delete runs in reverse.
export const BACKUP_TABLES = [
  "accounts",
  // v4.7.0 C2 (migration 0079): the user's Edge Clinic experiments — their own
  // pre-registered comparisons, so they TRAVEL. Joins on the per-key rationale
  // above, no version bump: a pre-4.7 envelope does not carry the key and leaves
  // today's rows alone. No foreign key (0079's header), so the row order here is
  // a convention, not a constraint. `clinic_cache` is DERIVED and is not listed —
  // a restore drops it inside its transaction instead (lib/backup.ts).
  "clinic_experiments",
  "settings",
  "settings_baseline",
  "charge_config",
  "risk_config",
  "capital_snapshots",
  "capital_goals",
  "bf_loss_lots",
  "weekly_reviews",
  "advance_tax_challans",
  // v4.9.0 W2 (migration 0087): the record of each CA packet handed over, per
  // tax person — hashes only, no figures. Travels so "changed since the packet
  // you gave your CA" survives a move to a new machine (a restore recomputes
  // the current hashes; it never restores a figure). Per-key rationale, no bump.
  "ca_packets",
  "import_batches",
  "trades",
  // v4.9.0 W2 (migration 0084): the user's own trade tickets — plans written
  // before a fill — so they TRAVEL, on the per-key rationale above (no bump).
  // After `trades` by convention: `matched_trade_id` names a trade id, and
  // there is no foreign key (0084's header).
  "trade_tickets",
  "classification_overrides",
  "mtm_prices",
  "ipos",
  "restricted_securities",
  "ledger_entries",
  // v3.9: broker-stated figures (realised P&L, holdings, charges) — imported
  // journal data like ledger_entries; a restore without them loses the
  // reconciliation screen until every statement is re-imported.
  "broker_reference",
  "audit_log",
  "trade_legs",
  "symbol_aliases",
  "benchmark_prices",
  "instruments",
  "instrument_indices",
  "mtf_margins",
  "price_history",
  // v4.9.0 W2 (migrations 0085/0086): NSE F&O market data, beside price_history
  // and for its reason — rows fetched or uploaded on a past day may not be
  // downloadable again. No account_id. Per-key rationale, no bump.
  "fo_contract_marks",
  "fo_ban_history",
  "fo_ban_days",
  "corporate_actions",
  "playbooks",
  "margin_config",
  "trade_attachments",
  "broker_connections",
  "trading_sessions",
  "regulatory_rule_packs",
  "panel_dismissals",
] as const;

/**
 * settings columns REDACTED on dump and PRESERVED through restore.
 *
 * A backup travels — that is its purpose — and these three are not journal
 * data: the licence key is the buyer's entitlement (a shared backup was a
 * shared key), and the trial/ratchet pair is security state (restoring an old
 * backup lowered the clock high-water mark, defeating the tamper ratchet).
 * `lib/domain/settings-baseline.ts` already excluded all three from "restore
 * defaults" for the same reason — the backup path was the one left unguarded.
 */
export const SETTINGS_MACHINE_COLUMNS = [
  "licenseKey",
  "trialStartedAt",
  "clockHighWaterMark",
  "revocationListIssuedAt",
  // Consent is a statement a PERSON made on a MACHINE, not journal data.
  // Restoring someone else's backup must never switch an integration on, and
  // must never inherit their acknowledgement of its risks — so a restored
  // install starts exactly where a fresh one does: off, disclosure unseen.
  "openalgoEnabled",
  "openalgoAckVersion",
  // Telegram + auto-pull (v3.6, migration 0053) — the same consent rule as
  // OpenAlgo, plus two more machine kinds: credentials (the bot token is vault
  // ciphertext bound to THIS machine — unreadable elsewhere, and a chat id
  // identifies the user's Telegram account, so neither belongs in a file that
  // travels) and job bookkeeping (a restored "last sent/pulled" stamp would
  // suppress today's run or replay an old day's). telegram_send_time is a
  // machine column too: it only means anything alongside a consent this
  // restore deliberately does not carry.
  "telegramEnabled",
  "telegramAckVersion",
  "telegramSendTime",
  "lastTelegramSentDate",
  "telegramTokenEnc",
  "telegramChatId",
  "autoPullEnabled",
  "lastAutoPullDate",
  // First-run onboarding (v3.7, migration 0057) — machine state, not journal
  // data: whether THIS install has been through its first run. Restoring
  // someone else's backup must not hide the wizard from a new install, and
  // restoring your own must not re-show it on a machine that finished it.
  "onboardingCompletedAt",
  // The dashboard First read acknowledgement (v4.9.0 W1, migration 0083) — the
  // same rule as onboardingCompletedAt: whether THIS install's user has seen it.
  "firstReadSeenAt",
  // Bhavcopy history backfill (v4.0, migration 0066) — the same two machine
  // kinds already listed above, applied to one feature. The ack is CONSENT and
  // gets `openalgoAckVersion`'s exact treatment: blanked to null on dump, and
  // on restore replaced by whatever THIS machine had, so a restored backup can
  // neither grant nor revoke the agreement to download 252 files from NSE. The
  // progress is JOB BOOKKEEPING like `lastAutoPullDate`: it describes this
  // installation's own downloads, and inheriting a donor's "252 of 252 done"
  // would tell the user their window is filled when their price_history is
  // whatever the envelope carried.
  "bhavcopyBackfillAck",
  "bhavcopyBackfillProgress",
  // Live Desk feed (v4.0, migration 0067). The provider and the refresh
  // interval TRAVEL — they are preferences, and selecting "openalgo" is not
  // consent (registry.ts re-applies the gate above). `last_live_mark_date` does
  // not: the 0067 header calls it out by name. It is the "exactly one persisted
  // mark per position per day" stamp, so a restored stamp from the same IST day
  // suppresses today's live mark on this machine — job bookkeeping, like
  // last_telegram_sent_date and last_auto_pull_date.
  "lastLiveMarkDate",
  // Broker live-feed consent (v4.2, migration 0069). ONE column for every
  // broker feed — a JSON map of provider id → the disclosure version that
  // person accepted, `{"upstox":"1"}` — so it is exactly the
  // openalgoEnabled/openalgoAckVersion pair in one cell, and gets the same
  // treatment for the same reason: a consent is a statement a PERSON made on a
  // MACHINE, and a backup travels. Blanked to null on dump and replaced on
  // restore by whatever THIS machine had, so a restored file can neither grant
  // nor revoke somebody's acceptance of a live broker feed. Nullable, so the
  // blank is null — no SETTINGS_MACHINE_BLANKS entry is needed.
  "liveFeedAckJson",
  // Telegram stop/target alerts (v4.7.0 C5, migration 0080). The toggle is
  // telegramEnabled's kind: a switch that sends the user's positions' prices to
  // a third party and means nothing without the Telegram consent this list
  // already keeps on the machine — so a restored file can neither switch alerts
  // on nor off here (NOT NULL; blanks to off below). The window is
  // telegramSendTime's kind: a preference that only means anything beside that
  // consent. The summary date is job bookkeeping like lastTelegramSentDate: a
  // restored "summary sent today" stamp would silence today's line here. (The
  // receipts table, telegram_alerts_sent, is machine state too and is simply
  // not in BACKUP_TABLES — tests/backup-format.test.ts names it.)
  "telegramAlertsEnabled",
  "telegramAlertFrom",
  "telegramAlertTo",
  "lastTelegramAlertSummaryDate",
  // NSE F&O data (v4.9.0 W2, migrations 0085/0086, review W2-B "Consent"). The
  // two switches and the disclosure ack are CONSENT (openalgoEnabled /
  // telegramAckVersion's kind): a restored file can neither switch a download
  // from NSE on here nor inherit someone's acceptance of the disclosure. The
  // two stamps are JOB BOOKKEEPING like lastAutoPullDate: a restored "fetched
  // today" would suppress today's fetch on this machine. Unlike autoMtmEnabled
  // (the recorded leak in tests/backup-format.test.ts), neither switch travels.
  "foMarksEnabled",
  "nseDataAckVersion",
  "lastFoMarksDate",
  "foBanEnabled",
  "lastFoBanDate",
] as const;

/**
 * What a redacted machine column becomes in a dump.
 *
 * Null for every NULLABLE one — which was all of them until 2026-08-20, when
 * `openalgo_enabled` arrived as NOT NULL DEFAULT false and blanking it to null
 * made the restore INSERT violate the constraint: `restoreDatabase` returned
 * `{ok:false}` and nine backup round-trip tests failed at once. A NOT NULL
 * machine column needs its SAFE value, not null — and for a gate, safe is off.
 */
export const SETTINGS_MACHINE_BLANKS: Readonly<Record<string, unknown>> = {
  openalgoEnabled: false,
  // v3.6 (migration 0053): three more NOT NULL machine columns. Gates blank to
  // off; the send time blanks to its column default, not null.
  telegramEnabled: false,
  autoPullEnabled: false,
  // The schema default, past the F&O close: '15:45' from v4.6.0 (migration 0075),
  // '15:50' from v4.9.0 (migration 0082, F&O to 15:45 since 2026-12-07).
  telegramSendTime: "15:50",
  // v4.7.0 C5 (migration 0080): the alerts toggle is NOT NULL — a gate, so off.
  telegramAlertsEnabled: false,
  // v4.9.0 W2 (migrations 0085/0086): the two NSE F&O switches are NOT NULL
  // gates, so they blank to off.
  foMarksEnabled: false,
  foBanEnabled: false,
};

/** The value a redacted machine column carries in a dump / after a restore. */
export function settingsMachineBlank(col: string): unknown {
  return col in SETTINGS_MACHINE_BLANKS ? SETTINGS_MACHINE_BLANKS[col] : null;
}

/**
 * Broker credential columns, redacted from every dump for the same reason the
 * licence key is: a backup is a JOURNAL, and credentials belong to the
 * machine. Since v2.99.80 the stored values are vault ciphertext anyway —
 * unreadable off the machine — but carrying unreadable bytes into a backup
 * would only manufacture a "restore looks broken" report; a redacted column
 * plus a re-connect prompt is the honest shape. Rows redacted to "" are
 * DROPPED on restore: a connection without credentials is not a connection.
 */
export const BROKER_SECRET_COLUMNS = ["apiKey", "accessToken", "authJson"] as const;

export type BackupTable = (typeof BACKUP_TABLES)[number];

export interface BackupEnvelope {
  vyuhaBackup: true;
  version: number;
  createdAt: string;
  counts: Record<string, number>;
  tables: Record<string, unknown[]>;
  attachments?: { storedName: string; mime: string; dataBase64: string }[];
}

/**
 * scrypt cost parameters.
 *
 * v1 envelopes carried none, because they were written with node's defaults
 * (N=16384) — light for a key that protects an entire trading history, since
 * the file is offline and an attacker can grind it at their leisure. v2 raises
 * the cost and WRITES THE PARAMETERS DOWN, so the cost can be raised again
 * later without stranding files already on a user's disk.
 */
export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/** Node's defaults — what every v1 envelope was sealed with. */
export const SCRYPT_PARAMS_V1: ScryptParams = { N: 16384, r: 8, p: 1 };

/** OWASP's baseline scrypt cost. ~134 MB of memory per derivation. */
export const SCRYPT_PARAMS_V2: ScryptParams = { N: 1 << 17, r: 8, p: 1 };

/** Memory ceiling for a derivation: 128 · N · r, plus headroom. */
export function scryptMaxmem(params: ScryptParams): number {
  return 128 * params.N * params.r * 2;
}

export const ENCRYPTED_BACKUP_VERSION = 2;

export interface EncryptedBackupEnvelope {
  vyuhaEncrypted: true;
  /** 1 = node-default scrypt cost (no kdfParams); 2 = cost recorded explicitly. */
  version: number;
  algorithm: "aes-256-gcm";
  kdf: "scrypt";
  /** Absent on v1 envelopes — read SCRYPT_PARAMS_V1 in that case. */
  kdfParams?: ScryptParams;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

/** The cost an envelope was sealed with; v1 files predate the field. */
export function paramsOf(env: EncryptedBackupEnvelope): ScryptParams {
  const p = env.kdfParams;
  if (!p || typeof p.N !== "number" || typeof p.r !== "number" || typeof p.p !== "number") return SCRYPT_PARAMS_V1;
  return p;
}

export interface ValidationResult {
  ok: boolean;
  message: string;
  tables?: Record<string, unknown[]>;
}

/** Validate an untrusted object is a Vyuha backup before restoring from it. */
export function validateBackup(obj: unknown): ValidationResult {
  if (!obj || typeof obj !== "object") return { ok: false, message: "Not a JSON object." };
  const o = obj as Record<string, unknown>;
  if (o.vyuhaBackup !== true) return { ok: false, message: "Not a Vyuha backup (missing marker)." };
  if (typeof o.version !== "number") return { ok: false, message: "Backup is missing a version." };
  if (o.version > BACKUP_VERSION) return { ok: false, message: `Backup version ${o.version} is newer than this app supports (${BACKUP_VERSION}).` };
  if (!o.tables || typeof o.tables !== "object") return { ok: false, message: "Backup has no tables." };
  const tables = o.tables as Record<string, unknown[]>;
  for (const name of Object.keys(tables)) {
    if (!Array.isArray(tables[name])) return { ok: false, message: `Table "${name}" is not an array.` };
  }
  return { ok: true, message: "Valid Vyuha backup.", tables };
}

export function isEncryptedBackup(obj: unknown): obj is EncryptedBackupEnvelope {
  if (!obj || typeof obj !== "object") return false;
  const o = obj as Record<string, unknown>;
  return o.vyuhaEncrypted === true && o.algorithm === "aes-256-gcm" && o.kdf === "scrypt" &&
    [o.salt, o.iv, o.tag, o.ciphertext].every((v) => typeof v === "string");
}
