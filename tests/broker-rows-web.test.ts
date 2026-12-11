import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate as drizzleMigrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * v5.0 F4 — design B′ (LIVE-DESK-RESEARCH/29-V500-BUILD/F4-REVIEW.md, cases a–f). PLATFORM D48: "Not re-asked: the
 * web tier never holds broker credentials; broker pulls and live feeds are desktop-only; web = file import + read +
 * analytics." Enforced at the SOURCE (lib/platform/storage/broker-purge.ts): every broker_connections row is deleted
 * from a web book before anything reads or copies the file, and the deleted bytes are rewritten away (VACUUM + a
 * truncated WAL). The proof is byte-level: a marker planted in api_key / access_token / auth_json must be absent from
 * EVERY file in the tenant directory (the book, its -wal, backups/pre-migrate-*).
 *
 * No `@/lib/db` import anywhere in this file: the port is constructed directly with its own root, so no temp-db
 * helper and no edition flip are needed. Every env var touched is restored in afterAll.
 */

const ENV_KEYS = ["VYUHA_SEED_TEMPLATE", "VYUHA_MIGRATIONS_DIR"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vyuha-broker-rows-web-"));
const MIGRATIONS = "./drizzle";
const M = `F4MARK${Math.random().toString(36).slice(2, 10)}`;
const T1 = "f".repeat(26);
const T2 = "g".repeat(26);
const T3 = "h".repeat(26);

let template = "";
let behindTemplate = "";

function migratedFile(file: string, folder: string): string {
  const s = new Database(file);
  drizzleMigrate(drizzle(s), { migrationsFolder: folder });
  s.close();
  return file;
}

function behindFolder(): string {
  const dir = path.join(tmp, "drizzle-behind");
  fs.cpSync(MIGRATIONS, dir, { recursive: true });
  const j = JSON.parse(fs.readFileSync(path.join(dir, "meta", "_journal.json"), "utf8"));
  j.entries = j.entries.slice(0, -1);
  fs.writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(j));
  return dir;
}

type Row = { broker: string; apiKey: string; accessToken: string; authJson: string | null };
/** One credential in each secret column, plus the two shapes an api_key-keyed predicate misses. */
const MARKED: Row[] = [
  { broker: "zerodha", apiKey: `${M}-key`, accessToken: `${M}-tok`, authJson: `{"s":"${M}-auth"}` },
  { broker: "dhan", apiKey: "", accessToken: `${M}-dhan-token-only`, authJson: null },
  { broker: "angelone", apiKey: "", accessToken: "", authJson: null }, // a redacted row (every secret blanked)
];

/** A copy of `src` at `dest` carrying `rows` — closed, so the marker sits in the main file. */
function markedCopy(src: string, dest: string, rows: Row[] = MARKED): string {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  const s = new Database(dest);
  const ins = s.prepare("INSERT INTO broker_connections (account_id, broker, api_key, access_token, auth_json) VALUES (1, ?, ?, ?, ?)");
  for (const r of rows) ins.run(r.broker, r.apiKey, r.accessToken, r.authJson);
  s.close();
  expect(fs.readFileSync(dest).includes(Buffer.from(M)), "the planted marker must be in the file before the test acts").toBe(true);
  return dest;
}

const countRows = (s: Database.Database) => (s.prepare("SELECT count(*) AS n FROM broker_connections").get() as { n: number }).n;

/** Every file under `dir` whose bytes contain the marker (recursive). */
function filesWithMarker(dir: string): string[] {
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (fs.readFileSync(p).includes(Buffer.from(M))) hits.push(path.relative(dir, p));
    }
  };
  walk(dir);
  return hits;
}

beforeAll(async () => {
  template = migratedFile(path.join(tmp, "template.sqlite"), MIGRATIONS);
  behindTemplate = migratedFile(path.join(tmp, "template-behind.sqlite"), behindFolder());
  // Warm the module graph here (the hook budget), so no `it` pays the first transform.
  await import("@/lib/platform/storage/file-sqlite");
  await import("../scripts/web-migrate-all.mjs");
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("vyuha.desktop-server.library-only")];
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* a Windows handle still closing; the OS temp sweep gets it */
  }
});

