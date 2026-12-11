/**
 * v5.0 W1 (B-PORT) — the web edition's per-tenant handle LRU (design R1 §1.1).
 *
 * Pure bookkeeping: it never opens or closes a file itself — the adapter passes `close` in.
 * Entries live in a Map in insertion order; a `get` re-inserts (touch), so iteration order is
 * least-recently-used first. Eviction candidates: no lease AND idle for longer than the grace.
 * A busy handle is NEVER closed: if no candidate exists the cache runs over its soft cap and
 * says so once.
 *
 * Why closing an idle handle is safe: every better-sqlite3 call and drizzle transaction is
 * synchronous, so no eviction runs mid-statement; cross-await users hold a lease; server-component
 * renders (no end hook) are covered by the idle grace.
 */
import type { TenantHandle, TenantId } from "./port";
interface Entry {
  handle: TenantHandle;
  leases: number;
  lastUsed: number;
}

export interface HandleCacheOptions {
  /** soft cap on open handles */
  cap: number;
  /** a handle used within this many ms is never evicted */
  idleGraceMs: number;
  now: () => number;
  close: (h: TenantHandle) => void;
  warn?: (msg: string) => void;
}

export class HandleCache {
  private readonly entries = new Map<TenantId, Entry>();
  private evictedCount = 0;
  private openedCount = 0;
  private warnedOverCap = false;

  constructor(private readonly opts: HandleCacheOptions) {}

  setClock(now: () => number): void {
    this.opts.now = now;
  }

  /** The cached handle (touched), or undefined. */
  get(t: TenantId): TenantHandle | undefined {
    const e = this.entries.get(t);
    if (!e) return undefined;
    e.lastUsed = this.opts.now();
    this.entries.delete(t);
    this.entries.set(t, e);
    return e.handle;
  }

  add(h: TenantHandle): void {
    this.entries.set(h.tenant, { handle: h, leases: 0, lastUsed: this.opts.now() });
    this.openedCount++;
  }

  acquire(t: TenantId): void {
    const e = this.entries.get(t);
    if (!e) throw new Error(`handle-cache: acquire on a tenant with no open handle`);
    e.leases++;
    e.lastUsed = this.opts.now();
  }

  release(t: TenantId): void {
    const e = this.entries.get(t);
    if (!e) return;
    e.leases = Math.max(0, e.leases - 1);
    e.lastUsed = this.opts.now();
  }

  /** Close least-recently-used idle handles (never `keep`) until the cache is within its cap. */
  evictOver(keep: TenantId): void {
    if (this.entries.size <= this.opts.cap) return;
    const now = this.opts.now();
    for (const [t, e] of this.entries) {
      if (this.entries.size <= this.opts.cap) break;
      if (t === keep || e.leases > 0 || now - e.lastUsed <= this.opts.idleGraceMs) continue;
      this.entries.delete(t);
      this.evictedCount++;
      try {
        this.opts.close(e.handle);
      } catch {
        /* already closed */
      }
    }
    if (this.entries.size > this.opts.cap && !this.warnedOverCap) {
      this.warnedOverCap = true;
      (this.opts.warn ?? console.warn)(
        `[vyuha] tenant handle cache over its cap (${this.entries.size} > ${this.opts.cap}): every handle is leased or recently used`,
      );
    }
  }

  /** v5.0 W3a (D101): drop ONE tenant — "leased" (nothing touched) while a lease holds it, else closed / absent. */
  forget(t: TenantId): "absent" | "leased" | "closed" {
    const e = this.entries.get(t);
    if (!e) return "absent";
    if (e.leases > 0) return "leased";
    this.entries.delete(t);
    try {
      this.opts.close(e.handle);
    } catch {
      /* already closed */
    }
    return "closed";
  }

  closeAll(): void {
    for (const e of this.entries.values()) {
      try {
        this.opts.close(e.handle);
      } catch {
        /* already closed */
      }
    }
    this.entries.clear();
  }

  stats(): { open: number; leased: number; evicted: number; opened: number } {
    let leased = 0;
    for (const e of this.entries.values()) if (e.leases > 0) leased++;
    return { open: this.entries.size, leased, evicted: this.evictedCount, opened: this.openedCount };
  }
}
