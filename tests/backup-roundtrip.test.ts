import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

// Raised timeouts, measured LOCALLY on 2026-12-10 (AGENTS.md "Testing"): almost every case here does a
// real restore, and each restore re-runs the data fixes on the restored rows, about 1.5 s apiece whatever
// the envelope holds. So no smaller book brings a case under the 300 ms budget. Cases run 1.3–3.4 s each
// (the encrypted round trip took 3,395 ms; "reports 33 of 34", which does two restores, took 3,139 /
// 3,265 ms alone and 2,916 ms beside edge-clinic). The beforeAll (migrated + seeded temp DB) took
// 3,515 / 3,647 ms. On the macOS Intel release runner (v4.9.0, DECISIONS 2026-12-10 session 45),
// "33 of 34" timed out at vitest's default 5 s, so that runner is > 1.5x slower here, and AGENTS.md
// measures the Windows runner at > 15x on SQLite-file work. 30 s per case is ~9x the slowest local
// case; 60 s for hooks is ~16x the local beforeAll.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * A1 — the backup is the ONLY copy of a user's trading life. tests/backup-format
 * covers the envelope shape; this file covers the thing that actually matters:
 * that a dump, once restored, reproduces the database it came from.
 *
 * Everything here goes through a real migrated SQLite file (see helpers/temp-db),
 * because the bugs this is guarding against — a wiped attachment directory, a
 * half-applied restore, paise read back as rupees — cannot occur in a mock.
 */

let t: TempDb;
// Loaded dynamically: lib/backup imports lib/db, which binds its file at import
// time. See the note in helpers/temp-db.ts.
let backup: typeof import("@/lib/backup");

beforeAll(async () => {
  t = await openTempDb("backup", { seed: true });
  backup = await import("@/lib/backup");
});

afterAll(() => t?.cleanup());

/** Reset user tables between tests; leaves the seeded config alone. */
function clearTrades() {
  t.db.delete(t.schema.tradeAttachments).run();
  t.db.delete(t.schema.trades).run();
  if (fs.existsSync(t.attachmentsDir)) fs.rmSync(t.attachmentsDir, { recursive: true, force: true });
}

function writeAttachment(name: string, body: string, tradeId: number) {
  fs.mkdirSync(t.attachmentsDir, { recursive: true });
  fs.writeFileSync(path.join(t.attachmentsDir, name), body);
  t.db.insert(t.schema.tradeAttachments).values({ tradeId, fileName: name, storedName: name, mime: "image/png", sizeBytes: body.length }).run();
}

describe("backup round-trip", () => {
  it("reproduces every table after a wipe", () => {
    clearTrades();
    t.db.insert(t.schema.trades).values([
      tradeRow({ symbol: "TCS", buyQty: 10, avgBuyPrice: 2057.5, isOpen: true }),
      tradeRow({ symbol: "INFY", buyQty: 5, avgBuyPrice: 1500.25, isOpen: false }),
    ]).run();

    const before = backup.dbCounts();
    const dump = backup.dumpDatabase();

    // Wipe the way a fresh install would look, then restore.
    t.db.delete(t.schema.trades).run();
    expect(t.db.select().from(t.schema.trades).all()).toHaveLength(0);

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    expect(backup.dbCounts()).toEqual(before);

    const rows = t.db.select().from(t.schema.trades).all().sort((a, b) => a.symbol.localeCompare(b.symbol));
    expect(rows.map((r) => r.symbol)).toEqual(["INFY", "TCS"]);
    expect(rows[1].avgBuyPrice).toBe(2057.5);
    expect(rows[0].isOpen).toBe(false);
    expect(rows[1].isOpen).toBe(true);
  });

  it("round-trips money without re-scaling it", () => {
    // Invariant #1: money is integer paise at rest, rupees at runtime. A backup
    // that multiplies or divides by 100 on the way through is a 100x bug that
    // would look plausible on screen.
    clearTrades();
    t.db.insert(t.schema.trades).values(tradeRow({ buyValue: 1234.56, netPnl: -987.65, riskAmount: 1000 })).run();

    const dump = backup.dumpDatabase();
    t.db.delete(t.schema.trades).run();
    backup.restoreDatabase(dump);

    const row = t.db.select().from(t.schema.trades).all()[0];
    expect(row.buyValue).toBe(1234.56);
    expect(row.netPnl).toBe(-987.65);
    expect(row.riskAmount).toBe(1000);
  });

  it("restores attachment bytes alongside their rows", () => {
    clearTrades();
    const id = t.db.insert(t.schema.trades).values(tradeRow()).returning({ id: t.schema.trades.id }).get()!.id;
    writeAttachment("chart-a.png", "PNG-BYTES-A", id);

    const dump = backup.dumpDatabase();
    expect(dump.attachments).toHaveLength(1);

    fs.rmSync(t.attachmentsDir, { recursive: true, force: true });
    t.db.delete(t.schema.tradeAttachments).run();

    backup.restoreDatabase(dump);
    expect(t.db.select().from(t.schema.tradeAttachments).all()).toHaveLength(1);
    expect(fs.readFileSync(path.join(t.attachmentsDir, "chart-a.png"), "utf8")).toBe("PNG-BYTES-A");
  });

  it("does NOT delete attachment files when restoring a backup that excludes them", () => {
    // A2 — dumpDatabase(false) still emits `attachments: []`, and an empty array
    // is truthy. Guarding on presence rather than length wipes every screenshot
    // on disk while restoring the trade_attachments rows that point at them.
    clearTrades();
    const id = t.db.insert(t.schema.trades).values(tradeRow()).returning({ id: t.schema.trades.id }).get()!.id;
    writeAttachment("chart-keep.png", "MUST-SURVIVE", id);

    const dump = backup.dumpDatabase(false);
    expect(dump.attachments ?? []).toHaveLength(0);

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);

    // The rows came back, so the files they reference must still be there.
    expect(t.db.select().from(t.schema.tradeAttachments).all()).toHaveLength(1);
    expect(fs.existsSync(path.join(t.attachmentsDir, "chart-keep.png"))).toBe(true);
    expect(fs.readFileSync(path.join(t.attachmentsDir, "chart-keep.png"), "utf8")).toBe("MUST-SURVIVE");
  });

  it("leaves the database and attachments untouched when a restore fails", () => {
    // A3 — a restore that throws partway must not leave a half-empty journal.
    clearTrades();
    const id = t.db.insert(t.schema.trades).values(tradeRow({ symbol: "SURVIVOR" })).returning({ id: t.schema.trades.id }).get()!.id;
    writeAttachment("chart-safe.png", "SAFE", id);

    const good = backup.dumpDatabase();
    // `trades` passes validateBackup (it is an array) but fails on insert:
    // broker/bucket/segment/... are NOT NULL with no default.
    const broken = { ...good, tables: { ...good.tables, trades: [{ id: 99 }] } };

    const res = backup.restoreDatabase(broken);
    expect(res.ok).toBe(false);

    const rows = t.db.select().from(t.schema.trades).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].symbol).toBe("SURVIVOR");
    expect(fs.readFileSync(path.join(t.attachmentsDir, "chart-safe.png"), "utf8")).toBe("SAFE");
  });

  it("recreates a Primary account when the backup has none", () => {
    clearTrades();
    const dump = backup.dumpDatabase();
    const res = backup.restoreDatabase({ ...dump, tables: { ...dump.tables, accounts: [] } });
    expect(res.ok).toBe(true);
    const accounts = t.db.select().from(t.schema.accounts).all();
    expect(accounts).toHaveLength(1);
    expect(accounts[0].name).toBe("Primary");
  });
});

