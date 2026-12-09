// P0.3 — pure helper to diff before/after snapshots for the audit viewer.

export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

function eq(x: unknown, y: unknown): boolean {
  return JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
}

/**
 * Field-level diff between two snapshots. With `fields` given, only those keys are
 * compared (and in that order); otherwise the union of both objects' keys is used.
 */
export function diffFields(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  fields?: string[],
): FieldChange[] {
  const b = before ?? {};
  const a = after ?? {};
  const keys = fields ?? [...new Set([...Object.keys(b), ...Object.keys(a)])];
  const out: FieldChange[] = [];
  for (const k of keys) {
    if (!eq(b[k], a[k])) out.push({ field: k, from: b[k] ?? null, to: a[k] ?? null });
  }
  return out;
}

// ── v4.9.0 W2 B-TAX (TX-14) — explaining a CA packet's "changed since" ─────────
//
// The RECOMPUTED hashes decide whether a packet changed (lib/analytics/ca-packet.ts
// comparePacket). The audit log only EXPLAINS it, and it can explain only what
// it saw: audit_log has no account_id column, so an entry belongs to the person
// when its before/after snapshot names one of the person's accounts, or when it
// is a book-wide rate/setting change (no account on either side). A backup
// restore replaces the book wholesale — after one, the changes are NOT itemised,
// never guessed from whatever entries survive.

export interface AuditEntryLike {
  id: number;
  ts: string;
  entity: string;
  entityId: number | null;
  action: string;
  summary: string | null;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  source: string;
}

/** Book-wide entities whose change can move any person's tax figures. */
export const BOOK_WIDE_AUDIT_ENTITIES: ReadonlySet<string> = new Set(["charge_config", "settings"]);

export interface PacketExplanation {
  itemised: boolean;
  /** Why the entries are not itemised; null when they are. */
  reason: string | null;
  entries: AuditEntryLike[];
}

export const NOT_ITEMISED_AFTER_RESTORE = "A backup was restored after this packet was generated — the changes are not itemised.";

function accountOf(snap: Record<string, unknown> | null): number | null {
  const v = snap?.accountId ?? snap?.account_id;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * The audit entries recorded after the packet (`id > highWater`) that concern
 * the person. `currentMaxId` below the high-water mark means the log itself was
 * replaced (a restore of an older backup): not itemised.
 */
export function explainPacketChange(
  entries: readonly AuditEntryLike[],
  opts: {
    highWater: number | null;
    currentMaxId: number | null;
    accountIds: readonly number[];
    /**
     * Most trade snapshots project only the edited keys (lib/audit.ts) and name
     * no account, so the caller resolves the entity's CURRENT owner (a trade id
     * → trades.account_id). null = unknown, and an unknown owner is not listed.
     */
    accountOfEntity?: (entity: string, entityId: number | null) => number | null;
  },
): PacketExplanation {
  const hw = opts.highWater ?? 0;
  const after = entries.filter((e) => e.id > hw).sort((a, b) => a.id - b.id);
  const restored = (opts.currentMaxId ?? 0) < hw || after.some((e) => e.source === "backup");
  if (restored) return { itemised: false, reason: NOT_ITEMISED_AFTER_RESTORE, entries: [] };
  const mine = new Set(opts.accountIds);
  const relevant = after.filter((e) => {
    const b = accountOf(e.beforeJson);
    const a = accountOf(e.afterJson);
    if (b != null || a != null) return (b != null && mine.has(b)) || (a != null && mine.has(a));
    if (BOOK_WIDE_AUDIT_ENTITIES.has(e.entity)) return true;
    const owner = opts.accountOfEntity?.(e.entity, e.entityId) ?? null;
    return owner != null && mine.has(owner);
  });
  return { itemised: true, reason: null, entries: relevant };
}
