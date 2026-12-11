import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openTwoTenants, type TwoTenants } from "./helpers/two-tenants";

/**
 * v5.0 W3a (lane D-CONTROL) — the web control plane (R2 §2, R2-REVIEW revisions 3 and 4).
 *
 *   migrate 0000 on a temp control file (the TS safety net and scripts/web-migrate-all.mjs agree; columns =
 *   lib/platform/control/schema.ts); deterministic tenant ids; invite codes (scripts/web-invite.mjs hash = the
 *   app's, single use, expiry); join / known / deletion-pending / purged reach; D101 request → sessions revoked;
 *   purge order (replication dropped → forget → receipt counted → dir deleted → prefix deleted → purged), refused
 *   while a lease holds the book, re-runnable after a crash WITHOUT reporting 0; purge → the same sub re-joins →
 *   empty memos, invite required, a NEW book; 180-day access-log prune; IP only in the sign-in / export / deletion
 *   rows (owner R2 Q2). W3a fix round: a refund seen before a purge still wins after a beta re-join; a provision that
 *   fails after the join commits is healed by the next sign-in; both control loops honour shouldStop.
 *
 * The replica adapter (D-OPS) and the KEK forgetter (D-KMS) are recording fakes here — this file pins the ORDER
 * and the contract D-CONTROL calls them under; the real adapters are pinned in their lanes' own tests.
 */

const calls = vi.hoisted(() => ({ log: [] as string[], replicaFailOnce: new Set<string>(), objects: 3, dirs: new Map<string, string>() }));
vi.mock("@/lib/platform/primers", () => ({
  primeTenant: async () => {},
  forgetTenantKek: (t: string) => calls.log.push(`forgetTenantKek:${t}`),
}));
vi.mock("@/lib/platform/replicas/port", () => ({
  replicaPort: () => ({
    kind: "litestream-oci",
    async dropFromReplication(t: string) {
      calls.log.push(`drop:${t}`);
    },
    async purgeReplicaPrefix(t: string) {
      calls.log.push(`prefix:${t}`);
      const dir = calls.dirs.get(t);
      if (dir) calls.log.push(`dir-at-prefix:${(await import("node:fs")).existsSync(dir) ? "present" : "gone"}:${t}`);
      if (calls.replicaFailOnce.delete(t)) throw new Error("object store unreachable (simulated crash)");
      return { objects: calls.objects, bytes: 100 };
    },
  }),
}));

const DAY = 86_400_000;
const ISS = "https://vyuhalens.com";

let t: TwoTenants;
let controlFile: string;
let db: typeof import("@/lib/platform/control/db");
let tenants: typeof import("@/lib/platform/control/tenants");
let invites: typeof import("@/lib/platform/control/invites");
let deletion: typeof import("@/lib/platform/control/deletion");
let contract: typeof import("@/lib/platform/control");
let inviteScript: typeof import("../scripts/web-invite.mjs");
const saved = { db: process.env.VYUHA_CONTROL_DB, dir: process.env.VYUHA_CONTROL_MIGRATIONS_DIR };

// Measured 2.4 s locally (2026-12-11; openTwoTenants is most of it). The raised timeout is for the Windows CI
// runner (> 15× slower on SQLite-file work, AGENTS "Testing").
beforeAll(async () => {
  t = await openTwoTenants("control-plane");
  controlFile = path.join(t.root, "control", "control.sqlite");
  fs.mkdirSync(path.dirname(controlFile), { recursive: true });
  process.env.VYUHA_CONTROL_DB = controlFile;
  process.env.VYUHA_CONTROL_MIGRATIONS_DIR = path.resolve("drizzle-control");
  db = await import("@/lib/platform/control/db");
  tenants = await import("@/lib/platform/control/tenants");
  invites = await import("@/lib/platform/control/invites");
  deletion = await import("@/lib/platform/control/deletion");
  contract = await import("@/lib/platform/control");
  inviteScript = await import("../scripts/web-invite.mjs");
}, 60_000);