describe("encrypted backups", () => {
  it("round-trips through encrypt → decrypt → restore", () => {
    clearTrades();
    t.db.insert(t.schema.trades).values(tradeRow({ symbol: "SECRET", buyValue: 4321.99 })).run();

    const dump = backup.dumpDatabase();
    const sealed = backup.encryptBackup(dump, "correct horse battery");
    expect(sealed.vyuhaEncrypted).toBe(true);
    expect(JSON.stringify(sealed)).not.toContain("SECRET");

    t.db.delete(t.schema.trades).run();

    const opened = backup.decryptBackup(sealed, "correct horse battery");
    const res = backup.restoreDatabase(opened);
    expect(res.ok).toBe(true);

    const row = t.db.select().from(t.schema.trades).all()[0];
    expect(row.symbol).toBe("SECRET");
    expect(row.buyValue).toBe(4321.99);
  });

  it("rejects a wrong password without leaking why", () => {
    const sealed = backup.encryptBackup(backup.dumpDatabase(), "the-right-one");
    expect(() => backup.decryptBackup(sealed, "the-wrong-one")).toThrow(/could not decrypt/i);
  });

  it("rejects tampered ciphertext (GCM authentication)", () => {
    const sealed = backup.encryptBackup(backup.dumpDatabase(), "password123");
    const raw = Buffer.from(sealed.ciphertext, "base64");
    raw[Math.floor(raw.length / 2)] ^= 0xff;
    const tampered = { ...sealed, ciphertext: raw.toString("base64") };
    expect(() => backup.decryptBackup(tampered, "password123")).toThrow(/could not decrypt/i);
  });

  it("refuses a password too short to be worth encrypting with", () => {
    expect(() => backup.encryptBackup(backup.dumpDatabase(), "short")).toThrow(/8 characters/i);
  });

  it("still opens a v1 envelope written with the old scrypt cost", () => {
    // A4 raised the KDF cost and recorded the parameters in the envelope.
    // Backups written before that carry no params and must keep opening.
    const dump = backup.dumpDatabase();
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = scryptSync("legacy-password", salt, 32); // Node defaults: N=16384
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(dump), "utf8"), cipher.final()]);
    const legacy = {
      vyuhaEncrypted: true as const,
      version: 1 as const,
      algorithm: "aes-256-gcm" as const,
      kdf: "scrypt" as const,
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };

    const opened = backup.decryptBackup(legacy, "legacy-password") as { vyuhaBackup: boolean };
    expect(opened.vyuhaBackup).toBe(true);
  });

  it("previews an encrypted backup without restoring it", () => {
    clearTrades();
    t.db.insert(t.schema.trades).values(tradeRow()).run();
    const sealed = backup.encryptBackup(backup.dumpDatabase(), "preview-password");
    const p = backup.previewBackup(sealed, "preview-password") as { ok: boolean; counts?: Record<string, number> };
    expect(p.ok).toBe(true);
    expect(p.counts?.trades).toBe(1);
    // Previewing must not have changed anything.
    expect(t.db.select().from(t.schema.trades).all()).toHaveLength(1);
  });
});

describe("v3: the four tables the list had fallen behind on", () => {
  it("round-trips mtf_margins — user uploads must survive backup → wipe → restore", () => {
    t.db.insert(t.schema.mtfMargins).values({ broker: "dhan", symbol: "RELIANCE", marginPct: 25, asOf: "2026-08-01", source: "upload: dhan.json" }).run();
    const dump = backup.dumpDatabase(false);
    expect(dump.tables.mtf_margins?.length).toBeGreaterThanOrEqual(1);

    t.db.delete(t.schema.mtfMargins).run();
    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const rows = t.db.select().from(t.schema.mtfMargins).all();
    expect(rows.some((r) => r.symbol === "RELIANCE" && r.marginPct === 25)).toBe(true);
  });

  it("a v2 envelope (no mtf_margins key) leaves today's rows ALONE instead of wiping them", () => {
    // The old restore deleted every BACKUP_TABLES table then reinserted
    // `tables[name] ?? []` — a pre-v3 file would have zeroed uploads it never
    // claimed to hold. Absent key = preserve; present-but-empty = truly empty.
    t.db.delete(t.schema.mtfMargins).run();
    t.db.insert(t.schema.mtfMargins).values({ broker: "groww", symbol: "TCS", marginPct: 30, asOf: "2026-08-01", source: "upload: groww.json" }).run();

    const dump = backup.dumpDatabase(false);
    delete (dump.tables as Record<string, unknown>).mtf_margins; // simulate a v2 file
    dump.version = 2;

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const rows = t.db.select().from(t.schema.mtfMargins).all();
    expect(rows.some((r) => r.symbol === "TCS")).toBe(true);
  });
});