describe("F4 B′ — the web edition holds no broker_connections row (PLATFORM D48)", () => {
  it("a: provision from a template carrying credentials (hooks: []) → 0 rows, the marker is absent from the tenant dir", async () => {
    const { FilePerTenantStorage } = await import("@/lib/platform/storage/file-sqlite");
    const marked = markedCopy(template, path.join(tmp, "a", "template-marked.sqlite"));
    const port = new FilePerTenantStorage({ root: path.join(tmp, "a", "root"), migrationsFolder: MIGRATIONS, hooks: [] });
    const h = port.provision(T1 as never, { template: marked });
    const dir = path.dirname(h.dbFile);
    try {
      expect(countRows(h.sqlite)).toBe(0);
      expect(filesWithMarker(dir)).toEqual([]);
    } finally {
      port.closeAll();
    }
    expect(filesWithMarker(dir)).toEqual([]);
    expect(fs.existsSync(`${h.dbFile}.provisioning`)).toBe(false);
  });

  it("b: a behind-on-migrations book, DEFAULT hooks → 0 rows; no marker in the book, its -wal or backups/pre-migrate-*", async () => {
    const { FilePerTenantStorage } = await import("@/lib/platform/storage/file-sqlite");
    process.env.VYUHA_SEED_TEMPLATE = template; // the rate-card hook's source (it throws without one)
    const port = new FilePerTenantStorage({ root: path.join(tmp, "b", "root"), migrationsFolder: MIGRATIONS });
    const file = port.fileOf(T2 as never);
    markedCopy(behindTemplate, file);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const dir = path.dirname(file);
    try {
      const h = port.resolve(T2 as never);
      expect(countRows(h.sqlite)).toBe(0);
      // the migrate hook DID copy the book (so the copy is in scope of the scan), and the purge said so
      expect(fs.readdirSync(h.dirs.backups).filter((f) => f.startsWith("pre-migrate-"))).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("3 broker connection row(s) removed"));
      // while OPEN: the -wal sidecar exists only now
      expect(filesWithMarker(dir)).toEqual([]);
    } finally {
      warn.mockRestore();
      port.closeAll();
    }
    expect(filesWithMarker(dir)).toEqual([]);
  });

  it("c: scripts/web-migrate-all.mjs purges BEFORE its backup copy — no marker in the book or backups/", async () => {
    const root = path.join(tmp, "c", "root");
    const file = path.join(root, "t", T3.slice(0, 2), T3, "vyuha.sqlite");
    // api_key blank on every marked row: a copy narrowed to `api_key <> ''` leaves both credentials behind.
    markedCopy(behindTemplate, file, MARKED.slice(1).concat({ broker: "upstox", apiKey: "", accessToken: "", authJson: `{"s":"${M}-auth"}` }));
    const { migrateAllTenants } = await import("../scripts/web-migrate-all.mjs");
    const r = await migrateAllTenants({ root, migrationsDir: MIGRATIONS, log: () => {} });
    expect(r).toEqual({ migrated: 1, current: 0, failed: [] });
    const dir = path.dirname(file);
    expect(fs.readdirSync(path.join(dir, "backups")).filter((f) => f.startsWith("pre-migrate-"))).toHaveLength(1);
    expect(filesWithMarker(dir)).toEqual([]);
    const s = new Database(file, { readonly: true });
    try {
      expect(countRows(s)).toBe(0);
    } finally {
      s.close();
    }
  });

  it("d: EVERY row goes — a redacted row and an access_token-only row included (both purge copies); absent table = no-op", async () => {
    const { purgeBrokerConnections } = await import("@/lib/platform/storage/broker-purge");
    const script = await import("../scripts/web-migrate-all.mjs");
    const ts = new Database(markedCopy(template, path.join(tmp, "d", "ts.sqlite")));
    const mjs = new Database(markedCopy(template, path.join(tmp, "d", "mjs.sqlite")));
    try {
      expect(purgeBrokerConnections(ts)).toEqual({ deleted: 3, walTruncated: true });
      expect(script.purgeBrokerConnections(mjs)).toBe(3);
      expect([countRows(ts), countRows(mjs)]).toEqual([0, 0]);
    } finally {
      ts.close();
      mjs.close();
    }
    const bare = new Database(":memory:");
    try {
      expect(purgeBrokerConnections(bare)).toEqual({ deleted: 0, walTruncated: true });
      expect(script.purgeBrokerConnections(bare)).toBe(0);
    } finally {
      bare.close();
    }
  });

  it("e: the desktop keeps its rows (SingleFileStorage hooks stay [dataFixes])", async () => {
    const { SingleFileStorage } = await import("@/lib/platform/storage/file-sqlite");
    const file = markedCopy(template, path.join(tmp, "e", "vyuha.sqlite"));
    const port = new SingleFileStorage({ dbFile: file });
    try {
      const h = port.resolve("default" as never);
      expect(countRows(h.sqlite)).toBe(3);
    } finally {
      port.closeAll();
    }
  });
});

