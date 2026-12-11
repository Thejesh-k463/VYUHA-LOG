import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TENANT_STATE_REGISTRY } from "./helpers/tenant-state-registry";
import { BOOK, openTwoTenants, seedDistinctBooks, type SeededIds, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W2 — C-SEAM: the values handed BETWEEN the three W2 lanes, both real halves run together.
 *
 * Lanes (00-WAVE-PLAN W2): C-DATA (trash / backup / revocation / snapshots / wallpaper / data-quality /
 * attachments route → `tenantDirs()` at call time, snapshots leased per tenant), C-STATE (tenant-memo:
 * search statements per connection, quotes registry per tenant, telegram / fo-ban / bhavcopy keyed by
 * tenant, provider timers bound with `tenantBinder`), C-SECRETS (vault.ts + lib/platform/kek: one DEK per
 * tenant at `dirs(t).vaultKey`, wrapped by the env server KEK, refused unless VYUHA_KEK_SOURCE=env-dev-standin).
 *
 * SEAM TABLE (crossing value | producer | consumer | unit | case)
 * | tenant dirs (BlobDirs)         | storage port dirs(t) (W1)         | trash.ts / backup.ts / snapshots.ts (C-DATA) | abs path per tenant | flow 2a, desktop control |
 * | vault ciphertext `venc:1:`     | vault.encryptSecret (C-SECRETS)   | snapshots dumpFrom(redact:false) → restoreDatabase (C-DATA) | string | flow 2b |
 * | tenant DEK file                | vault (C-SECRETS), dirs(t).vaultKey | restoreSnapshot (C-DATA) must not touch it | file bytes | flow 2b |
 * | OpenAlgo apikey (decrypted)    | vault.readSecret (C-SECRETS) via readGateFromDb | openalgo.ts pump, bound by tenantBinder (C-STATE) | string on the wire | flow 2c |
 * | port lease (snapshot copy)     | snapshots.ts runSnapshotJob (C-DATA) | telegram-alerts tenantInflight (C-STATE) | — | flow 2d |
 * | real connection object         | port resolve / eviction (W1)       | search.ts perConnection statements (C-STATE), vault DEK cache (C-SECRETS) | WeakMap key | §5.2 eviction |
 * | request tenant                 | withRequestTenant (W1 B-ENTRY)     | app/trades/actions.ts → delete engine → trash (C-DATA) | TenantId | §5.2 server actions |
 * | machine id                     | lib/machine-id.server (desktop)   | vault / backup flow on web | — | §5.2 machine id (must be 0 calls) |
 * | the four lib/db path consts    | lib/db/index.ts (poisoned on web)  | any web-reachable importer | path | guard 1 |
 *
 * RED PROOF (brief: no product edits — point the observing book at the writing one instead): every
 * cross-tenant observation goes through `other(book, writer)`. `VYUHA_SEAM_REDPROOF=1` makes it return the
 * WRITER, i.e. B's scope pointed at A; every web case must then fail (the run is quoted in the C-SEAM report).
 * The static guards prove themselves with inline fixtures instead.
 */

const REDPROOF = process.env.VYUHA_SEAM_REDPROOF === "1";

// next/cache needs a Next request store; the server actions call revalidatePath after their write.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
// Row 14: the web edition must never read the machine id. Web call → counted and THROWN (fails closed,
// loud); the desktop control gets a fixed id so its real machine-wrapped vault works without PowerShell.
const machineId = vi.hoisted(() => ({ webCalls: 0 }));
vi.mock("@/lib/machine-id.server", () => ({
  getMachineId: () => {
    if (process.env.VYUHA_EDITION === "web") {
      machineId.webCalls++;
      throw new Error("getMachineId called on the web edition");
    }
    return "seam-desktop-machine-id";
  },
  resetMachineIdCache: () => {},
}));

const CWD = process.cwd();

// ───────────────────────── guard 1 — the four desktop-only path consts ─────────────────────────

const POISONED = new Set(["attachmentsDir", "trashDir", "vaultKeyFile", "revocationFile"]);
/** Desktop-only modules allowed to import a const, with the reason (none today; a stale entry fails). */
const CONST_ALLOW: Record<string, string> = {};

function isLibDb(spec: string, file: string): boolean {
  if (spec === "@/lib/db" || spec === "@/lib/db/index") return true;
  if (!spec.startsWith(".")) return false;
  const abs = path.resolve(CWD, path.dirname(file), spec).split(path.sep).join("/");
  const db = path.resolve(CWD, "lib/db").split(path.sep).join("/");
  return abs === db || abs === `${db}/index` || abs === `${db}/index.ts`;
}

/** Every use of a poisoned const reached through an import of lib/db: named, aliased, namespace, dynamic, re-export. */
export function constImporters(file: string, text: string): string[] {
  if (!/lib\/db|\.\/db|\.\.\/db|\.\/index/.test(text)) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const nsNames = new Set<string>();
  const hit = (name: string) => out.push(`${file} ${name}`);
  const isDbCall = (n: ts.Node): boolean =>
    ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && !!n.arguments[0] && ts.isStringLiteral(n.arguments[0]) && isLibDb(n.arguments[0].text, file);
  const strip = (n: ts.Node): ts.Node => {
    let c = n;
    while (ts.isAwaitExpression(c) || ts.isParenthesizedExpression(c) || ts.isAsExpression(c)) c = c.expression;
    return c;
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && isLibDb(n.moduleSpecifier.text, file)) {
      const b = n.importClause?.namedBindings;
      if (b && ts.isNamedImports(b)) for (const el of b.elements) if (POISONED.has((el.propertyName ?? el.name).text)) hit((el.propertyName ?? el.name).text);
      if (b && ts.isNamespaceImport(b)) nsNames.add(b.name.text);
    }
    if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && isLibDb(n.moduleSpecifier.text, file)) {
      if (!n.exportClause) hit("export *");
      else if (ts.isNamedExports(n.exportClause)) for (const el of n.exportClause.elements) if (POISONED.has((el.propertyName ?? el.name).text)) hit((el.propertyName ?? el.name).text);
    }
    // const { trashDir } = await import("@/lib/db")  /  const dbmod = await import("@/lib/db")
    if (ts.isVariableDeclaration(n) && n.initializer && isDbCall(strip(n.initializer))) {
      if (ts.isObjectBindingPattern(n.name)) {
        for (const el of n.name.elements) {
          const key = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : "";
          if (POISONED.has(key)) hit(key);
        }
      } else if (ts.isIdentifier(n.name)) nsNames.add(n.name.text);
    }
    // (await import("@/lib/db")).trashDir
    if (ts.isPropertyAccessExpression(n) && POISONED.has(n.name.text) && isDbCall(strip(n.expression))) hit(n.name.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  // ns.trashDir for every namespace / module-object alias of lib/db
  const visitNs = (n: ts.Node): void => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && nsNames.has(n.expression.text) && POISONED.has(n.name.text)) hit(n.name.text);
    ts.forEachChild(n, visitNs);
  };
  if (nsNames.size) visitNs(sf);
  return out;
}