describe("capital_goals joins the envelope (v3.6, no version bump — per-key restore semantics)", () => {
  it("round-trips a goal — including its paise-at-rest money columns, unscaled", () => {
    t.db.delete(t.schema.capitalGoals).run();
    t.db.insert(t.schema.capitalGoals).values({
      accountId: 1, bucket: "equity", kind: "absolute",
      targetAmount: 2000000.55, baselineCapital: 1500000.25,
      baselineDate: "2026-09-01", targetDate: "2027-03-31",
    }).run();

    const dump = backup.dumpDatabase(false);
    expect(dump.tables.capital_goals).toHaveLength(1);

    t.db.delete(t.schema.capitalGoals).run();
    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const row = t.db.select().from(t.schema.capitalGoals).all()[0];
    // Invariant 1: paise at rest, rupees at runtime — a ×100 through the
    // backup would read as ₹20,00,00,055 here.
    expect(row.targetAmount).toBe(2000000.55);
    expect(row.baselineCapital).toBe(1500000.25);
    expect(row.bucket).toBe("equity");
  });

  it("a pre-goals v3 envelope leaves today's goals alone (absent key = preserve)", () => {
    t.db.delete(t.schema.capitalGoals).run();
    t.db.insert(t.schema.capitalGoals).values({
      accountId: 1, bucket: "total", kind: "pct_profit", pctTarget: 15,
      baselineCapital: 1000000, baselineDate: "2026-09-01",
    }).run();

    const dump = backup.dumpDatabase(false);
    delete (dump.tables as Record<string, unknown>).capital_goals; // simulate a pre-3.6 file

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    expect(t.db.select().from(t.schema.capitalGoals).all().some((r) => r.bucket === "total")).toBe(true);
  });
});

describe("bf_loss_lots joins the envelope (v3.6, no version bump — per-key restore semantics)", () => {
  it("round-trips a lot — including its paise-at-rest money columns, unscaled", () => {
    t.db.delete(t.schema.bfLossLots).run();
    t.db.insert(t.schema.bfLossLots).values({
      accountId: 1, incurredFy: "2022-23", head: "stcl",
      amount: 60000.55, originalAmount: 90000.25, note: "AY 2023-24 ITR-3",
    }).run();

    const dump = backup.dumpDatabase(false);
    expect(dump.tables.bf_loss_lots).toHaveLength(1);

    t.db.delete(t.schema.bfLossLots).run();
    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const row = t.db.select().from(t.schema.bfLossLots).all()[0];
    // Invariant 1: paise at rest, rupees at runtime — a ×100 through the
    // backup would read as ₹60,00,055 here.
    expect(row.amount).toBe(60000.55);
    expect(row.originalAmount).toBe(90000.25);
    expect(row.incurredFy).toBe("2022-23");
    expect(row.head).toBe("stcl");
  });

  it("a pre-lots v3 envelope leaves today's lots alone (absent key = preserve)", () => {
    t.db.delete(t.schema.bfLossLots).run();
    t.db.insert(t.schema.bfLossLots).values({
      accountId: 1, incurredFy: "2020-21", head: "speculative", amount: 7000,
    }).run();

    const dump = backup.dumpDatabase(false);
    delete (dump.tables as Record<string, unknown>).bf_loss_lots; // simulate a pre-3.6 file

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    expect(t.db.select().from(t.schema.bfLossLots).all().some((r) => r.incurredFy === "2020-21")).toBe(true);
  });
});