afterAll(() => {
  db?.closeControlDb();
  for (const [k, v] of [
    ["VYUHA_CONTROL_DB", saved.db],
    ["VYUHA_CONTROL_MIGRATIONS_DIR", saved.dir],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  t?.cleanup();
});

const mint = (n = 1, over: { betaProUntil?: string; expiresInDays?: number; now?: Date } = {}) =>
  inviteScript.mintInvites(db.controlDb(), { count: n, betaProUntil: over.betaProUntil ?? "2099-12-31", expiresInDays: over.expiresInDays ?? 30, now: over.now }).codes as string[];
const rowOf = (id: string) => db.controlDb().prepare("SELECT * FROM tenants WHERE tenant_id = ?").get(id) as import("@/lib/platform/control/schema").TenantRow;

describe("migrate 0000 — one schema, two runners", () => {
  it("the app's lazy open migrates; the columns equal schema.ts; a second migrate is a no-op; the .mjs runner agrees", async () => {
    const conn = db.controlDb();
    const { CONTROL_COLUMNS } = await import("@/lib/platform/control/schema");
    for (const [table, cols] of Object.entries(CONTROL_COLUMNS)) {
      const got = (conn.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      expect(got, table).toEqual([...cols]);
    }
    const { migrateControl } = await import("@/lib/platform/control/migrate");
    expect(migrateControl(conn)).toBe(0);
    const other = path.join(t.root, "control", "by-script.sqlite");
    const script = await import("../scripts/web-migrate-all.mjs");
    const r = await script.migrateControlDb({ file: other, migrationsDir: path.resolve("drizzle-control"), log: () => {} });
    expect(r.applied).toBe(1);
    const { default: Database } = await import("better-sqlite3");
    const c2 = new Database(other, { readonly: true });
    try {
      const names = (c2.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_\\_%' ESCAPE '\\' AND name <> 'sqlite_sequence' ORDER BY name").all() as { name: string }[]).map((x) => x.name);
      expect(names).toEqual(Object.keys(CONTROL_COLUMNS).sort());
    } finally {
      c2.close();
    }
  });
});

describe("tenant ids and invites", () => {
  it("tenant_id = base32(sha256(iss|sub))[0..26]: deterministic, the web id shape, distinct per issuer", () => {
    const a = tenants.tenantIdFor(ISS, "sub-1");
    expect(a).toMatch(/^[a-z2-7]{26}$/);
    expect(tenants.tenantIdFor(ISS, "sub-1")).toBe(a);
    expect(tenants.tenantIdFor("https://other.example", "sub-1")).not.toBe(a);
    expect(tenants.tenantIdFor(ISS, "sub-2")).not.toBe(a);
  });

  it("the invite script's hash IS the app's; codes are stored as sha256 only; normalisation ignores case and separators", () => {
    const [code] = mint(1);
    expect(code).toMatch(/^VYI(-[A-Z2-7]{5}){4}$/);
    expect(inviteScript.inviteCodeSha256(code)).toBe(invites.inviteCodeSha256(code));
    expect(invites.inviteCodeSha256(code.toLowerCase().replace(/-/g, " "))).toBe(invites.inviteCodeSha256(code));
    const stored = db.controlDb().prepare("SELECT code_sha256 FROM invites").all() as { code_sha256: string }[];
    expect(stored.map((s) => s.code_sha256)).toContain(invites.inviteCodeSha256(code));
    expect(JSON.stringify(stored)).not.toContain(code.slice(4, 9));
  });

  it("join: no invite → invite-required (nothing written); a valid invite → joined + a book; the SAME code again → refused; known → touched", async () => {
    const [code] = mint(1);
    expect(tenants.joinTenant({ iss: ISS, sub: "join-1" })).toMatchObject({ outcome: "invite-required" });
    expect(tenants.tenantStatus(tenants.tenantIdFor(ISS, "join-1"))).toBeNull();
    const j = tenants.joinTenant({ iss: ISS, sub: "join-1", inviteCode: code });
    expect(j.outcome).toBe("joined");
    expect(tenants.tenantStatus(j.tenant)).toBe("active");
    expect(fs.existsSync(t.port.dirs(j.tenant).dir)).toBe(true);
    expect(rowOf(j.tenant).invite_id).not.toBeNull();
    const ent = db.controlDb().prepare("SELECT next_due_at FROM entitlements WHERE tenant_id = ?").get(j.tenant) as { next_due_at: string };
    expect(ent.next_due_at).toBeTruthy();
    // single use
    expect(tenants.joinTenant({ iss: ISS, sub: "join-2", inviteCode: code })).toMatchObject({ outcome: "invite-required" });
    expect(tenants.tenantStatus(tenants.tenantIdFor(ISS, "join-2"))).toBeNull();
    // known
    const later = new Date(Date.now() + 5 * DAY);
    expect(tenants.joinTenant({ iss: ISS, sub: "join-1", now: later })).toEqual({ outcome: "known", tenant: j.tenant });
    expect(rowOf(j.tenant).last_seen_at).toBe(later.toISOString());
  });

  it("an expired invite is refused", () => {
    const [old] = mint(1, { expiresInDays: 1, now: new Date(Date.now() - 3 * DAY) });
    expect(tenants.joinTenant({ iss: ISS, sub: "late", inviteCode: old })).toMatchObject({ outcome: "invite-required" });
  });

  it("listActiveTenants: active AND seen within 30 days — never deletion-pending, never long-idle", () => {
    const now = new Date();
    const [c1, c2] = mint(2);
    const fresh = tenants.joinTenant({ iss: ISS, sub: "list-fresh", inviteCode: c1 }).tenant;
    const idle = tenants.joinTenant({ iss: ISS, sub: "list-idle", inviteCode: c2 }).tenant;
    db.controlDb().prepare("UPDATE tenants SET last_seen_at = ? WHERE tenant_id = ?").run(new Date(now.getTime() - 31 * DAY).toISOString(), idle);
    const list = contract.listActiveTenants(now);
    expect(list).toContain(fresh);
    expect(list).not.toContain(idle);
    deletion.requestDeletion(fresh, { now });
    expect(contract.listActiveTenants(now)).not.toContain(fresh);
    expect(deletion.cancelDeletion(fresh, { now })).toBe(true);
  });
});

describe("D101 — request, grace, cancel; deletion-pending reaches export + cancel only (revision 3)", () => {
  it("request → every session revoked, an access-log row with the IP; reach = export / cancel / receipt; sign-in answers deletion-pending; cancel inside the grace; not after", () => {
    const [code] = mint(1);
    const now = new Date();
    const id = tenants.joinTenant({ iss: ISS, sub: "del-1", inviteCode: code }).tenant;
    const c = db.controlDb();
    for (const sid of ["s1", "s2"]) {
      c.prepare("INSERT INTO sessions (sid_sha256, tenant_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)").run(
        `${id}-${sid}`,
        id,
        now.toISOString(),
        new Date(now.getTime() + DAY).toISOString(),
        now.toISOString(),
      );
    }
    const r = deletion.requestDeletion(id, { now, ip: "203.0.113.7" });
    expect(r?.purgeAfter).toBe(new Date(now.getTime() + 30 * DAY).toISOString());
    const live = c.prepare("SELECT count(*) AS n FROM sessions WHERE tenant_id = ? AND revoked_at IS NULL").get(id) as { n: number };
    expect(live.n).toBe(0);
    const log = c.prepare("SELECT kind, ip FROM access_log WHERE tenant_id = ? AND kind = 'delete-request'").get(id) as { kind: string; ip: string };
    expect(log.ip).toBe("203.0.113.7");
    expect(tenants.tenantReach(tenants.tenantStatus(id))).toEqual({ journal: false, export: true, cancelDeletion: true, receipt: true, rejoinNeedsInvite: false });
    expect(tenants.joinTenant({ iss: ISS, sub: "del-1" })).toMatchObject({ outcome: "deletion-pending" });
    expect(deletion.requestDeletion(id, { now })).toBeNull(); // not active: no second clock
    expect(deletion.cancelDeletion(id, { now: new Date(now.getTime() + 29 * DAY) })).toBe(true);
    expect(contract.tenantStatus(id)).toBe("active");
    deletion.requestDeletion(id, { now });
    expect(deletion.cancelDeletion(id, { now: new Date(now.getTime() + 31 * DAY) })).toBe(false);
    expect(contract.tenantStatus(id)).toBe("deletion-pending");
  });
});

describe("D101 — purge (revision 4 order), lease refusal, crash rerun, re-join (revision 3)", () => {
  it("not due inside 30 days; a LEASE in flight defers it (dir intact); then: drop → forget → dir gone → prefix → purged with a receipt", async () => {
    const [code] = mint(1);
    const now = new Date();
    const id = tenants.joinTenant({ iss: ISS, sub: "purge-1", inviteCode: code }).tenant;
    const dir = t.port.dirs(id).dir;
    calls.dirs.set(id, dir);
    fs.mkdirSync(path.join(dir, "attachments"), { recursive: true });
    fs.writeFileSync(path.join(dir, "attachments", "a.png"), Buffer.alloc(1234));
    deletion.requestDeletion(id, { now });
    expect((await contract.purgeDueTenants(new Date(now.getTime() + 29 * DAY))).filter((o) => o.tenant === id)).toEqual([]);

    const due = new Date(now.getTime() + 31 * DAY);
    t.port.resolve(id);
    const deferred = await t.port.lease(id, () => deletion.purgeTenant(id, due));
    expect(deferred).toEqual({ tenant: id, result: "deferred" });
    expect(fs.existsSync(dir)).toBe(true);
    expect(contract.tenantStatus(id)).toBe("deletion-pending");

    calls.log.length = 0;
    const out = await contract.purgeDueTenants(due);
    expect(out).toContainEqual({ tenant: id, result: "purged" });
    // Revision 4's order: replication dropped → forget → (receipt, dir deleted) → prefix deleted.
    expect(calls.log.filter((l) => l.endsWith(id))).toEqual([`drop:${id}`, `forgetTenantKek:${id}`, `prefix:${id}`, `dir-at-prefix:gone:${id}`]);
    expect(fs.existsSync(dir)).toBe(false);
    const receipt = deletion.purgeReceipt(id)!;
    expect(receipt.files).toBeGreaterThanOrEqual(2); // the journal + the attachment
    expect(receipt.bytes).toBeGreaterThan(1234);
    expect(receipt.replicaObjects).toBe(3);
    expect(receipt.purgedAt).toBe(due.toISOString());
    expect(contract.tenantStatus(id)).toBe("purged");
    const c = db.controlDb();
    // The store's answer is about the sub (W3a fix round): the entitlements row survives the purge.
    expect(c.prepare("SELECT count(*) AS n FROM entitlements WHERE tenant_id = ?").get(id)).toEqual({ n: 1 });
    const plog = c.prepare("SELECT ip, detail FROM access_log WHERE tenant_id = ? AND kind = 'purge'").get(id) as { ip: string | null; detail: string };
    expect(plog.ip).toBeNull();
    expect(JSON.parse(plog.detail).files).toBe(receipt.files);
    expect(tenants.tenantReach("purged")).toMatchObject({ journal: false, export: false, rejoinNeedsInvite: true });
  });

  it("a crash after the dir is deleted: the rerun keeps the FIRST counts (never 0) and accumulates replica objects", async () => {
    const [code] = mint(1);
    const now = new Date();
    const id = tenants.joinTenant({ iss: ISS, sub: "purge-crash", inviteCode: code }).tenant;
    deletion.requestDeletion(id, { now });
    const due = new Date(now.getTime() + 31 * DAY);
    calls.replicaFailOnce.add(id);
    const first = (await contract.purgeDueTenants(due)).find((o) => o.tenant === id);
    expect(first?.result).toBe("error");
    const mid = deletion.purgeReceipt(id)!;
    expect(mid.files).toBeGreaterThanOrEqual(1);
    expect(mid.bytes).toBeGreaterThan(0);
    expect(mid.purgedAt).toBeNull();
    expect(fs.existsSync(t.port.dirs(id).dir)).toBe(false);
    expect(contract.tenantStatus(id)).toBe("deletion-pending");
    const second = (await contract.purgeDueTenants(due)).find((o) => o.tenant === id);
    expect(second?.result).toBe("purged");
    const fin = deletion.purgeReceipt(id)!;
    expect({ files: fin.files, bytes: fin.bytes }).toEqual({ files: mid.files, bytes: mid.bytes });
    expect(fin.replicaObjects).toBe(3);
  });

  // The KEK half of "forgotten" is NOT asserted here: @/lib/platform/primers is a recording mock in this file, so only
  // the call ORDER is pinned (the first purge case). Its BEHAVIOUR (DEK unprimed, the old secret unreadable after a
  // re-join) is proven by tests/seams-v50-w3a.test.ts S1 and tests/kek-oci-vault.test.ts "forgetTenantKek drops …".
  it("purge → the same sub re-joins: invite required, empty memos, a NEW empty book, the trial stamp kept (once per sub)", async () => {
    const memo = await import("@/lib/platform/storage/tenant-memo");
    const store = memo.tenantStore(() => ({ marker: "old-book" }));
    const [code, code2] = mint(2);
    const now = new Date();
    const id = tenants.joinTenant({ iss: ISS, sub: "rejoin", inviteCode: code }).tenant;
    tenants.startWebTrialIfUnset(id, now);
    const stamp = rowOf(id).pro_trial_started_at;
    const { runWithTenant } = await import("@/lib/platform/storage/tenant-context");
    await runWithTenant(id, async () => {
      memo.tenantState("w3a-control-test", () => ({ marker: "old-book" }));
      store.get();
      const { db: book, schema } = await import("@/lib/db");
      book.update(schema.accounts).set({ name: "OLD-BOOK" }).run();
    });
    expect(memo.tenantTable("w3a-control-test").has(id)).toBe(true);
    expect(store.table.has(id)).toBe(true);
    deletion.requestDeletion(id, { now });
    calls.log.length = 0;
    expect((await deletion.purgeTenant(id, new Date(now.getTime() + 31 * DAY))).result).toBe("purged");
    expect(memo.tenantTable("w3a-control-test").has(id)).toBe(false);
    expect(store.table.has(id)).toBe(false);

    expect(tenants.joinTenant({ iss: ISS, sub: "rejoin" })).toEqual({ outcome: "invite-required", tenant: id });
    const back = tenants.joinTenant({ iss: ISS, sub: "rejoin", inviteCode: code2 });
    expect(back).toEqual({ outcome: "rejoined", tenant: id }); // deterministic id: the SAME tenant id
    expect(contract.tenantStatus(id)).toBe("active");
    expect(rowOf(id).pro_trial_started_at).toBe(stamp);
    const names = await runWithTenant(id, async () => {
      const { db: book, schema } = await import("@/lib/db");
      return book.select({ n: schema.accounts.name }).from(schema.accounts).all().map((r) => r.n);
    });
    expect(names).not.toContain("OLD-BOOK");

    // A SECOND deletion of the re-joined book counts the NEW book: the old, finished receipt is never reused.
    const first = deletion.purgeReceipt(id)!;
    const later = new Date(now.getTime() + 40 * DAY);
    const dir = t.port.dirs(id).dir;
    fs.mkdirSync(path.join(dir, "attachments"), { recursive: true });
    fs.writeFileSync(path.join(dir, "attachments", "big.bin"), Buffer.alloc(50_000));
    deletion.requestDeletion(id, { now: later });
    expect((await deletion.purgeTenant(id, new Date(later.getTime() + 31 * DAY))).result).toBe("purged");
    const second = deletion.purgeReceipt(id)!;
    expect(second.requestedAt).toBe(later.toISOString());
    expect(second.bytes).toBeGreaterThan(first.bytes + 49_000);
    expect(second.replicaObjects).toBe(3); // this purge's objects only, not 3 + 3
  });

  it("FORGET_STEPS is the one static list: storage first (the only step that may refuse), then rate cards, memos, KEK", async () => {
    const { FORGET_STEPS } = await import("@/lib/platform/forget");
    expect(FORGET_STEPS.map((s) => s.name.split(" ")[0])).toEqual(["storage", "rate-card", "tenant-memo", "KEK"]);
  });

  it("a refund seen before the purge still turns Pro off after a re-join with a BETA invite (rule 2 — the store's answer is about the sub)", async () => {
    const [code, code2] = mint(2, { betaProUntil: "2099-12-31" });
    const now = new Date();
    const id = tenants.joinTenant({ iss: ISS, sub: "refund-rejoin", inviteCode: code }).tenant;
    const revoked = { v: 1, sub: "refund-rejoin", asOf: now.toISOString(), products: [{ product: "vyuha-web", tier: "pro", state: "revoked", expiresAt: null, orderId: "o-1" }] };
    db.controlDb().prepare("UPDATE entitlements SET doc_json = ?, fetched_at = ? WHERE tenant_id = ?").run(JSON.stringify(revoked), now.toISOString(), id);
    const { storeSource } = await import("@/lib/platform/entitlement/store");
    const { runWithTenant } = await import("@/lib/platform/storage/tenant-context");
    expect((await runWithTenant(id, () => storeSource.current())).pro).toBe(false);
    deletion.requestDeletion(id, { now });
    expect((await deletion.purgeTenant(id, new Date(now.getTime() + 31 * DAY))).result).toBe("purged");
    expect(tenants.joinTenant({ iss: ISS, sub: "refund-rejoin", inviteCode: code2 }).outcome).toBe("rejoined");
    const after = await runWithTenant(id, () => storeSource.current());
    expect({ pro: after.pro, state: after.state }).toEqual({ pro: false, state: "expired-key" });
  });

  it("a provision that fails AFTER the join commits is healed by the next sign-in (the known branch provisions the book)", () => {
    const [code] = mint(1);
    const bookOf = (id: string) => fs.existsSync(path.join(t.port.dirs(id as never).dir, "vyuha.sqlite"));
    const spy = vi.spyOn(t.port, "provision").mockImplementationOnce(() => {
      throw new Error("disk full (simulated)");
    });
    try {
      expect(() => tenants.joinTenant({ iss: ISS, sub: "heal-1", inviteCode: code })).toThrow(/disk full/);
    } finally {
      spy.mockRestore();
    }
    const id = tenants.tenantIdFor(ISS, "heal-1");
    expect({ status: tenants.tenantStatus(id), book: bookOf(id) }).toEqual({ status: "active", book: false });
    expect(tenants.joinTenant({ iss: ISS, sub: "heal-1" })).toEqual({ outcome: "known", tenant: id });
    expect(bookOf(id)).toBe(true);
  });

  it("both control loops check shouldStop before EACH tenant (the tick's stop() / step deadline): the rest stay due", async () => {
    const [c1, c2] = mint(2);
    const now = new Date();
    for (const [sub, code] of [["stop-1", c1], ["stop-2", c2]] as const) {
      deletion.requestDeletion(tenants.joinTenant({ iss: ISS, sub, inviteCode: code }).tenant, { now });
    }
    const due = new Date(now.getTime() + 31 * DAY);
    const pending = () =>
      (db.controlDb().prepare("SELECT count(*) AS n FROM tenants WHERE status = 'deletion-pending' AND purge_after <= ?").get(due.toISOString()) as { n: number }).n;
    const before = pending();
    expect(before).toBeGreaterThanOrEqual(2);
    expect(await contract.purgeDueTenants(due, { shouldStop: () => true })).toEqual([]);
    let checks = 0;
    expect(await contract.purgeDueTenants(due, { shouldStop: () => checks++ >= 1 })).toHaveLength(1);
    expect(pending()).toBe(before - 1);

    const saved = process.env.VYUHA_STORE_SERVICE_TOKEN;
    delete process.env.VYUHA_STORE_SERVICE_TOKEN; // each refresh fails fast, before any fetch
    try {
      const far = new Date(now.getTime() + 400 * DAY);
      expect(await contract.refreshDueEntitlements(far, { shouldStop: () => true })).toBe(0);
      let n = 0;
      expect(await contract.refreshDueEntitlements(far, { shouldStop: () => n++ >= 2 })).toBe(2);
    } finally {
      if (saved !== undefined) process.env.VYUHA_STORE_SERVICE_TOKEN = saved;
    }
  });
});

describe("access log (CERT-In 180 days; owner R2 Q2: full IP only in the sign-in / export / deletion log)", () => {
  it("prune removes rows older than 180 days; an IP is kept only for sign-in / export / deletion kinds", () => {
    const now = new Date();
    const c = db.controlDb();
    tenants.logAccess("sign-in", { ip: "198.51.100.1", now: new Date(now.getTime() - 181 * DAY) });
    tenants.logAccess("export", { ip: "198.51.100.2", now: new Date(now.getTime() - 179 * DAY) });
    tenants.logAccess("entitlement-refresh", { ip: "198.51.100.3", now });
    tenants.logAccess("admin", { ip: "198.51.100.4", now });
    const before = (c.prepare("SELECT count(*) AS n FROM access_log").get() as { n: number }).n;
    expect(contract.pruneAccessLog(now)).toBe(1);
    expect((c.prepare("SELECT count(*) AS n FROM access_log").get() as { n: number }).n).toBe(before - 1);
    const ips = c.prepare("SELECT kind, ip FROM access_log WHERE ip LIKE '198.51.100.%'").all() as { kind: string; ip: string }[];
    expect(ips).toEqual([{ kind: "export", ip: "198.51.100.2" }]);
  });
});
