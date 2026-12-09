import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { openTempDb, type TempDb } from "./helpers/temp-db";
import { DEFAULT_SEND_TIME } from "@/lib/telegram/digest-gate";
import { SETTINGS_MACHINE_BLANKS } from "@/lib/backup-format";

/**
 * Migration 0082 (v4.9.0 W0 B-CAL) — the digest's stored send time moves past the
 * F&O close of SEBI's CAS review (F&O to 15:45 from 2026-12-07, mark 15:50), on
 * migration 0075's rule: only rows still at the old default move. ONE temp
 * database per file (lib/db caches its connection on globalThis).
 */

let t: TempDb;
const MIGRATION = path.join(process.cwd(), "drizzle", "0082_telegram-send-time-after-fo-close-2.sql");

beforeAll(async () => {
  t = await openTempDb("migration-0082", { seed: true });
});
afterAll(() => t?.cleanup());

const sendTime = () => (t.sqlite.prepare("SELECT telegram_send_time AS v FROM settings").get() as { v: string }).v;

describe("migration 0082 — telegram_send_time past the 7 Dec 2026 F&O close", () => {
  it("is registered in the journal with a matching .sql file", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    expect(journal.entries.find((e) => e.idx === 82)?.tag).toBe("0082_telegram-send-time-after-fo-close-2");
    expect(fs.existsSync(MIGRATION)).toBe(true);
  });

  it("a freshly seeded settings row gets 15:50 (the schema default drizzle writes)", () => {
    expect(sendTime()).toBe("15:50");
  });

  it("moves a row still at 0075's default, idempotently", () => {
    const sql = fs.readFileSync(MIGRATION, "utf8");
    t.sqlite.prepare("UPDATE settings SET telegram_send_time = '15:45'").run();
    t.sqlite.exec(sql);
    expect(sendTime()).toBe("15:50");
    t.sqlite.exec(sql);
    expect(sendTime()).toBe("15:50");
  });

  it("never touches a time the user typed", () => {
    const sql = fs.readFileSync(MIGRATION, "utf8");
    for (const typed of ["16:10", "15:46", "15:35", "09:00"]) {
      t.sqlite.prepare("UPDATE settings SET telegram_send_time = ?").run(typed);
      t.sqlite.exec(sql);
      expect(sendTime()).toBe(typed);
    }
  });

  it("the schema default, the backup machine-blank and the calendar-derived fallback are one value", () => {
    expect(DEFAULT_SEND_TIME).toBe("15:50");
    expect(SETTINGS_MACHINE_BLANKS.telegramSendTime).toBe(DEFAULT_SEND_TIME);
  });
});