describe("v3: licence and trial state stay on the machine", () => {
  it("the dump carries no licence key and no trial clock", () => {
    t.db.update(t.schema.settings).set({
      licenseKey: "VYUHA-someone.signedkey",
      trialStartedAt: "2026-08-01",
      clockHighWaterMark: "2026-08-12",
    }).run();

    const dump = backup.dumpDatabase(false);
    const s = (dump.tables.settings as Record<string, unknown>[])[0];
    // A backup travels — a shared file must not be a shared key or a trial reset.
    expect(s.licenseKey).toBeNull();
    expect(s.trialStartedAt).toBeNull();
    expect(s.clockHighWaterMark).toBeNull();
    expect(JSON.stringify(dump)).not.toContain("VYUHA-someone");
  });

  it("restore keeps THIS machine's key and ratchet, whatever the envelope carries", () => {
    t.db.update(t.schema.settings).set({
      licenseKey: "VYUHA-mine.key",
      trialStartedAt: "2026-08-01",
      clockHighWaterMark: "2026-08-12",
    }).run();

    // A hostile/old envelope carrying someone else's key and a LOWER ratchet.
    const dump = backup.dumpDatabase(false);
    const s = (dump.tables.settings as Record<string, unknown>[])[0];
    s.licenseKey = "VYUHA-theirs.key";
    s.trialStartedAt = null;            // would reopen the trial
    s.clockHighWaterMark = "2020-01-01"; // would lower the tamper ratchet

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const after = t.db.select().from(t.schema.settings).all()[0];
    expect(after.licenseKey).toBe("VYUHA-mine.key");
    expect(after.trialStartedAt).toBe("2026-08-01");
    expect(after.clockHighWaterMark).toBe("2026-08-12");
  });

  it("a backup neither carries nor grants an integration consent — and a NOT NULL machine column still restores", () => {
    // Two properties in one test because they broke as one:
    //
    //  1. Consent is a statement a PERSON made on a MACHINE. Restoring anyone's
    //     backup must leave the OpenAlgo gate exactly where a fresh install
    //     leaves it — off, disclosure unseen — even when the envelope says on.
    //  2. openalgo_enabled is NOT NULL. Redacting it to null (what every other
    //     machine column gets) made the restore INSERT violate the constraint,
    //     so restoreDatabase returned ok:false and took the whole round-trip
    //     down with it. A NOT NULL machine column needs its SAFE value, and
    //     for a gate the safe value is off — see settingsMachineBlank().
    t.db.update(t.schema.settings).set({ openalgoEnabled: false, openalgoAckVersion: null }).run();

    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    // The dump itself must not be able to say "on" — redaction happens there.
    expect(dumped.openalgoEnabled).toBe(false);
    expect(dumped.openalgoAckVersion).toBeNull();

    // Now forge an envelope that claims the integration was on and accepted.
    dumped.openalgoEnabled = true;
    dumped.openalgoAckVersion = "1";

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true); // property 2: NOT NULL survives the round trip
    const after = t.db.select().from(t.schema.settings).all()[0];
    expect(after.openalgoEnabled).toBe(false); // property 1: no inherited consent
    expect(after.openalgoAckVersion).toBeNull();
  });

  it("telegram + auto-pull state (v3.6, migration 0053) neither travels in a dump nor restores from a forged envelope", () => {
    // This machine's live state: connected, sent today, custom time — exactly
    // what must stay HERE.
    t.db.update(t.schema.settings).set({
      telegramEnabled: false,
      telegramAckVersion: null,
      telegramSendTime: "16:00",
      lastTelegramSentDate: "2026-09-01",
      telegramTokenEnc: "venc:1:AAAA:BBBB:CCCC",
      telegramChatId: "987654321",
      autoPullEnabled: false,
      lastAutoPullDate: "2026-08-30",
    }).run();

    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    // The dump REDACTS every one of them: gates to their safe value (off),
    // the send time to its column default, everything else to null. The bot
    // token and chat id in particular must never appear anywhere in the file.
    expect(dumped.telegramEnabled).toBe(false);
    expect(dumped.telegramAckVersion).toBeNull();
    expect(dumped.telegramSendTime).toBe("15:50"); // the schema default since migration 0082 (0075: 15:45)
    expect(dumped.lastTelegramSentDate).toBeNull();
    expect(dumped.telegramTokenEnc).toBeNull();
    expect(dumped.telegramChatId).toBeNull();
    expect(dumped.autoPullEnabled).toBe(false);
    expect(dumped.lastAutoPullDate).toBeNull();
    expect(JSON.stringify(dump)).not.toContain("venc:1:AAAA");
    expect(JSON.stringify(dump)).not.toContain("987654321");

    // Now FORGE an envelope claiming everything was on, consented, connected
    // and freshly stamped — the openalgo forged-envelope, extended.
    dumped.telegramEnabled = true;
    dumped.telegramAckVersion = 1;
    dumped.telegramTokenEnc = "venc:1:XXXX:YYYY:ZZZZ";
    dumped.telegramChatId = "111";
    dumped.lastTelegramSentDate = "2020-01-01";
    dumped.telegramSendTime = "03:00";
    dumped.autoPullEnabled = true;
    dumped.lastAutoPullDate = "2020-01-01";

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true); // the NOT NULL machine columns survive the trip
    const after = t.db.select().from(t.schema.settings).all()[0];
    // Restore keeps THIS machine's values — never the envelope's. The forged
    // "on + acked" grants nothing, the forged token and chat id land nowhere,
    // and the forged stamps cannot replay or suppress a day's run.
    expect(after.telegramEnabled).toBe(false);
    expect(after.telegramAckVersion).toBeNull();
    expect(after.telegramSendTime).toBe("16:00");
    expect(after.lastTelegramSentDate).toBe("2026-09-01");
    expect(after.telegramTokenEnc).toBe("venc:1:AAAA:BBBB:CCCC");
    expect(after.telegramChatId).toBe("987654321");
    expect(after.autoPullEnabled).toBe(false);
    expect(after.lastAutoPullDate).toBe("2026-08-30");
  });

  it("restore into an EMPTY settings table still blanks a forged envelope's machine columns", () => {
    // A fresh/wiped install has NO settings row pre-restore, so there is no
    // machine state to re-apply — but the machine-column pass must still run:
    // guarding it on `machineSettings` being present let a forged envelope's
    // consent, credentials and stamps land VERBATIM on exactly the installs
    // with nothing of their own to overwrite them. Red-on-revert: put the
    // `if (machineSettings)` guard back around the keep-loop in lib/backup.ts
    // and every assertion below fails.
    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    dumped.telegramEnabled = true;
    dumped.telegramAckVersion = 1;
    dumped.telegramTokenEnc = "venc:1:FORGED:TOKEN:BYTES";
    dumped.telegramChatId = "444555666";
    dumped.telegramSendTime = "03:00";
    dumped.lastTelegramSentDate = "2020-01-01";
    dumped.autoPullEnabled = true;
    dumped.lastAutoPullDate = "2020-01-01";
    dumped.openalgoEnabled = true;
    dumped.openalgoAckVersion = "1";
    dumped.licenseKey = "VYUHA-forged.key";

    t.db.delete(t.schema.settings).run();

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const after = t.db.select().from(t.schema.settings).all()[0];
    // Every machine column lands at its dump-blank value, never the forgery.
    expect(after.telegramEnabled).toBe(false);
    expect(after.telegramAckVersion).toBeNull();
    expect(after.telegramTokenEnc).toBeNull();
    expect(after.telegramChatId).toBeNull();
    expect(after.telegramSendTime).toBe("15:50");
    expect(after.lastTelegramSentDate).toBeNull();
    expect(after.autoPullEnabled).toBe(false);
    expect(after.lastAutoPullDate).toBeNull();
    expect(after.openalgoEnabled).toBe(false);
    expect(after.openalgoAckVersion).toBeNull();
    expect(after.licenseKey).toBeNull();
  });
});

describe("weekly_reviews joins the envelope (v3.7, no version bump — per-key restore semantics)", () => {
  it("round-trips a week's review, note and score-as-seen included", () => {
    t.db.delete(t.schema.weeklyReviews).run();
    t.db.insert(t.schema.weeklyReviews).values({
      accountId: 1, weekStart: "2026-08-31", note: "Cut size after Tuesday.",
      completedAt: "2026-09-06T10:00:00Z", scoreAtCompletion: 62,
    }).run();

    const dump = backup.dumpDatabase(false);
    expect(dump.tables.weekly_reviews).toHaveLength(1);

    t.db.delete(t.schema.weeklyReviews).run();
    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const row = t.db.select().from(t.schema.weeklyReviews).all()[0];
    // The user's own prose must survive verbatim — a backup is the only copy.
    expect(row.note).toBe("Cut size after Tuesday.");
    expect(row.weekStart).toBe("2026-08-31");
    // Score-as-seen is a historical fact, restored as-is and never recomputed.
    expect(row.scoreAtCompletion).toBe(62);
    expect(row.completedAt).toBe("2026-09-06T10:00:00Z");
  });

  it("a pre-3.7 v3 envelope leaves today's reviews alone (absent key = preserve)", () => {
    t.db.delete(t.schema.weeklyReviews).run();
    t.db.insert(t.schema.weeklyReviews).values({ accountId: 1, weekStart: "2026-07-06", note: "kept" }).run();

    const dump = backup.dumpDatabase(false);
    delete (dump.tables as Record<string, unknown>).weekly_reviews; // simulate a pre-3.7 file

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    expect(t.db.select().from(t.schema.weeklyReviews).all().some((r) => r.weekStart === "2026-07-06")).toBe(true);
  });
});

