/**
 * v5.0 W3a (D-CONTROL) — invite-only beta (owner: "Invite-only, ~50, free Pro (Recommended)").
 *
 * Owner 2026-12-11, R2 Q3: "App invite codes (Recommended)" — each invite code carries its free-Pro end
 * date in the web app's control plane; the store only signs people in and reports purchases.
 *
 * Codes are minted on the VM by scripts/web-invite.mjs, printed ONCE and stored as sha256 only. The
 * normalisation + hash below is restated in that script (a .mjs cannot import TypeScript);
 * tests/control-plane.test.ts pins the two equal.
 */
import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type { TenantId } from "@/lib/platform/storage/port";
import { controlDb, iso } from "./db";

/** Upper-case, separators and spaces dropped: "vyi-abcd efgh" and "VYIABCDEFGH" are one code. */
export function normaliseInviteCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function inviteCodeSha256(code: string): string {
  return createHash("sha256").update(normaliseInviteCode(code)).digest("hex");
}

/**
 * Single use, unexpired: the guarded UPDATE is the whole decision, so two racing redemptions of one code
 * cannot both win. Returns the invite id, or null. Runs on the given connection (inside the caller's
 * transaction when there is one).
 */
export function redeemInviteIn(db: Database.Database, code: string, t: TenantId, now: Date): number | null {
  const hash = inviteCodeSha256(code);
  const r = db
    .prepare(
      `UPDATE invites SET redeemed_by = ?, redeemed_at = ?
         WHERE code_sha256 = ? AND redeemed_at IS NULL AND expires_at > ?`,
    )
    .run(t, iso(now), hash, iso(now));
  if (r.changes !== 1) return null;
  return (db.prepare("SELECT id FROM invites WHERE code_sha256 = ?").get(hash) as { id: number }).id;
}

/** Redeem `code` for an EXISTING tenant row (the sign-in path uses `joinTenant`, which redeems inside its own transaction). */
export function redeemInvite(code: string, t: TenantId, now: Date = new Date()): number | null {
  const db = controlDb();
  return db.transaction(() => {
    const id = redeemInviteIn(db, code, t, now);
    if (id !== null) db.prepare("UPDATE tenants SET invite_id = ? WHERE tenant_id = ?").run(id, t);
    return id;
  })();
}
