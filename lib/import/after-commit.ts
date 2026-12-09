import "server-only";
import { startTrialIfUnset } from "@/lib/queries/license";
import { runTicketMatcher } from "@/lib/queries/trade-tickets";

/**
 * v4.9.0 W1 (UX-03) — THE ONE post-commit seam every trade-creating path calls
 * AFTER its commit has returned, so `lib/import/commit.ts` stays untouched:
 *
 *   file import    app/api/import/route.ts        (commitParsedFile)
 *   broker pull    app/api/import/broker/route.ts (every broker + OpenAlgo)
 *   auto-pull      lib/jobs/auto-pull.ts
 *   manual entry   app/trades/actions.ts          (commitManualTrade, not a duplicate)
 *
 * A MANUAL ENTRY COUNTS as the first import (owner E6, decided W1): a user who
 * only types trades must still get one trial, not Pro forever or none.
 * Paths that create rows WITHOUT this seam (backup restore, Trash restore, the
 * seed) are covered by the backstop in `getEntitlement`.
 *
 * W2's Trade Ticket matcher registers here too (below): it needs no inserted
 * ids — it scans the account's open tickets against the whole book.
 *
 * NEVER THROWS. Every caller has already written the trades: a throw here
 * would answer "Import refused" (or ok:false) about rows that ARE saved and
 * invite a duplicate resubmit. A failed hook is logged and the import stands;
 * the entitlement backstop stamps the trial on the next read anyway.
 */
export interface AfterCommitEvent {
  /** The account written to, when the caller knows it (manual entry resolves its own). */
  accountId: number | null;
  source: "file-import" | "broker-pull" | "auto-pull" | "manual";
  /** Trades the commit ADDED. */
  added: number;
  /** Open lots the commit's auto-close consumed whole (a sell that only closed lots adds 0 trades). */
  closedWhole?: number;
}

/** Whether the event wrote anything to the book. Pure. */
export function wroteTrades(e: Pick<AfterCommitEvent, "added" | "closedWhole">): boolean {
  return e.added > 0 || (e.closedWhole ?? 0) > 0;
}

/** `now` defaults inside `startTrialIfUnset` (the clock is read in one place). */
export function afterCommit(e: AfterCommitEvent, now?: Date): void {
  if (!wroteTrades(e)) return;
  try {
    startTrialIfUnset(now);
  } catch (err) {
    console.error(`[after-commit] trial stamp failed (${e.source}); the entitlement backstop will retry`, err);
  }
  // v4.9.0 W2 FE-01: the Trade Ticket matcher. Account-wide and idempotent (a
  // null accountId — manual entry — scans every account's open tickets, each
  // matching only its own account's trades); reads no clock. Never throws.
  if (e.added > 0) {
    try {
      runTicketMatcher(e.accountId);
    } catch (err) {
      console.error(`[after-commit] ticket matcher failed (${e.source}); the next commit or the ticket list re-runs it`, err);
    }
  }
}