describe("advance_tax_challans joins the envelope (v3.7, no version bump — per-key restore semantics)", () => {
  it("round-trips a challan — including its paise-at-rest money column, unscaled", () => {
    t.db.delete(t.schema.advanceTaxChallans).run();
    t.db.insert(t.schema.advanceTaxChallans).values({
      accountId: 1, fy: "2026-27", paidOn: "2026-06-14", amount: 45000.55,
      bsrCode: "0510308", challanSerial: "02931", note: "Q1 instalment",
    }).run();

    const dump = backup.dumpDatabase(false);
    expect(dump.tables.advance_tax_challans).toHaveLength(1);

    t.db.delete(t.schema.advanceTaxChallans).run();
    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const row = t.db.select().from(t.schema.advanceTaxChallans).all()[0];
    // Invariant 1: paise at rest, rupees at runtime — a ×100 through the
    // backup would read as ₹45,00,055 here.
    expect(row.amount).toBe(45000.55);
    expect(row.fy).toBe("2026-27");
    expect(row.paidOn).toBe("2026-06-14");
    expect(row.bsrCode).toBe("0510308");
    expect(row.challanSerial).toBe("02931");
  });

  it("a pre-3.7 v3 envelope leaves today's challans alone (absent key = preserve)", () => {
    t.db.delete(t.schema.advanceTaxChallans).run();
    t.db.insert(t.schema.advanceTaxChallans).values({ accountId: 1, fy: "2025-26", paidOn: "2025-09-15", amount: 10000 }).run();

    const dump = backup.dumpDatabase(false);
    delete (dump.tables as Record<string, unknown>).advance_tax_challans; // simulate a pre-3.7 file

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    expect(t.db.select().from(t.schema.advanceTaxChallans).all().some((r) => r.fy === "2025-26")).toBe(true);
  });
});

describe("onboarding state (v3.7, migration 0057) is machine state, not journal data", () => {
  it("never travels in a dump, and a forged envelope cannot set or clear it", () => {
    // This machine finished its first run months ago.
    t.db.update(t.schema.settings).set({ onboardingCompletedAt: "2026-06-19T09:00:00Z" }).run();

    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    expect(dumped.onboardingCompletedAt).toBeNull();

    // Forge an envelope that claims a DIFFERENT first-run date — restoring
    // someone else's backup must neither re-show the wizard here nor rewrite
    // when this install was set up.
    dumped.onboardingCompletedAt = "2020-01-01T00:00:00Z";

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    expect(t.db.select().from(t.schema.settings).all()[0].onboardingCompletedAt).toBe("2026-06-19T09:00:00Z");
  });

  it("restoring into a fresh install leaves the wizard OWED, whatever the envelope says", () => {
    // No settings row of our own = no machine state to keep, so the column must
    // land at its dump-blank (null) rather than inheriting the author's stamp —
    // otherwise a restored backup silently skips a real fresh install's setup.
    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    dumped.onboardingCompletedAt = "2020-01-01T00:00:00Z";

    t.db.delete(t.schema.settings).run();

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    expect(t.db.select().from(t.schema.settings).all()[0].onboardingCompletedAt).toBeNull();
  });
});

describe("connection pragmas", () => {
  it("sets a busy timeout before WAL, so concurrent openers wait instead of erroring", () => {
    // `next build` opens this file from several worker processes at once. With
    // no timeout the second one fails instantly with SQLITE_BUSY — which is how
    // the macOS build broke while Linux passed on timing luck alone.
    expect(t.sqlite.pragma("busy_timeout", { simple: true })).toBeGreaterThanOrEqual(10000);
    expect(String(t.sqlite.pragma("journal_mode", { simple: true })).toLowerCase()).toBe("wal");
  });
});

/**
 * v3.8 — a restore RE-RUNS the data fixes (owner ruling 2026-09-04).
 *
 * `data_fixes` is deliberately not in the envelope (tests/backup-format): the
 * markers say what THIS database applied, and the donor's rows may pre-date a
 * fix — a v3.7 backup keys its Paytm rows on the label. Restore therefore
 * forgets every marker and runs the fixes on the restored rows, inside the
 * restore transaction (lib/backup.ts → lib/db/data-fixes.ts).
 */
describe("restore re-runs the data fixes on the restored rows", () => {
  it("a Paytm row hashed on its label comes back ISIN-keyed, and the marker is present again", async () => {
    const { dedupHash, PAYTM_BROKER } = await import("@/lib/import/dedup");
    const { PAYTM_DEDUP_FIX } = await import("@/lib/db/data-fixes");
    const marker = () => t.sqlite.prepare("SELECT name FROM data_fixes WHERE name = ?").get(PAYTM_DEDUP_FIX);

    clearTrades();
    const key = {
      broker: PAYTM_BROKER, tradingsymbol: "SYNALPHA", isin: "INE0SYN01001",
      buyQty: 7, avgBuyPrice: 209.51, buyValue: 1466.57, sellQty: 0, avgSellPrice: 0, sellValue: 0,
      buyDate: "2026-08-03", sellDate: null,
    };
    // The hash every release before 0059 stored: keyed on the LABEL (the
    // module's own rule for a Paytm row without an ISIN reproduces it).
    const labelHash = dedupHash({ ...key, isin: null });
    const isinHash = dedupHash(key);
    expect(labelHash).not.toBe(isinHash);

    t.db.insert(t.schema.trades).values(tradeRow({ ...key, symbol: "SYNALPHA", dedupHash: labelHash })).run();
    // The envelope as a v3.7 install would have written it — no data_fixes,
    // and the row still on the label hash.
    const dump = backup.dumpDatabase(false);
    expect(dump.tables.data_fixes).toBeUndefined();
    expect((dump.tables.trades as { dedupHash: string }[]).map((r) => r.dedupHash)).toEqual([labelHash]);

    // The receiving database has already applied the fix (its marker exists) —
    // exactly the case a marker carried over, or left in place, would skip.
    expect(marker()).toBeTruthy();
    t.db.delete(t.schema.trades).run();

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);
    const rows = t.db.select().from(t.schema.trades).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupHash).toBe(isinHash);
    expect(marker()).toBeTruthy();
  });
});

