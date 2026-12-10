import Link from "next/link";
import { Sparkles } from "lucide-react";
import { BuyDialog } from "@/components/system/buy-dialog";

/**
 * v4.9.0 C6 (owner, DECISIONS 2026-12-09): ONE trial banner — a single 32 px
 * band, one line, the same face on every Pro route. It replaced four
 * placements that each looked different (a padded box above the header, one
 * inside a tab body, one stacked with other banners, one between cards).
 *
 * Presentational only: ProGate (a server component) reads the entitlement and
 * passes the figures in, so this never reads a licence itself. The journal is
 * never gated (invariant 7) — the band says so in its own words.
 */
export function TrialBanner({
  daysLeft,
  expiredKeyNote,
  line,
}: {
  daysLeft: number;
  /** "Your <SKU> key expired <date>." when an expired annual key fell back to the trial. */
  expiredKeyNote?: string | null;
  /**
   * v4.9.0 W1 B-FIRST: the headline from `trialLine(ent)` (lib/license.ts) — the
   * ONE wording for "N days left" and for a trial that has not started yet
   * ("Your 7-day Pro trial starts at your first trade — imported or entered."). Absent → the
   * countdown sentence, as before.
   */
  line?: string | null;
}) {
  return (
    <div
      role="status"
      data-testid="trial-banner"
      className="flex h-8 min-w-0 items-center gap-2 overflow-hidden rounded-md border border-accent/30 bg-accent/5 px-3 text-xs print:hidden"
    >
      <Sparkles className="size-3.5 shrink-0 text-accent" aria-hidden />
      <span className="min-w-0 truncate">
        <span className="font-medium text-foreground">
          {line ?? `Pro trial — ${daysLeft} day${daysLeft === 1 ? "" : "s"} left.`}
        </span>{" "}
        {expiredKeyNote ? <>{expiredKeyNote} </> : null}
        <span className="text-muted-foreground">Everything stays unlocked while you evaluate.</span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        <BuyDialog trigger={<button type="button" className="text-accent underline-offset-2 hover:underline">Get Vyuha Pro</button>} />
        <span aria-hidden className="text-muted-foreground">·</span>
        <Link href="/settings" className="text-accent underline-offset-2 hover:underline">Activate a key</Link>
      </span>
    </div>
  );
}
