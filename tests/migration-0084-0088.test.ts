import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { getTableConfig, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";
import { BACKUP_TABLES, SETTINGS_MACHINE_COLUMNS, settingsMachineBlank } from "@/lib/backup-format";
import { BASELINE_SETTINGS_FIELDS } from "@/lib/domain/settings-baseline";

/**
 * Migrations 0084–0088 — the v4.9.0 W2 schema lane, landed together (review
 * W2-A "SESSION NUMBERING" + addendum option (a)):
 *   0084 trade_tickets · 0085 fo_contract_marks (+ fo_marks_enabled,
 *   nse_data_ack_version, last_fo_marks_date) · 0086 fo_ban_history + fo_ban_days
 *   (+ fo_ban_enabled, last_fo_ban_date) · 0087 ca_packets · 0088 atlas_breadth_history.
 *
 * Two databases, NO lib/db (the migration-0073 pattern, so two in one file are
 * legal): `fresh` migrated from nothing, `up` migrated to 0083 from a copy of
 * ./drizzle whose journal stops there, given a settings row, then migrated up
 * with the real folder. Then every new table is compared COLUMN BY COLUMN and
 * INDEX BY INDEX against lib/db/schema.ts — hand-written DDL drifting from the
 * drizzle declaration is the likeliest defect of a hand-written migration.
 */

const REPO_DRIZZLE = path.join(process.cwd(), "drizzle");
const NEW_TABLES = ["trade_tickets", "fo_contract_marks", "fo_ban_history", "fo_ban_days", "ca_packets", "atlas_breadth_history"] as const;
const NEW_SETTINGS = ["fo_marks_enabled", "nse_data_ack_version", "last_fo_marks_date", "fo_ban_enabled", "last_fo_ban_date"] as const;
const TAGS = ["0084_trade-tickets", "0085_fo-contract-marks", "0086_fo-ban-history", "0087_ca-packets", "0088_atlas-breadth-history"];

let dir: string;
let fresh: Database.Database;
let up: Database.Database;

interface Journal { entries: { idx: number; tag: string; version: string; when: number; breakpoints: boolean }[] }
const journal = (): Journal => JSON.parse(fs.readFileSync(path.join(REPO_DRIZZLE, "meta", "_journal.json"), "utf8"));
type Col = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number };
const cols = (db: Database.Database, table: string) => db.prepare(`PRAGMA table_info(${table})`).all() as Col[];

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-m0084-"));

  fresh = new Database(":memory:");
  migrate(drizzle(fresh), { migrationsFolder: REPO_DRIZZLE });

  // An install at 0083 — the tree before this lane.
  const pre = path.join(dir, "drizzle-0083");
  fs.mkdirSync(path.join(pre, "meta"), { recursive: true });
  const j = journal();
  const kept = j.entries.filter((e) => e.idx <= 83);
  for (const e of kept) fs.copyFileSync(path.join(REPO_DRIZZLE, `${e.tag}.sql`), path.join(pre, `${e.tag}.sql`));
  fs.writeFileSync(path.join(pre, "meta", "_journal.json"), JSON.stringify({ ...j, entries: kept }));

  up = new Database(":memory:");
  const db = drizzle(up);
  migrate(db, { migrationsFolder: pre });
  const required = cols(up, "settings").filter((c) => c.notnull && c.dflt_value == null && !c.pk);
  up.prepare(`INSERT INTO settings (${required.map((c) => `"${c.name}"`).join(", ")}) VALUES (${required.map(() => "?").join(", ")})`)
    .run(...required.map((c) => (/INT|REAL|NUM/i.test(c.type) ? 0 : "2026-01-01")));
  for (const t of NEW_TABLES) {
    const n = (up.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name=?").get(t) as { n: number }).n;
    expect(n, `${t} already exists at 0083`).toBe(0);
  }
  migrate(db, { migrationsFolder: REPO_DRIZZLE });
  // 60 s, not vitest's 5 s: three full migrate passes over 89 migrations. Measured locally 2026-12-10:
  // the whole file's tests+hooks 422 ms; the Windows CI runner is > 15x slower on SQLite work (AGENTS).
}, 60_000);