describe("the restore message counts the tables the ENVELOPE carried", () => {
  it("reports 33 of 34 for an envelope missing one table, not the build's whole list", async () => {
    // `Restored N rows across ${BACKUP_TABLES.length} tables` said 34 for an
    // envelope that carried 33 — a count describing rows nobody had
    // (invariant 6). Absent key = table preserved, not restored.
    const fmt = await import("@/lib/backup-format");
    const dump = backup.dumpDatabase(false);
    const carried = fmt.BACKUP_TABLES.filter((n) => dump.tables[n] !== undefined).length;
    expect(carried).toBe(fmt.BACKUP_TABLES.length);

    const full = backup.restoreDatabase(dump);
    expect(full.ok).toBe(true);
    expect(full.message).toContain(`across ${fmt.BACKUP_TABLES.length} tables`);

    const partial = backup.dumpDatabase(false);
    delete (partial.tables as Record<string, unknown>).mtf_margins;
    const res = backup.restoreDatabase(partial);
    expect(res.ok).toBe(true);
    expect(res.message).toContain(`across ${fmt.BACKUP_TABLES.length - 1} tables`);
    expect(res.message).not.toContain(`across ${fmt.BACKUP_TABLES.length} tables`);
    // Two real restores (the full envelope is the positive control, the partial one the property):
    // the file-level timeout at the top carries this case's measurements.
  });
});