function listWebReachable(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && e.name !== "tests" && e.name !== ".next") walk(p);
      } else if (/\.(tsx?|mjs|js)$/.test(e.name) && !/\.d\.ts$/.test(e.name) && !/\.test\./.test(e.name)) out.push(path.relative(CWD, p).split(path.sep).join("/"));
    }
  };
  for (const d of ["lib", "app", "components"]) walk(path.join(CWD, d));
  if (fs.existsSync(path.join(CWD, "proxy.ts"))) out.push("proxy.ts");
  return out.filter((f) => f !== "lib/db/index.ts").sort();
}

describe("guard 1 (R1-REVIEW revision 2) — no web-reachable importer of the four desktop-only lib/db path consts", () => {
  it("the scanner sees every import shape (inline fixtures)", () => {
    const shapes: [string, string][] = [
      ["lib/x.ts", `import { attachmentsDir } from "@/lib/db";`],
      ["lib/x.ts", `import { db, trashDir as t } from "@/lib/db";`],
      ["lib/x.ts", `import * as D from "@/lib/db"; D.vaultKeyFile;`],
      ["lib/x.ts", `export async function f() { const { revocationFile } = await import("@/lib/db"); }`],
      ["lib/x.ts", `export async function f() { const m = await import("@/lib/db"); return m.trashDir; }`],
      ["lib/x.ts", `export async function f() { return (await import("@/lib/db")).attachmentsDir; }`],
      ["lib/x.ts", `export { vaultKeyFile } from "@/lib/db";`],
      ["lib/queries/x.ts", `import { trashDir } from "../db";`],
      ["app/api/x/route.ts", `import { trashDir } from "@/lib/db/index";`],
    ];
    expect(shapes.map(([f, s]) => constImporters(f, s).length)).toEqual(shapes.map(() => 1));
    // …and a LOCAL of the same name (C-DATA's `const attachmentsDir = tenantDirs().attachments`) is not an import.
    expect(constImporters("lib/backup.ts", `import { tenantDirs } from "@/lib/db"; const attachmentsDir = tenantDirs().attachments;`)).toEqual([]);
  });

  it("lib/ app/ components/ proxy.ts import none of them (allow-list entries carry a reason and are never stale)", () => {
    const files = listWebReachable();
    expect(files.length).toBeGreaterThan(400);
    const found = files.flatMap((f) => constImporters(f, fs.readFileSync(path.join(CWD, f), "utf8")));
    expect(found.filter((x) => !(x.split(" ")[0] in CONST_ALLOW))).toEqual([]);
    const usedAllow = new Set(found.map((x) => x.split(" ")[0]));
    expect(Object.keys(CONST_ALLOW).filter((f) => !usedAllow.has(f))).toEqual([]);
  });
});