afterAll(() => {
  fresh?.close();
  up?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("journal", () => {
  it("registers 0084..0088 in order, once each, after 0083, each with its .sql file", () => {
    const j = journal();
    expect(j.entries.map((e) => e.idx)).toEqual(j.entries.map((_, i) => i));
    const tail = j.entries.filter((e) => e.idx >= 83);
    expect(tail.map((e) => e.tag)).toEqual(["0083_first-read-seen", ...TAGS]);
    for (let i = 1; i < tail.length; i++) expect(tail[i].when).toBeGreaterThan(tail[i - 1].when);
    for (const tag of TAGS) expect(fs.existsSync(path.join(REPO_DRIZZLE, `${tag}.sql`)), tag).toBe(true);
  });
});

describe.each([
  ["fresh", () => fresh],
  ["0083 -> up", () => up],
] as const)("%s database", (_label, get) => {
  it("has every new table, and every column and index schema.ts declares for it", () => {
    const db = get();
    const byName = new Map<string, SQLiteTable>();
    for (const v of Object.values(schema)) {
      if (v && typeof v === "object" && Symbol.for("drizzle:IsDrizzleTable") in (v as object)) {
        const cfg = getTableConfig(v as SQLiteTable);
        byName.set(cfg.name, v as SQLiteTable);
      }
    }
    for (const t of NEW_TABLES) {
      const tbl = byName.get(t);
      expect(tbl, `${t} is not declared in lib/db/schema.ts`).toBeDefined();
      const cfg = getTableConfig(tbl!);
      const live = cols(db, t);
      expect(live.map((c) => c.name).sort(), `${t} columns`).toEqual(cfg.columns.map((c) => c.name).sort());
      for (const c of cfg.columns) {
        const l = live.find((x) => x.name === c.name)!;
        // A PRIMARY KEY is NOT NULL in drizzle's eyes; SQLite reports notnull=0 for an INTEGER PK alias.
        if (!c.primary) expect(l.notnull === 1, `${t}.${c.name} NOT NULL`).toBe(c.notNull);
        expect(l.type.toLowerCase(), `${t}.${c.name} type`).toBe(c.getSQLType().toLowerCase());
      }
      const liveIdx = (db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=? AND name NOT LIKE 'sqlite_%'").all(t) as { name: string }[])
        .map((r) => r.name)
        .sort();
      expect(liveIdx, `${t} indexes`).toEqual(cfg.indexes.map((i) => i.config.name).sort());
    }
  });

  it("adds the five settings columns: switches NOT NULL DEFAULT 0, the rest nullable with no default", () => {
    const db = get();
    const s = cols(db, "settings");
    const by = (n: string) => s.find((c) => c.name === n);
    expect(by("fo_marks_enabled")).toMatchObject({ notnull: 1, dflt_value: "0" });
    expect(by("fo_ban_enabled")).toMatchObject({ notnull: 1, dflt_value: "0" });
    for (const n of ["nse_data_ack_version", "last_fo_marks_date", "last_fo_ban_date"]) expect(by(n), n).toMatchObject({ notnull: 0, dflt_value: null });
    expect(by("nse_data_ack_version")!.type.toLowerCase()).toBe("integer");
  });

  it("no new table carries account_id except trade_tickets (inv 8); no money column on ca_packets", () => {
    const db = get();
    for (const t of NEW_TABLES) {
      const has = cols(db, t).some((c) => c.name === "account_id");
      expect(has, t).toBe(t === "trade_tickets");
    }
    expect(cols(db, "ca_packets").some((c) => /paise|amount/.test(c.name))).toBe(false);
    const acct = cols(db, "trade_tickets").find((c) => c.name === "account_id")!;
    expect(acct).toMatchObject({ notnull: 1, dflt_value: null }); // no default: a write resolves a real account (inv 9)
  });
});

describe("0083 -> up keeps the existing settings row and lands the defaults on it", () => {
  it("switches off, ack / stamps NULL", () => {
    const r = up.prepare("SELECT " + NEW_SETTINGS.join(", ") + " FROM settings").all() as Record<string, unknown>[];
    expect(r).toEqual([{ fo_marks_enabled: 0, nse_data_ack_version: null, last_fo_marks_date: null, fo_ban_enabled: 0, last_fo_ban_date: null }]);
  });
});

describe("keys behave (fresh database)", () => {
  it("trade_tickets: partial UNIQUE(matched_trade_id) — one ticket per trade, many unlinked", () => {
    const ins = fresh.prepare(
      "INSERT INTO trade_tickets (account_id, symbol, segment, side, valid_through, matched_trade_id) VALUES (1, 'INFY', 'eq_delivery', 'long', '2026-12-10', ?)",
    );
    expect(ins.run(null).changes).toBe(1);
    expect(ins.run(null).changes).toBe(1); // unlinked tickets never collide
    expect(ins.run(7).changes).toBe(1);
    expect(() => ins.run(7)).toThrow(/UNIQUE/);
    expect(ins.run(8).changes).toBe(1);
    expect(() => fresh.prepare("INSERT INTO trade_tickets (account_id, symbol, segment, side, valid_through) VALUES (1, 'X', 'eq', 'flat', '2026-12-10')").run()).toThrow(/CHECK/);
    const row = fresh.prepare("SELECT auto_match_off, risk_amount_paise, created_at FROM trade_tickets LIMIT 1").get() as Record<string, unknown>;
    expect(row.auto_match_off).toBe(0);
    expect(row.risk_amount_paise).toBeNull(); // null != 0
    expect(typeof row.created_at).toBe("string");
  });

  it("trade_tickets.risk_amount is paise at rest, rupees at runtime (inv 1)", () => {
    const d = drizzle(fresh);
    d.insert(schema.tradeTickets).values({ accountId: 2, symbol: "TCS", segment: "eq_delivery", side: "short", validThrough: "2026-12-10", riskAmount: 1234.56 }).run();
    const raw = fresh.prepare("SELECT risk_amount_paise AS p FROM trade_tickets WHERE symbol='TCS'").get() as { p: number };
    expect(raw.p).toBe(123456);
    const back = d.select().from(schema.tradeTickets).all().find((r) => r.symbol === "TCS")!;
    expect(back.riskAmount).toBe(1234.56);
  });

  it("fo_contract_marks: one row per contract-day — a FUTURE (NULL strike/type) cannot insert twice", () => {
    const ins = fresh.prepare(
      "INSERT INTO fo_contract_marks (trad_dt, tckr_symb, instr, xpry_dt, actl_xpry_dt, strike_paise, optn_tp, cls_pric, source_sha256) VALUES (?, 'NIFTY', ?, '2026-12-30', '2026-12-30', ?, ?, 1.0, 'h') ON CONFLICT DO NOTHING",
    );
    expect(ins.run("2026-12-09", "IDF", null, null).changes).toBe(1);
    expect(ins.run("2026-12-09", "IDF", null, null).changes, "the same future inserted twice").toBe(0);
    expect(ins.run("2026-12-09", "IDO", 2_400_000, "CE").changes).toBe(1);
    expect(ins.run("2026-12-09", "IDO", 2_400_000, "CE").changes).toBe(0);
    expect(ins.run("2026-12-09", "IDO", 2_400_000, "PE").changes).toBe(1);
    expect(ins.run("2026-12-09", "IDO", 2_405_000, "CE").changes).toBe(1);
    expect(ins.run("2026-12-10", "IDF", null, null).changes).toBe(1);
    const n = (fresh.prepare("SELECT count(*) AS n FROM fo_contract_marks").get() as { n: number }).n;
    expect(n).toBe(5);
    const fut = fresh.prepare("SELECT strike_paise, optn_tp FROM fo_contract_marks WHERE instr='IDF' LIMIT 1").get();
    expect(fut).toEqual({ strike_paise: null, optn_tp: null }); // the row keeps its NULLs; only the index folds them
  });

  it("fo_contract_marks: a re-fetch UPSERT targets the expression key — raw SQL and drizzle onConflictDoUpdate", () => {
    // THE CONTRACT for B-MKT's writer: the conflict target must name the SAME expressions as the index.
    const raw = fresh.prepare(
      "INSERT INTO fo_contract_marks (trad_dt, tckr_symb, instr, xpry_dt, actl_xpry_dt, strike_paise, optn_tp, cls_pric, source_sha256) VALUES ('2026-12-01', 'BANKNIFTY', ?, '2026-12-30', '2026-12-30', ?, ?, ?, 'h') " +
        "ON CONFLICT(trad_dt, tckr_symb, instr, actl_xpry_dt, coalesce(strike_paise, -1), coalesce(optn_tp, '')) DO UPDATE SET cls_pric = excluded.cls_pric",
    );
    raw.run("IDF", null, null, 1);
    raw.run("IDF", null, null, 2);
    raw.run("IDO", 5_000_000, "CE", 3);
    raw.run("IDO", 5_000_000, "CE", 4);
    const d = drizzle(fresh);
    const t = schema.foContractMarks;
    const up = (instr: "IDF" | "IDO", strikePaise: number | null, optnTp: "CE" | null, clsPric: number) =>
      d.insert(t).values({ tradDt: "2026-12-01", tckrSymb: "BANKNIFTY", instr, xpryDt: "2026-12-30", actlXpryDt: "2026-12-30", strikePaise, optnTp, clsPric, sourceSha256: "h" })
        .onConflictDoUpdate({
          target: [t.tradDt, t.tckrSymb, t.instr, t.actlXpryDt, sql`coalesce(${t.strikePaise}, -1)`, sql`coalesce(${t.optnTp}, '')`] as never,
          set: { clsPric: sql`excluded.cls_pric` },
        }).run();
    up("IDF", null, null, 5);
    up("IDO", 5_000_000, "CE", 6);
    const rows = fresh.prepare("SELECT instr, cls_pric FROM fo_contract_marks WHERE tckr_symb='BANKNIFTY' ORDER BY instr").all();
    expect(rows).toEqual([{ instr: "IDF", cls_pric: 5 }, { instr: "IDO", cls_pric: 6 }]);
  });

  it("fo_ban_history UNIQUE(trade_date, symbol); fo_ban_days one row per day, status listed|nil", () => {
    const h = fresh.prepare("INSERT INTO fo_ban_history (trade_date, symbol, source_sha256) VALUES (?, ?, 'h') ON CONFLICT DO NOTHING");
    expect(h.run("2026-12-10", "RBLBANK").changes).toBe(1);
    expect(h.run("2026-12-10", "RBLBANK").changes).toBe(0);
    expect(h.run("2026-12-11", "RBLBANK").changes).toBe(1);
    const d = fresh.prepare("INSERT INTO fo_ban_days (trade_date, status, source_sha256) VALUES (?, ?, 'h')");
    expect(d.run("2026-12-10", "listed").changes).toBe(1);
    expect(() => d.run("2026-12-10", "nil")).toThrow(/UNIQUE|PRIMARY/);
    expect(d.run("2026-12-12", "nil").changes).toBe(1);
    expect(() => d.run("2026-12-13", "unknown")).toThrow(/CHECK/); // unknown = NO row, never a stored state
  });
});

describe("registrations", () => {
  it("backed-up tables and the excluded cache", () => {
    for (const t of ["trade_tickets", "fo_contract_marks", "fo_ban_history", "fo_ban_days", "ca_packets"]) expect(BACKUP_TABLES as readonly string[], t).toContain(t);
    expect(BACKUP_TABLES as readonly string[]).not.toContain("atlas_breadth_history");
  });

  it("every new settings column is machine state: redacted, switches blank to off, none a baseline choice", () => {
    for (const c of ["foMarksEnabled", "nseDataAckVersion", "lastFoMarksDate", "foBanEnabled", "lastFoBanDate"]) {
      expect(SETTINGS_MACHINE_COLUMNS as readonly string[], c).toContain(c);
      expect(BASELINE_SETTINGS_FIELDS as readonly string[], c).not.toContain(c);
    }
    expect(settingsMachineBlank("foMarksEnabled")).toBe(false);
    expect(settingsMachineBlank("foBanEnabled")).toBe(false);
    expect(settingsMachineBlank("nseDataAckVersion")).toBeNull();
  });
});