describe("the Atlas cache is DERIVED, so a restore drops it", () => {
  it("clears atlas_daily / atlas_metric / atlas_staleness inside the restore transaction", () => {
    // The three tables are outside BACKUP_TABLES because every row is
    // reproducible from `price_history` — and `price_history` is exactly what
    // the restore just replaced. Migration 0065: a snapshot is bound to its
    // inputs by `input_checksum`, so once the bars change it is "stale
    // EVIDENCE — something that was true of inputs we no longer have — and
    // never re-served as data". Left behind, a snapshot from a LATER anchor
    // than the restored bars can produce out-ranks every recompute
    // (getStoredSnapshot reads max(as_of)) and is served forever.
    t.sqlite.prepare(
      "INSERT INTO atlas_daily (as_of, generated_at, spec_version, source_mode, input_checksum, universe_included, universe_excluded, anchor_coverage, payload_json) VALUES (?,?,?,?,?,?,?,?,?)",
    ).run("2099-01-01", "2099-01-01T00:00:00Z", "1.0.0", "bhavcopy_local", "deadbeef", 2, 0, 2, "{}");
    t.sqlite.prepare(
      "INSERT INTO atlas_metric (as_of, metric, group_kind, group_name, numerator, denominator) VALUES (?,?,?,?,?,?)",
    ).run("2099-01-01", "A1", "market", "*", 1, 2);
    t.sqlite.prepare(
      "INSERT INTO atlas_staleness (as_of, symbol, reason) VALUES (?,?,?)",
    ).run("2099-01-01", "TCS", "no_bar_on_anchor");

    const dump = backup.dumpDatabase(false);
    // The envelope never carried them, and must not start now.
    expect(dump.tables.atlas_daily).toBeUndefined();

    const res = backup.restoreDatabase(dump);
    expect(res.ok).toBe(true);

    for (const table of ["atlas_daily", "atlas_metric", "atlas_staleness"]) {
      const n = (t.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
      expect(n, `${table} still holds a snapshot of bars this database no longer has`).toBe(0);
    }
  });

  it("keeps THIS machine's backfill consent and progress, whatever the envelope says", () => {
    // Same rule as the OpenAlgo pair: consent is a statement a PERSON made on a
    // MACHINE, and the progress describes THIS installation's downloads. Before
    // migration 0066's columns joined SETTINGS_MACHINE_COLUMNS a restore wiped
    // both — the consent to download 252 files was re-asked and the record of
    // what had already been fetched was lost.
    t.db.update(t.schema.settings).set({
      bhavcopyBackfillAck: "2026-09-06T04:00:00.000Z",
      bhavcopyBackfillProgress: '{"v":1,"status":"done","applied":252}',
      lastLiveMarkDate: "2026-09-06",
    }).run();

    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    // Redacted on dump: a shared file must not carry someone's consent, their
    // download history, or a stamp that suppresses the reader's own live mark.
    expect(dumped.bhavcopyBackfillAck).toBeNull();
    expect(dumped.bhavcopyBackfillProgress).toBeNull();
    expect(dumped.lastLiveMarkDate).toBeNull();

    // Now forge an envelope that claims all three.
    dumped.bhavcopyBackfillAck = "2020-01-01T00:00:00.000Z";
    dumped.bhavcopyBackfillProgress = '{"v":1,"status":"idle"}';
    dumped.lastLiveMarkDate = "2020-01-01";

    expect(backup.restoreDatabase(dump).ok).toBe(true);
    const after = t.db.select().from(t.schema.settings).all()[0];
    expect(after.bhavcopyBackfillAck).toBe("2026-09-06T04:00:00.000Z");
    expect(after.bhavcopyBackfillProgress).toBe('{"v":1,"status":"done","applied":252}');
    expect(after.lastLiveMarkDate).toBe("2026-09-06");
  });
});

describe("the option strategy shelf (v4.3, migration 0071) is a PREFERENCE and TRAVELS", () => {
  it("survives a dump and comes back on restore — it is not blanked as machine state", () => {
    // The opposite call to live_feed_ack_json (0069) and to the backfill pair
    // above, and the difference is the whole point: a consent is a statement a
    // PERSON made on a MACHINE, while a shelf is a CHOICE about the workspace,
    // like theme or density. Backing up on one machine and restoring on
    // another must hand back the shelf the user built — so this column is
    // deliberately absent from SETTINGS_MACHINE_COLUMNS, and if somebody adds
    // it there this test goes red instead of the loss being noticed months
    // later by a user whose shelf silently reset to the default eight.
    const mine = '{"v":1,"selected":["iron-condor","long-put"]}';
    t.db.update(t.schema.settings).set({ strategyShelfJson: mine }).run();

    const dump = backup.dumpDatabase(false);
    const dumped = (dump.tables.settings as Record<string, unknown>[])[0];
    expect(dumped.strategyShelfJson, "the shelf did not travel in the dump").toBe(mine);

    // Lose it the way a fresh install would have it: null.
    t.db.update(t.schema.settings).set({ strategyShelfJson: null }).run();

    expect(backup.restoreDatabase(dump).ok).toBe(true);
    const after = t.db.select().from(t.schema.settings).all()[0];
    expect(after.strategyShelfJson, "the shelf did not come back from the backup").toBe(mine);

    // Leave the row as the rest of the file found it.
    t.db.update(t.schema.settings).set({ strategyShelfJson: null }).run();
  });
});

/**
 * v4.4.0 (migration 0073) — what a backup carries for D1 and D5, and what a
 * file written BEFORE 0073 restores to.
 *
 * D5: the risk-free pair is a user CHOICE (BASELINE_SETTINGS_FIELDS, not
 * SETTINGS_MACHINE_COLUMNS), so it travels; a pre-0073 file never stated it,
 * so the restored row reads the column default — 7%, no date, "Vyuha default".
 * D1: `trades.risk_source` and `risk_config.cap_scheme` travel with their rows;
 * a pre-0073 file carries neither, so its caps keep the LEGACY reading (the
 * seed literal inherits) and `risk-source-v1` — re-run after every restore —
 * classifies its rows and re-prices the 'cap' ones against the restored caps.
 */
describe("migration 0073's columns in a backup", () => {
  const pair = () => t.sqlite.prepare("SELECT risk_free_rate_ppm AS ppm, risk_free_as_of AS asOf FROM settings").get();

  it("the risk-free pair round-trips", () => {
    t.db.update(t.schema.settings).set({ riskFreeRatePpm: 65000, riskFreeAsOf: "2026-09-01" }).run();
    const dump = backup.dumpDatabase(false);
    expect((dump.tables.settings as Record<string, unknown>[])[0]).toMatchObject({ riskFreeRatePpm: 65000, riskFreeAsOf: "2026-09-01" });
    t.db.update(t.schema.settings).set({ riskFreeRatePpm: 70000, riskFreeAsOf: null }).run();
    expect(backup.restoreDatabase(dump).ok).toBe(true);
    expect(pair()).toEqual({ ppm: 65000, asOf: "2026-09-01" });
  });

  it("a pre-0073 file restores the pair to the default: 7%, no date", () => {
    t.db.update(t.schema.settings).set({ riskFreeRatePpm: 65000, riskFreeAsOf: "2026-09-01" }).run();
    const dump = backup.dumpDatabase(false);
    for (const s of dump.tables.settings as Record<string, unknown>[]) {
      delete s.riskFreeRatePpm;
      delete s.riskFreeAsOf;
    }
    expect(backup.restoreDatabase(dump).ok).toBe(true);
    expect(pair()).toEqual({ ppm: 70000, asOf: null });
  });

  it("a pre-0073 file: the caps keep the legacy reading, and its rows are classified and re-priced against them", () => {
    clearTrades();
    t.sqlite.prepare("UPDATE risk_config SET per_trade_max_loss = 9500, cap_scheme = 1 WHERE scope <> 'global'").run();
    t.sqlite.prepare("UPDATE risk_config SET per_trade_max_loss = 6000, cap_scheme = 1 WHERE scope = 'global'").run();
    t.db.insert(t.schema.trades).values([
      tradeRow({ symbol: "CAPROW", segment: "index_option", bucket: "active", netPnl: -3000, riskAmount: 9500, rMultiple: -0.32, riskSource: "cap" }),
      tradeRow({ symbol: "TYPED", netPnl: -600, riskAmount: 1200, rMultiple: -0.5, riskSource: "set" }),
    ]).run();
    const dump = backup.dumpDatabase(false);
    // The v4.3 envelope: no riskSource on a trade, no capScheme on a rate row.
    for (const r of dump.tables.trades as Record<string, unknown>[]) delete r.riskSource;
    for (const r of dump.tables.risk_config as Record<string, unknown>[]) delete r.capScheme;

    expect(backup.restoreDatabase(dump).ok).toBe(true);
    const caps = t.db.select().from(t.schema.riskConfig).all();
    expect(caps.find((r) => r.key === "index_option")?.capScheme, "a pre-0073 row keeps the legacy reading").toBeNull();
    const rows = t.db.select().from(t.schema.trades).all();
    const cap = rows.find((r) => r.symbol === "CAPROW")!;
    const typed = rows.find((r) => r.symbol === "TYPED")!;
    // The seed literal on index_option inherits the global 6,000 — and the row is re-priced into it.
    expect([cap.riskSource, cap.riskAmount, cap.rMultiple]).toEqual(["cap", 6000, -0.5]);
    expect([typed.riskSource, typed.riskAmount, typed.rMultiple]).toEqual(["set", 1200, -0.5]);
    clearTrades();
    t.sqlite.prepare("UPDATE risk_config SET per_trade_max_loss = 9500, cap_scheme = 1 WHERE scope = 'global'").run();
  });
});

describe("FE-14 snapshot restore op: dumpFrom (v4.9.0 W3 B-SNAP)", () => {
  it("dumpDatabase still redacts broker secrets; dumpFrom(redactSecrets:false) keeps them and round-trips the row", () => {
    clearTrades();
    t.db.delete(t.schema.brokerConnections).run();
    t.db.insert(t.schema.brokerConnections).values({ accountId: 1, broker: "zerodha", apiKey: "k-rt", accessToken: "tok-rt" }).run();
    t.db.insert(t.schema.trades).values(tradeRow({ symbol: "RTSNAP", tradingsymbol: "RTSNAP", netPnl: 123.45 })).run();

    const exported = backup.dumpDatabase(false).tables.broker_connections as { apiKey: string }[];
    expect(exported.map((r) => r.apiKey)).toEqual([""]);

    const local = backup.dumpFrom(t.sqlite, { redactSecrets: false });
    expect(local.attachments).toEqual([]);
    const settings = (local.tables.settings as Record<string, unknown>[])[0];
    const machine = (backup.dumpDatabase(false).tables.settings as Record<string, unknown>[])[0];
    expect(settings).toEqual({ ...machine }); // machine columns blanked exactly as an export blanks them

    t.db.delete(t.schema.brokerConnections).run();
    clearTrades();
    const r = backup.restoreDatabase(local);
    expect(r.ok).toBe(true);
    expect(t.db.select().from(t.schema.brokerConnections).all().map((x) => x.apiKey)).toEqual(["k-rt"]);
    const back = t.db.select().from(t.schema.trades).all();
    expect(back.map((x) => [x.symbol, x.netPnl])).toEqual([["RTSNAP", 123.45]]);
    t.db.delete(t.schema.brokerConnections).run();
    clearTrades();
  });
});

describe("v4.9.0 W2.0 tables (migrations 0084-0088) in a backup", () => {
  it("trade_tickets, ca_packets and the three NSE F&O tables round-trip; risk_amount stays rupees (inv 1)", () => {
    for (const tbl of [t.schema.tradeTickets, t.schema.caPackets, t.schema.foContractMarks, t.schema.foBanHistory, t.schema.foBanDays]) t.db.delete(tbl).run();
    t.db.insert(t.schema.tradeTickets).values({ accountId: 1, symbol: "INFY", segment: "eq_delivery", side: "long", validThrough: "2026-12-10", plannedEntry: 1501.35, riskAmount: 2500.55, matchedTradeId: 42, matchSource: "auto" }).run();
    t.db.insert(t.schema.caPackets).values({ personKey: "p:1", personLabel: "Primary", accountIdsJson: "[1]", fy: "2025-26", cellsSha256: "a".repeat(64), sheetHashesJson: "{}", rowHashesJson: "{}" }).run();
    t.db.insert(t.schema.foContractMarks).values({ tradDt: "2026-12-09", tckrSymb: "NIFTY", instr: "IDF", xpryDt: "2026-12-30", actlXpryDt: "2026-12-30", sttlmPric: 25930.51, sourceSha256: "h" }).run();
    t.db.insert(t.schema.foBanHistory).values({ tradeDate: "2026-12-10", symbol: "RBLBANK", sourceSha256: "h" }).run();
    t.db.insert(t.schema.foBanDays).values({ tradeDate: "2026-12-10", status: "listed", sourceSha256: "h" }).run();

    const dump = backup.dumpDatabase(false);
    for (const k of ["trade_tickets", "ca_packets", "fo_contract_marks", "fo_ban_history", "fo_ban_days"]) expect(dump.tables[k], k).toHaveLength(1);
    for (const tbl of [t.schema.tradeTickets, t.schema.caPackets, t.schema.foContractMarks, t.schema.foBanHistory, t.schema.foBanDays]) t.db.delete(tbl).run();

    expect(backup.restoreDatabase(dump).ok).toBe(true);
    const tk = t.db.select().from(t.schema.tradeTickets).all();
    expect(tk.map((r) => [r.symbol, r.riskAmount, r.plannedEntry, r.matchedTradeId])).toEqual([["INFY", 2500.55, 1501.35, 42]]);
    expect(t.db.select().from(t.schema.caPackets).all().map((r) => r.personKey)).toEqual(["p:1"]);
    expect(t.db.select().from(t.schema.foContractMarks).all().map((r) => [r.tckrSymb, r.sttlmPric, r.strikePaise])).toEqual([["NIFTY", 25930.51, null]]);
    expect(t.db.select().from(t.schema.foBanHistory).all().map((r) => r.symbol)).toEqual(["RBLBANK"]);
    expect(t.db.select().from(t.schema.foBanDays).all().map((r) => r.status)).toEqual(["listed"]);
    for (const tbl of [t.schema.tradeTickets, t.schema.caPackets, t.schema.foContractMarks, t.schema.foBanHistory, t.schema.foBanDays]) t.db.delete(tbl).run();
  });

  it("atlas_breadth_history is a derived cache: never in the dump, dropped by a restore", () => {
    t.sqlite.prepare("INSERT INTO atlas_breadth_history (as_of, above_sma50_ppm, net_high_low, coverage_ppm, spec_version, input_checksum) VALUES (?,?,?,?,?,?)")
      .run("2099-01-01", 550_000, 12, 990_000, "1.0.0", "deadbeef");
    const dump = backup.dumpDatabase(false);
    expect(dump.tables.atlas_breadth_history).toBeUndefined();
    expect(backup.restoreDatabase(dump).ok).toBe(true);
    const n = (t.sqlite.prepare("SELECT COUNT(*) AS n FROM atlas_breadth_history").get() as { n: number }).n;
    expect(n, "atlas_breadth_history still holds breadth for bars this database no longer has").toBe(0);
  });

  it("the NSE F&O consent / stamps neither travel in a dump nor restore from a forged envelope", () => {
    t.db.update(t.schema.settings).set({ foMarksEnabled: false, foBanEnabled: false, nseDataAckVersion: null, lastFoMarksDate: null, lastFoBanDate: null }).run();
    const dump = backup.dumpDatabase(false);
    const s0 = (dump.tables.settings as Record<string, unknown>[])[0];
    s0.foMarksEnabled = true;
    s0.foBanEnabled = true;
    s0.nseDataAckVersion = 1;
    s0.lastFoMarksDate = "2099-01-01";
    s0.lastFoBanDate = "2099-01-01";
    expect(backup.restoreDatabase(dump).ok).toBe(true);
    const s = t.db.select().from(t.schema.settings).all()[0];
    expect([s.foMarksEnabled, s.foBanEnabled, s.nseDataAckVersion, s.lastFoMarksDate, s.lastFoBanDate]).toEqual([false, false, null, null, null]);
  });
});