describe("R1 §5.3 — the RECORDED-W2 lifecycle is closed", () => {
  it("no `it.fails` title under tests/ still carries [RECORDED-W2] (titles only, never header prose)", () => {
    const left: string[] = [];
    for (const f of fs.readdirSync(path.join(CWD, "tests")).filter((n) => /\.test\.tsx?$/.test(n))) {
      const text = fs.readFileSync(path.join(CWD, "tests", f), "utf8");
      if (!text.includes("RECORDED-W2")) continue;
      const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "fails") {
          const a = n.arguments[0];
          if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) && a.text.includes("[RECORDED-W2]")) left.push(`${f}: ${a.text}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(left).toEqual([]);
  });

  it("the A-SCAN registry holds 0 RECORDED-W2 entries", () => {
    expect(TENANT_STATE_REGISTRY.filter((e) => e.status === "RECORDED-W2").map((e) => `${e.file} ${e.kind} ${e.name}`)).toEqual([]);
  });
});

// ───────────────────────── web edition: two tenants, both account id 1 ─────────────────────────

type Book = TwoTenants["a"];
const NOW = new Date("2026-11-04T12:00:00Z");

describe("web edition — cross-lane seams (handles: 1, vault on)", () => {
  let t: TwoTenants;
  let ids: SeededIds;
  let clock = Date.now();
  let seq = 0;
  const KEY = { a: "SEAM-KEY-ALPHA", b: "SEAM-KEY-BRAVO" };
  /** The observing book; under VYUHA_SEAM_REDPROOF=1 it is the WRITER (B's scope pointed at A). */
  const other = (book: Book, writer: Book): Book => (REDPROOF ? writer : book);
  const keyOf = (b: Book) => (b === t.a ? KEY.a : KEY.b);
  const tag = (b: Book) => (b === t.a ? "A" : "B");
  /** In the scope's book: the OpenAlgo connection as the import screen stores it — key + host, both VAULT
   * ciphertext (C-SECRETS) — and the integration switched on with the current disclosure accepted. */
  const plantConnection = (key: string) => async () => {
    const { db, schema, sqlite } = await import("@/lib/db");
    const { encryptSecret } = await import("@/lib/vault");
    const { OPENALGO_DISCLOSURE_VERSION } = await import("@/lib/domain/openalgo-disclosure");
    sqlite.prepare("DELETE FROM broker_connections WHERE broker = 'openalgo'").run();
    sqlite
      .prepare("INSERT INTO broker_connections (account_id, broker, api_key, auth_json, access_token) VALUES (1, 'openalgo', ?, ?, '')")
      .run(encryptSecret(key), encryptSecret(JSON.stringify({ host: "http://127.0.0.1:59998" })));
    db.update(schema.settings).set({ openalgoEnabled: true, openalgoAckVersion: OPENALGO_DISCLOSURE_VERSION }).run();
  };

  beforeAll(async () => {
    t = await openTwoTenants("seam-w2", { handles: 1, vault: true });
    // The port's clock, so eviction happens only where a case moves it (idle grace 30 s).
    (t.port as unknown as { __setClockForTests(n: () => number): void }).__setClockForTests(() => clock);
    ids = await seedDistinctBooks(t);
    const { db, schema } = await import("@/lib/db");
    const prep = (book: Book, name: string, tradeId: number, key: string) => async () => {
      fs.mkdirSync(book.dirs.attachments, { recursive: true });
      fs.writeFileSync(path.join(book.dirs.attachments, name), `png-bytes-${name}`);
      db.insert(schema.tradeAttachments).values({ tradeId, fileName: name, storedName: name, mime: "image/png", sizeBytes: 12 }).run();
      await plantConnection(key)();
    };
    await t.a.run(prep(t.a, BOOK.a.attachment, ids.a.tradeId, KEY.a));
    await t.b.run(prep(t.b, BOOK.b.attachment, ids.b.tradeId, KEY.b));
    await Promise.all([
      import("@/lib/trash"),
      import("@/lib/backup"),
      import("@/lib/queries/delete"),
      import("@/lib/jobs/snapshots"),
      import("@/lib/jobs/telegram-alerts"),
      import("@/lib/quotes/openalgo"),
      import("@/lib/queries/search"),
      import("@/app/trades/actions"),
      import("@/app/equity/actions"),
      import("@/app/data-quality/actions"),
      import("@/app/tenant-probe/actions"),
    ]);
  }, 30_000);

  afterAll(() => t?.cleanup());

  /** What a book holds: trade notes, attachment files on disk, trash snapshot ids, account-1 name. */
  const holds = (book: Book) =>
    book.run(async () => {
      const { db, schema } = await import("@/lib/db");
      const { listTrashSnapshots } = await import("@/lib/trash");
      return {
        notes: db.select({ n: schema.trades.notes }).from(schema.trades).all().map((r) => r.n ?? "").sort(),
        files: fs.existsSync(book.dirs.attachments) ? fs.readdirSync(book.dirs.attachments).sort() : [],
        trash: listTrashSnapshots().map((s) => s.id),
      };
    });

  // ── 2a: attachment → trash → backup → restore (C-DATA × storage port) ──
  /** In `x`: a trade with a screenshot → delete (Trash stashes the file) → backup → restore while `y` reads → restore from Trash. */
  const trashBackupRestore = async (x: Book, y: Book) => {
    const { db, schema } = await import("@/lib/db");
    const { deleteTradesByIds } = await import("@/lib/queries/delete");
    const { dumpDatabase, restoreDatabase } = await import("@/lib/backup");
    const { restoreTrashSnapshot } = await import("@/lib/trash");
    const { tradeRow } = await import("./helpers/temp-db");
    const marker = `SEAM-2A-${tag(x)}-${++seq}`;
    const stored = `${marker}.png`;
    const yBefore = await holds(other(y, x));
    const tradeId = await x.run(() => {
      const id = db
        .insert(schema.trades)
        .values(tradeRow({ accountId: 1, symbol: "SEAMX", tradingsymbol: "SEAMX", notes: marker, buyQty: 1, avgBuyPrice: 10, buyValue: 10, buyDate: "2026-11-02", isOpen: true }) as typeof schema.trades.$inferInsert)
        .returning({ id: schema.trades.id })
        .get().id;
      fs.writeFileSync(path.join(x.dirs.attachments, stored), marker);
      db.insert(schema.tradeAttachments).values({ tradeId: id, fileName: stored, storedName: stored, mime: "image/png", sizeBytes: marker.length }).run();
      return id;
    });
    const del = await x.run(() => deleteTradesByIds([tradeId], "seam 2a"));
    const snap = del.snapshotId ?? "";
    const stashedUnderX = fs.existsSync(path.join(x.dirs.trash, snap, "files", stored));
    const dump = await x.run(() => dumpDatabase(true));
    // Restore x while y reads and backs up its own book (both scopes entered in the same tick).
    const [restored, yDuring] = await Promise.all([
      x.run(() => restoreDatabase(dump)),
      other(y, x).run(() => {
        const d = dumpDatabase(true);
        return { notes: (d.tables.trades as { notes?: string }[]).map((r) => r.notes ?? "").sort(), files: (d.attachments ?? []).map((f) => f.storedName).sort() };
      }),
    ]);
    const back = await x.run(() => restoreTrashSnapshot(snap));
    const xAfter = await holds(x);
    const yAfter = await holds(other(y, x));
    const xFileBack = xAfter.files.includes(stored) && fs.readFileSync(path.join(x.dirs.attachments, stored), "utf8") === marker;
    // Leave x as seeded for the next case: the marker trade goes, and the OpenAlgo connection comes back —
    // the user-facing restore DROPS a redacted broker connection by design (backup.ts "A redacted broker
    // connection is a name without a credential"), so the vault ciphertext does not survive THIS path (2b uses
    // the snapshot path, which does not redact).
    await x.run(async () => {
      const { deleteTradesByIds: del2 } = await import("@/lib/queries/delete");
      del2([tradeId], "seam 2a cleanup");
      await plantConnection(keyOf(x))();
    });
    return {
      deleted: del.ok,
      stashedUnderX,
      dumpFiles: (dump.attachments ?? []).map((f) => f.storedName).sort(),
      restoredOk: restored.ok,
      trashBack: back.ok && back.attachments === 1,
      xNotesHasMarker: xAfter.notes.includes(marker),
      xFileBack,
      xTrashHasSnap: xAfter.trash.includes(snap),
      yDuring,
      yUnchanged: JSON.stringify({ n: yAfter.notes, f: yAfter.files }) === JSON.stringify({ n: yBefore.notes, f: yBefore.files }),
      yTrashHasSnap: yAfter.trash.includes(snap),
    };
  };

  const expect2a = (own: (typeof BOOK)["a"] | (typeof BOOK)["b"], oth: (typeof BOOK)["a"] | (typeof BOOK)["b"]) => ({
    deleted: true,
    stashedUnderX: true,
    dumpFiles: [own.attachment],
    restoredOk: true,
    trashBack: true,
    xNotesHasMarker: true,
    xFileBack: true,
    xTrashHasSnap: true,
    yDuring: { notes: [oth.note], files: [oth.attachment] },
    yUnchanged: true,
    yTrashHasSnap: false,
  });

  // A delete, a backup, a full restore and a Trash restore in one book: measured 1,514-1,616 ms locally
  // (2026-12-11, --reporter=verbose), so both directions carry a 30 s timeout for the Windows runner.
  it("2a A→B — A's screenshot goes to A's Trash, A's backup carries only a.png, A's restore runs while B reads: B's book, files and Trash never move", async () => {
    expect(await trashBackupRestore(t.a, t.b)).toEqual(expect2a(BOOK.a, BOOK.b));
  }, 30_000);

  it("2a B→A — the same flow in B; A never sees it", async () => {
    expect(await trashBackupRestore(t.b, t.a)).toEqual(expect2a(BOOK.b, BOOK.a));
  }, 30_000);

  // ── 2b: a vault secret through a snapshot backup/restore (C-SECRETS × C-DATA) ──
  const secretSurvives = async (x: Book, y: Book) => {
    const { sqlite } = await import("@/lib/db");
    const { readSecret, resetVaultCache } = await import("@/lib/vault");
    const { runSnapshotJob, restoreSnapshot } = await import("@/lib/jobs/snapshots");
    const { dumpDatabase } = await import("@/lib/backup");
    const stored = () => (sqlite.prepare("SELECT api_key AS k FROM broker_connections WHERE broker = 'openalgo'").get() as { k: string }).k;
    const ct = await x.run(stored);
    type ConnRow = { account_id: number; broker: string; api_key: string; auth_json: string | null; access_token: string };
    const saved = await x.run(
      () => sqlite.prepare("SELECT account_id, broker, api_key, auth_json, access_token FROM broker_connections WHERE broker = 'openalgo'").get() as ConnRow,
    );
    const keyBytes = fs.readFileSync(x.dirs.vaultKey);
    const exported = JSON.stringify(await x.run(() => dumpDatabase(false)));
    const taken = await x.run(() => runSnapshotJob({ now: NOW, force: true }));
    await x.run(() => void sqlite.prepare("UPDATE broker_connections SET api_key = 'CLOBBERED' WHERE broker = 'openalgo'").run());
    const r = await x.run(() => restoreSnapshot(taken.taken[0], { now: NOW }));
    // v5.0 W3a-0 — PLATFORM D48 "the web tier never holds broker credentials": a web restore (a snapshot
    // included, R2-REVIEW rev. 8 item 8) drops every broker_connections row and says so.
    const rowsAfterRestore = await x.run(() => (sqlite.prepare("SELECT COUNT(*) AS n FROM broker_connections").get() as { n: number }).n);
    const keyFileAfterRestore = fs.readFileSync(x.dirs.vaultKey).equals(keyBytes);
    // Put the saved ciphertext back so the vault reads below (decrypt in X, unreadable from Y), 2c and §5.2
    // keep testing what they test — the DEK still comes from the tenant's own key file.
    await x.run(
      () =>
        void sqlite
          .prepare("INSERT INTO broker_connections (account_id, broker, api_key, auth_json, access_token) VALUES (?, ?, ?, ?, ?)")
          .run(saved.account_id, saved.broker, saved.api_key, saved.auth_json, saved.access_token),
    );
    resetVaultCache(); // the DEK must come back from the tenant's key file, not a warm cache
    const xRead = await x.run(() => readSecret(stored()));
    const yRead = await other(y, x).run(() => readSecret(ct));
    const yOwn = await other(y, x).run(() => readSecret(stored()));
    return {
      snapshot: taken.ok && r.ok,
      webRestore: {
        rowsAfterRestore,
        dropped: r.brokerConnectionsDropped,
        namesCode: r.message.includes("BROKER_API_WEB_OFF"),
        keyFileAfterRestore,
      },
      xRead: xRead.ok ? xRead.value : null,
      yReadsX: yRead.ok,
      yOwn: yOwn.ok ? yOwn.value : null,
      keyFileUntouched: fs.readFileSync(x.dirs.vaultKey).equals(keyBytes),
      // The user-facing export redacts broker credentials by design (v2.99.80) — neither form leaves.
      exportCarries: { ciphertext: exported.includes(ct), plaintext: exported.includes(keyOf(x)) },
    };
  };

  // A snapshot (two worker verifies) + a pre-restore snapshot + a restore: measured 2.3-2.8 s for the same
  // shape in tests/tenant-leak-data.test.ts (2026-12-11); 30 s covers the Windows runner (AGENTS "Testing").
  // v5.0 W3a-0 (PLATFORM D48): the web restore DROPS the connection row and names BROKER_API_WEB_OFF; the key file
  // is untouched; the saved ciphertext, put back by hand, still decrypts in X only.
  const WEB_RESTORE = { rowsAfterRestore: 0, dropped: 1, namesCode: true, keyFileAfterRestore: true };
  it("2b A→B — A's snapshot restore drops the broker row on web (D48); A's vault secret, put back, decrypts in A (DEK file untouched) and stays unreadable in B", { timeout: 30_000 }, async () => {
    expect(await secretSurvives(t.a, t.b)).toEqual({ snapshot: true, webRestore: WEB_RESTORE, xRead: KEY.a, yReadsX: false, yOwn: KEY.b, keyFileUntouched: true, exportCarries: { ciphertext: false, plaintext: false } });
  });

  it("2b B→A — the same in B: the web restore drops B's broker row (D48); the secret, put back, decrypts in B and stays unreadable in A", { timeout: 30_000 }, async () => {
    expect(await secretSurvives(t.b, t.a)).toEqual({ snapshot: true, webRestore: WEB_RESTORE, xRead: KEY.b, yReadsX: false, yOwn: KEY.a, keyFileUntouched: true, exportCarries: { ciphertext: false, plaintext: false } });
  });

  // ── 2c: a live-feed provider built in X, its pump tick fired inside a Y request (C-STATE × C-SECRETS) ──
  class NeverOpenSocket {
    readyState = 0;
    constructor(readonly url: string) {}
    addEventListener() {}
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  const pumpCreds = async (builder: Book, requester: Book) => {
    const { createOpenAlgoProvider } = await import("@/lib/quotes/openalgo");
    const { sqlite } = await import("@/lib/db");
    const sent: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      try {
        sent.push(String((JSON.parse(String(init?.body ?? "{}")) as { apikey?: string }).apikey));
      } catch {
        sent.push("<unparsed>");
      }
      return new Response(JSON.stringify({ status: "success", data: {} }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    // DEFAULT gate reader: settings + broker_connections + vault.readSecret, in whichever tenant the tick runs.
    const p = await builder.run(() =>
      createOpenAlgoProvider({ fetchImpl, refreshSeconds: 1, isLiveWindow: () => true, webSocketImpl: NeverOpenSocket as never }),
    );
    let requesterSaw = "";
    let stop: () => void = () => {};
    // REAL timers on purpose: vitest's fake setInterval runs a callback in the context of whoever calls
    // advanceTimersByTime, not the one that scheduled it, so it cannot model Node's timer context — with fake
    // timers the period tick read the REQUESTER's book and retired the subscription (seen 2026-12-11; openalgo.ts
    // binds the scheduling function at :580, not the interval callback itself — fine on real Node timers).
    try {
      await requester.run(async () => {
        stop = p.subscribe([{ symbol: "RELIANCE", exchange: "NSE" } as never], () => {});
        // The requester's request keeps running while the provider's 1 s period tick fires underneath it.
        const until = Date.now() + 3_000;
        while (sent.length === 0 && Date.now() < until) {
          requesterSaw = (sqlite.prepare("SELECT name FROM accounts WHERE id = 1").get() as { name: string }).name;
          await new Promise<void>((r) => setTimeout(r, 25));
        }
      });
    } finally {
      stop();
      p.dispose?.();
    }
    return { wire: sent[0] ?? null, requesterSaw };
  };

  // One real 1 s refresh period (the provider clamps to 1-5 s): ~1.0-1.1 s locally; 30 s covers the Windows runner.
  it("2c A→B — A's provider, ticked inside a B request: the wire carries A's DECRYPTED key; B's request reads B's book", { timeout: 30_000 }, async () => {
    const builder = REDPROOF ? t.b : t.a; // red proof: the provider built in B's scope instead
    expect(await pumpCreds(builder, t.b)).toEqual({ wire: KEY.a, requesterSaw: BOOK.b.account });
  });

  it("2c B→A — B's provider, ticked inside an A request: the wire carries B's key; A's request reads A's book", { timeout: 30_000 }, async () => {
    const builder = REDPROOF ? t.a : t.b;
    expect(await pumpCreds(builder, t.a)).toEqual({ wire: KEY.b, requesterSaw: BOOK.a.account });
  });

  // ── 2d: a snapshot take in X while Y's telegram job runs (C-DATA lease × C-STATE inflight) ──
  const snapshotWhileTelegram = async (x: Book, y: Book, xNote: string, yNote: string) => {
    const { runSnapshotJob } = await import("@/lib/jobs/snapshots");
    const { runTelegramAlerts } = await import("@/lib/jobs/telegram-alerts");
    const { sqlite } = await import("@/lib/db");
    let tg: Promise<unknown> | null = null;
    let telegramSaw = "";
    let leasedMid = -1;
    const r = await x.run(() =>
      runSnapshotJob({
        now: NOW,
        force: true,
        afterCopy: () => {
          if (tg) return;
          leasedMid = t.port.stats().leased;
          tg = other(y, x).run(() =>
            runTelegramAlerts(new Date(), {
              isPro: () => false,
              envOverride: null,
              resolveFeed: async () => {
                telegramSaw = (sqlite.prepare("SELECT name FROM accounts WHERE id = 1").get() as { name: string }).name;
                return { stored: "eod", effective: "eod" };
              },
            }),
          );
        },
      }),
    );
    await tg;
    const file = r.ok ? fs.readFileSync(path.join(x.dirs.snapshots, r.taken[0])) : Buffer.alloc(0);
    return { ok: r.ok, leasedDuring: leasedMid >= 1, telegramSaw, snapHasOwn: file.includes(xNote), snapHasOther: file.includes(yNote) };
  };

  // One snapshot job (two worker verifies): 322-343 ms measured for the same job in tenant-leak-data (2026-12-11).
  it("2d A→B — A's snapshot holds its lease while B's telegram job runs: B's job reads B's book, A's file holds only A", async () => {
    expect(await snapshotWhileTelegram(t.a, t.b, BOOK.a.note, BOOK.b.note)).toEqual({ ok: true, leasedDuring: true, telegramSaw: BOOK.b.account, snapHasOwn: true, snapHasOther: false });
  });

  it("2d B→A — B's snapshot while A's telegram job runs", async () => {
    expect(await snapshotWhileTelegram(t.b, t.a, BOOK.b.note, BOOK.a.note)).toEqual({ ok: true, leasedDuring: true, telegramSaw: BOOK.a.account, snapHasOwn: true, snapHasOther: false });
  });

  // ── §5.2 leftover: eviction with handles: 1 ──
  /** x primes its search statement and DEK, y forces x's eviction, x re-opens: x's own book on a new connection. */
  const evictAndReopen = async (x: Book, y: Book, xWord: string, xTrade: number, yWord: string, yTrade: number) => {
    const { searchTradeIds } = await import("@/lib/queries/search");
    const { readSecret } = await import("@/lib/vault");
    const { sqlite } = await import("@/lib/db");
    const ctx = t.ctx;
    const stored = () => (sqlite.prepare("SELECT api_key AS k FROM broker_connections WHERE broker = 'openalgo'").get() as { k: string }).k;
    // The ciphertext is read BEFORE the eviction: since F4 B′ (2026-12-11) a web re-open purges every
    // broker_connections row (PLATFORM D48), so the reopened book no longer holds it — the vault read stays the check.
    const primed = await x.run(() => ({ hits: searchTradeIds(xWord, 1), handle: ctx.currentHandle(), cipher: stored() }));
    // 1. Leased: inside x's scope (runWithTenant holds a lease) y opens past the grace — x must stay open.
    const leasedSurvived = await x.run(async () => {
      clock += 60_000;
      await other(y, x).run(() => searchTradeIds(yWord, 1));
      return ctx.currentHandle().sqlite.open && ctx.currentHandle() === primed.handle;
    });
    // 2. Idle past the grace: y's resolve evicts x.
    clock += 60_000;
    const yHits = await other(y, x).run(() => searchTradeIds(yWord, 1));
    const evicted = !primed.handle.sqlite.open;
    const after = await x.run(() => {
      const s = readSecret(primed.cipher);
      return { hits: searchTradeIds(xWord, 1), newConn: ctx.currentHandle() !== primed.handle, secret: s.ok ? s.value : null };
    });
    return { primed: primed.hits, leasedSurvived, evicted, yHits, after, expectTrades: [xTrade, yTrade] };
  };

  it("§5.2 eviction A→B — A leased survives B's open; idle, B evicts A; A re-opens: its search statement and vault DEK follow the NEW connection", async () => {
    const r = await evictAndReopen(t.a, t.b, "ALPHA", ids.a.tradeId, "BRAVO", ids.b.tradeId);
    expect(r).toEqual({ primed: [ids.a.tradeId], leasedSurvived: true, evicted: true, yHits: [ids.b.tradeId], after: { hits: [ids.a.tradeId], newConn: true, secret: KEY.a }, expectTrades: [ids.a.tradeId, ids.b.tradeId] });
  });

  it("§5.2 eviction B→A — the same with the books swapped", async () => {
    const r = await evictAndReopen(t.b, t.a, "BRAVO", ids.b.tradeId, "ALPHA", ids.a.tradeId);
    expect(r).toEqual({ primed: [ids.b.tradeId], leasedSurvived: true, evicted: true, yHits: [ids.a.tradeId], after: { hits: [ids.b.tradeId], newConn: true, secret: KEY.b }, expectTrades: [ids.b.tradeId, ids.a.tradeId] });
  });

  // ── §5.2 leftover: server actions called directly under each tenant ──
  /**
   * Exported actions this file does NOT drive, each with its reason. A new export that is neither driven
   * nor listed reddens the enumeration case.
   */
  const ACTIONS_NOT_DRIVEN: Record<string, string> = {
    "trades.createManualTrade": "same withRequestTenant wrapper; the save path is pinned by tests/preview-equals-save-matrix.test.ts",
    "trades.overrideTrade": "same wrapper; a field write on the scope's own row",
    "trades.deleteImportBatchAction": "same wrapper over the delete engine driven below",
    "trades.closeTradeAction": "same wrapper; pinned by tests/exit-trigger-writers.test.ts",
    "trades.updateTradeAction": "same wrapper; pinned by tests/exit-trigger-writers.test.ts",
    "trades.enableStagedAction": "same wrapper; staged-leg writes on the scope's own row",
    "trades.addEntryLegAction": "same wrapper",
    "trades.addExitLegAction": "same wrapper",
    "trades.updateLegAction": "same wrapper",
    "trades.deleteLegAction": "same wrapper",
    "trades.applyStopAllAction": "same wrapper",
    "trades.setAcquisitionAction": "same wrapper",
    "trades.pushTradeToIpoAction": "same wrapper; pinned by tests/ipo-account-scope.test.ts",
    "tenant-probe.probeAction": "W1 request-scope spike, 404 unless VYUHA_TENANT_PROBE=1; covered by the e2e spike",
  };
  const DRIVEN = ["trades.deleteTrade", "trades.deleteTradesAction", "equity.saveMtmPrices", "data-quality.removeDuplicateCopy"];

  it("§5.2 server actions — every exported function of the four 'use server' files is driven here or listed with a reason", async () => {
    const mods: Record<string, Record<string, unknown>> = {
      trades: await import("@/app/trades/actions"),
      equity: await import("@/app/equity/actions"),
      "data-quality": await import("@/app/data-quality/actions"),
      "tenant-probe": await import("@/app/tenant-probe/actions"),
    };
    const exported = Object.entries(mods).flatMap(([m, mod]) => Object.entries(mod).filter(([, v]) => typeof v === "function").map(([k]) => `${m}.${k}`));
    expect(exported.sort()).toEqual([...DRIVEN, ...Object.keys(ACTIONS_NOT_DRIVEN)].sort());
  });

  /** Both books get a trade at the SAME id; the action runs in x and must touch x's row only. */
  const actionsOwnBook = async (x: Book, y: Book) => {
    const { db, schema } = await import("@/lib/db");
    const { eq } = await import("drizzle-orm");
    const { tradeRow } = await import("./helpers/temp-db");
    const { deleteTrade, deleteTradesAction } = await import("@/app/trades/actions");
    const { saveMtmPrices } = await import("@/app/equity/actions");
    const { removeDuplicateCopy } = await import("@/app/data-quality/actions");
    const ID = 9000 + ++seq;
    const plant = (b: Book, n: number) =>
      b.run(() =>
        db.insert(schema.trades).values(tradeRow({ id: ID + n, accountId: 1, symbol: `SEAMACT${tag(b)}`, tradingsymbol: `SEAMACT${tag(b)}`, notes: `ACT-${tag(b)}`, buyQty: 5, avgBuyPrice: 100, buyValue: 500, buyDate: "2026-11-02", isOpen: true, dedupHash: `seam-act-${ID + n}` }) as typeof schema.trades.$inferInsert).run(),
      );
    for (const n of [0, 1]) {
      await plant(x, n);
      await plant(other(y, x), n);
    }
    const has = (b: Book, id: number) => b.run(() => !!db.select({ id: schema.trades.id }).from(schema.trades).where(eq(schema.trades.id, id)).get());
    const fd = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(o)) f.set(k, v);
      return f;
    };
    // Marks first, while x's two open SEAMACT<x> trades exist; y holds SEAMACT<y> only, at the same ids.
    const mtm = await x.run(() => saveMtmPrices({ ok: false, message: "", updated: 0 }, fd({ prices: `SEAMACT${tag(x)} 123.45`, asOf: "2026-11-04" })));
    // The mark lands in x's mtm_prices only; y (account id 1 too) holds no mark for x's symbol.
    const marks = (b: Book) =>
      b.run(() => db.select({ p: schema.mtmPrices.price }).from(schema.mtmPrices).where(eq(schema.mtmPrices.symbol, `SEAMACT${tag(x)}`)).all().map((r) => r.p));
    await x.run(() => deleteTrade(fd({ tradeId: String(ID) })));
    const bulk = await x.run(() => deleteTradesAction({ ok: false, message: "" }, fd({ ids: String(ID + 1), reason: "seam" })));
    const dup = await x.run(() => removeDuplicateCopy({ broker: "dhan", dedupHash: `seam-act-${ID}`, accountId: 1 }));
    const yObs = other(y, x);
    const out = {
      xDeleted: !(await has(x, ID)) && !(await has(x, ID + 1)),
      bulkOk: bulk.ok,
      mtmUpdated: mtm.updated,
      xMarks: await marks(x),
      yMarks: await marks(yObs),
      dupOk: dup.ok,
      yKept: (await has(yObs, ID)) && (await has(yObs, ID + 1)),
    };
    await y.run(() => db.delete(schema.trades).where(eq(schema.trades.dedupHash, `seam-act-${ID}`)).run());
    await y.run(() => db.delete(schema.trades).where(eq(schema.trades.dedupHash, `seam-act-${ID + 1}`)).run());
    return out;
  };

  it("§5.2 server actions A→B — deleteTrade / deleteTradesAction / saveMtmPrices / removeDuplicateCopy under A touch A's row only; B's row at the SAME id survives", async () => {
    expect(await actionsOwnBook(t.a, t.b)).toEqual({ xDeleted: true, bulkOk: true, mtmUpdated: 1, xMarks: [123.45], yMarks: [], dupOk: false, yKept: true });
  });

  it("§5.2 server actions B→A — the same under B", async () => {
    expect(await actionsOwnBook(t.b, t.a)).toEqual({ xDeleted: true, bulkOk: true, mtmUpdated: 1, xMarks: [123.45], yMarks: [], dupOk: false, yKept: true });
  });

  // ── §5.2 leftover / row 14: machine id never called on web across the whole vault + backup flow ──
  it("row 14 — every web case above (vault, snapshot backup/restore, Trash, export, pump, eviction, actions) made 0 machine-id calls", async () => {
    const { encryptSecret, readSecret, sweepPlaintextSecrets, vaultStatus } = await import("@/lib/vault");
    const { dumpDatabase } = await import("@/lib/backup");
    for (const b of [t.a, t.b]) {
      await b.run(() => {
        expect(vaultStatus()).toEqual({ ok: true, provider: "server-kek" });
        expect(readSecret(encryptSecret("row-14")).ok).toBe(true);
        sweepPlaintextSecrets();
        dumpDatabase(true);
      });
    }
    expect(machineId.webCalls).toBe(0);
  });
});

// ───────────────────────── desktop control: the same flow keeps today's paths ─────────────────────────

describe("desktop control — attachment → Trash → backup → restore + vault on the desktop edition keep today's paths", () => {
  let td: Awaited<ReturnType<typeof import("./helpers/temp-db").openTempDb>>;
  const saved = { provider: process.env.VYUHA_VAULT_PROVIDER, edition: process.env.VYUHA_EDITION };

  beforeAll(async () => {
    // The web block above closed its port and reset the edition; start a fresh module graph on desktop.
    vi.resetModules();
    delete process.env.VYUHA_EDITION;
    process.env.VYUHA_VAULT_PROVIDER = "machine";
    const { openTempDb } = await import("./helpers/temp-db");
    td = await openTempDb("seam-w2-desktop", { seed: true });
  }, 30_000);

  afterAll(() => {
    td?.cleanup();
    for (const [k, v] of [["VYUHA_VAULT_PROVIDER", saved.provider], ["VYUHA_EDITION", saved.edition]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("tenantDirs() equals the desktop consts, and the flow lands exactly there (attachments, trash, vault.key beside the DB)", async () => {
    const dbmod = await import("@/lib/db");
    const { deleteTradesByIds } = await import("@/lib/queries/delete");
    const { dumpDatabase, restoreDatabase } = await import("@/lib/backup");
    const { restoreTrashSnapshot } = await import("@/lib/trash");
    const { encryptSecret, readSecret, vaultStatus } = await import("@/lib/vault");
    const { tradeRow } = await import("./helpers/temp-db");
    const dir = path.dirname(td.dbPath);
    const dirs = dbmod.tenantDirs();
    const today = { attachments: path.join(dir, "attachments"), trash: dbmod.trashDir, vaultKey: dbmod.vaultKeyFile };
    const { db, schema } = dbmod;
    const id = db.insert(schema.trades).values(tradeRow({ accountId: 1, notes: "DESK", buyQty: 1, avgBuyPrice: 10, buyValue: 10, buyDate: "2026-11-02", isOpen: true }) as typeof schema.trades.$inferInsert).returning({ id: schema.trades.id }).get().id;
    fs.mkdirSync(dbmod.attachmentsDir, { recursive: true });
    fs.writeFileSync(path.join(dbmod.attachmentsDir, "desk.png"), "desk");
    db.insert(schema.tradeAttachments).values({ tradeId: id, fileName: "desk.png", storedName: "desk.png", mime: "image/png", sizeBytes: 4 }).run();
    const keep = db.insert(schema.trades).values(tradeRow({ accountId: 1, notes: "KEEP", buyQty: 1, avgBuyPrice: 10, buyValue: 10, buyDate: "2026-11-02", isOpen: true }) as typeof schema.trades.$inferInsert).returning({ id: schema.trades.id }).get().id;
    fs.writeFileSync(path.join(dbmod.attachmentsDir, "keep.png"), "keep");
    db.insert(schema.tradeAttachments).values({ tradeId: keep, fileName: "keep.png", storedName: "keep.png", mime: "image/png", sizeBytes: 4 }).run();
    const ct = encryptSecret("DESK-SECRET");
    const del = deleteTradesByIds([id], "seam desktop");
    const dump = dumpDatabase(true);
    const restored = restoreDatabase(dump);
    const back = restoreTrashSnapshot(del.snapshotId ?? "");
    const s = readSecret(ct);
    expect({
      dirs: { attachments: dirs.attachments, trash: dirs.trash, vaultKey: dirs.vaultKey },
      attachmentsConst: dbmod.attachmentsDir,
      stashed: fs.existsSync(path.join(dbmod.trashDir, del.snapshotId ?? "-", "files", "desk.png")),
      dumpFiles: (dump.attachments ?? []).map((f) => f.storedName),
      restored: restored.ok,
      back: back.ok && back.attachments === 1,
      fileBack: fs.readFileSync(path.join(dbmod.attachmentsDir, "desk.png"), "utf8"),
      vault: vaultStatus(),
      vaultKeyBesideDb: fs.existsSync(path.join(dir, path.basename(dbmod.vaultKeyFile))) && path.dirname(dbmod.vaultKeyFile) === dir,
      secret: s.ok ? s.value : null,
    }).toEqual({
      dirs: today,
      attachmentsConst: today.attachments,
      stashed: true,
      dumpFiles: ["keep.png"],
      restored: true,
      back: true,
      fileBack: "desk",
      vault: { ok: true, provider: "machine" },
      vaultKeyBesideDb: true,
      secret: "DESK-SECRET",
    });
  });
});