// -------------------------------------------------------------------------------------------------
// f: every writer of broker_connections in lib/ app/ components/ scripts/ is on an allowlist of GATED sites.
const WRITER_SHAPES: RegExp[] = [
  /\.insert\(\s*(?:schema\.)?brokerConnections\s*\)/g, // drizzle, named
  /\.insert\(\s*TABLE_MAP\[/g, // drizzle, the backup restore's generic table-map writer (it reaches broker_connections)
  /\b(?:INSERT|REPLACE)\s+(?:OR\s+\w+\s+)?INTO\s+["'`[]?broker_connections\b/gi, // raw SQL
];
const writersIn = (src: string) => WRITER_SHAPES.reduce((n, re) => n + (src.match(re)?.length ?? 0), 0);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.(?:ts|tsx|mjs|cjs|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("f: broker_connections writers are only the two gated sites", () => {
  it("the scanner sees each shape (fixture)", () => {
    expect(writersIn("db.insert(brokerConnections).values({})")).toBe(1);
    expect(writersIn("tx.insert( schema.brokerConnections ).values({})")).toBe(1);
    expect(writersIn("tx.insert(TABLE_MAP[name]).values(r)")).toBe(1);
    expect(writersIn('s.exec("INSERT OR REPLACE INTO broker_connections (broker) VALUES (1)")')).toBe(1);
    expect(writersIn("insert into \"broker_connections\" values (1)")).toBe(1);
    expect(writersIn("// caller PERSISTS it into broker_connections.access_token")).toBe(0);
  });

  it("allowlist by file and count; each site is gated before its insert", () => {
    const found: Record<string, number> = {};
    for (const root of ["lib", "app", "components", "scripts"]) {
      for (const f of sourceFiles(root)) {
        const n = writersIn(fs.readFileSync(f, "utf8"));
        if (n > 0) found[f.split(path.sep).join("/")] = n;
      }
    }
    expect(found).toEqual({ "app/api/import/broker/route.ts": 1, "lib/backup.ts": 1 });

    // route.ts: the POST handler refuses on web (webBrokerApiRefusal) before its upsert.
    const route = fs.readFileSync("app/api/import/broker/route.ts", "utf8");
    const post = route.indexOf("export const POST = tenantRoute(");
    const gate = post + route.slice(post).search(/const webOff = webBrokerApiRefusal\(\);\s*if \(webOff\) return /);
    expect(post).toBeGreaterThan(-1);
    expect(gate, "POST's own web refusal").toBeGreaterThan(post);
    expect(route.indexOf("db.insert(brokerConnections)")).toBeGreaterThan(gate);

    // backup.ts: the web drop (`continue`) precedes the generic insert in the restore loop.
    const backup = fs.readFileSync("lib/backup.ts", "utf8");
    const drop = backup.search(/if \(name === "broker_connections" && webBrokerOff\) \{[^}]*continue;\s*\}/);
    expect(drop, "the web drop of broker_connections in restoreDatabase").toBeGreaterThan(-1);
    expect(backup.indexOf("tx.insert(TABLE_MAP[name])")).toBeGreaterThan(drop);
  });
});
