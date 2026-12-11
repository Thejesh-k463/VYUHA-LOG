// v5.0 W3a (D-CONTROL) — mint beta invite codes into the web control plane. The OWNER runs it on the VM.
//
// Owner 2026-12-11, R2 Q3: "App invite codes (Recommended)" — each invite code carries its free-Pro end
// date in the web app's control plane; the store only signs people in and reports purchases.
//
//   node scripts/web-invite.mjs --count 10 --beta-pro-until 2027-03-31 [--expires-in-days 30]
//     VYUHA_CONTROL_DB   required — the migrated control-plane file (scripts/web-migrate-all.mjs migrates it)
//
// Prints each code ONCE; only sha256(normalised code) is stored (invites.code_sha256). A lost code is not
// recoverable — mint another. The normalisation + hash restate lib/platform/control/invites.ts
// (`normaliseInviteCode`, `inviteCodeSha256`); tests/control-plane.test.ts pins the two equal.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function normaliseInviteCode(code) {
  return String(code).toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function inviteCodeSha256(code) {
  return crypto.createHash("sha256").update(normaliseInviteCode(code)).digest("hex");
}

/** 20 base32 characters (100 bits) from the CSPRNG, shown as VYI-XXXXX-XXXXX-XXXXX-XXXXX. */
export function newInviteCode(random = crypto.randomBytes) {
  const bytes = random(20);
  let s = "";
  for (const b of bytes) s += B32[b & 31];
  return `VYI-${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}-${s.slice(15, 20)}`;
}

/** Inserts `count` invites on an open better-sqlite3 connection; returns the plaintext codes (never stored). */
export function mintInvites(sqlite, { count, betaProUntil, expiresInDays = 30, now = new Date() }) {
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error("--count must be an integer 1..500");
  if (betaProUntil != null && !/^\d{4}-\d{2}-\d{2}$/.test(betaProUntil)) throw new Error("--beta-pro-until must be YYYY-MM-DD");
  if (!Number.isInteger(expiresInDays) || expiresInDays < 1) throw new Error("--expires-in-days must be a positive integer");
  const expiresAt = new Date(now.getTime() + expiresInDays * 86_400_000).toISOString();
  const insert = sqlite.prepare("INSERT INTO invites (code_sha256, created_at, expires_at, beta_pro_until) VALUES (?, ?, ?, ?)");
  const codes = [];
  sqlite.transaction(() => {
    for (let i = 0; i < count; i++) {
      const code = newInviteCode();
      insert.run(inviteCodeSha256(code), now.toISOString(), expiresAt, betaProUntil ?? null);
      codes.push(code);
    }
  })();
  return { codes, expiresAt };
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

const realOrNull = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};
const invoked =
  !!process.argv[1] && realOrNull(path.resolve(process.argv[1])) === realOrNull(fileURLToPath(import.meta.url));
if (invoked) {
  const file = process.env.VYUHA_CONTROL_DB;
  if (!file || !fs.existsSync(file)) {
    console.error("VYUHA_CONTROL_DB must name the migrated control-plane file (run scripts/web-migrate-all.mjs first).");
    process.exit(1);
  }
  const { default: Database } = await import("better-sqlite3");
  const sqlite = new Database(file, { fileMustExist: true });
  try {
    sqlite.pragma("busy_timeout = 10000");
    const { codes, expiresAt } = mintInvites(sqlite, {
      count: Number(arg("--count") ?? "1"),
      betaProUntil: arg("--beta-pro-until"),
      expiresInDays: Number(arg("--expires-in-days") ?? "30"),
    });
    console.log(`${codes.length} invite code(s), redeemable until ${expiresAt}. Shown ONCE — copy them now:`);
    for (const c of codes) console.log(c);
  } finally {
    sqlite.close();
  }
}
