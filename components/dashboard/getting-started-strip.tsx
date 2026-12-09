"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { useStoredValue, writeStored } from "@/components/layout/use-stored-value";
import { toast } from "@/components/ui/toaster";
import { inr } from "@/lib/format";
import {
  BACKUP_TAKEN_KEY,
  GETTING_STARTED_DISMISSED_KEY,
  deriveGettingStarted,
  markerJson,
  parseMarker,
  type GettingStartedServerFacts,
} from "@/lib/domain/getting-started";
import {
  addBackLine, behaviourScopeLine, needsTradesLine, FIRST_READ_BEHAVIOUR_COPY, FIRST_READ_COPY,
  type BehaviourScope, type FirstReadBehaviour,
} from "@/lib/domain/first-read";
import { GradeBadge } from "@/components/edge-clinic/clinic-copy";
import type { FirstReadView } from "@/lib/queries/first-read";

/**
 * v4.9.0 W1 B-FIRST (UX-02/04, W1-REVISE (d)): the dashboard shows ONE of three
 * things, picked in app/page.tsx — this strip (no trades yet), the First read
 * card (trades, not yet acknowledged), or the header pill (acknowledged). The
 * pill reads the same `deriveGettingStarted` as the strip and is gone when every
 * step is done or the strip was dismissed (`vyuha-getting-started-dismissed`).
 */
export function GettingStartedPill({ facts }: { facts: GettingStartedServerFacts }) {
  const backup = parseMarker(useStoredValue(BACKUP_TAKEN_KEY));
  const dismissed = parseMarker(useStoredValue(GETTING_STARTED_DISMISSED_KEY));
  const view = deriveGettingStarted({ ...facts, backupTaken: backup != null });
  if (view.allDone || dismissed) return null;
  const next = view.steps.find((s) => !s.done);
  return (
    <span data-testid="getting-started-pill" className="inline-flex items-center rounded-full border border-primary/40 text-xs">
      <Link
        href={next?.href ?? "/"}
        title={next ? `Next: ${next.title} — ${next.hint}` : undefined}
        className="rounded-l-full py-0.5 pl-2.5 pr-1.5 hover:bg-card-hover"
      >
        Getting started · {view.doneCount} of {view.steps.length}
      </Link>
      <button
        type="button"
        aria-label="Dismiss getting started"
        onClick={() => writeStored(GETTING_STARTED_DISMISSED_KEY, markerJson(new Date().toISOString()))}
        className="rounded-r-full py-0.5 pl-1 pr-2 text-muted-foreground hover:bg-card-hover hover:text-foreground"
      >
        <X className="size-3" aria-hidden />
      </button>
    </span>
  );
}

/**
 * The First read (UX-04): the realised P&L by TAX HEAD for the newest FY with
 * rows — the same figures /reports/tax prints (lib/queries/first-read.ts reads
 * them live; nothing is stored). "Got it" stamps `first_read_seen_at` through
 * the route handler (never a server action) and refreshes.
 */
export function FirstReadCard({ view }: { view: Exclude<FirstReadView, { kind: "none" }> }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  async function gotIt() {
    setPending(true);
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "first-read-seen" }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "Could not save.");
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
      setPending(false);
    }
  }
  const pnl = (v: number) => (v > 0 ? "text-profit" : v < 0 ? "text-loss" : "text-muted-foreground");
  return (
    <section aria-label={FIRST_READ_COPY.title} data-testid="first-read" className="rounded-lg border border-border bg-card/60 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          {FIRST_READ_COPY.title}
          {view.kind === "read" && <span className="font-normal text-muted-foreground"> · FY {view.read.fy} · {view.read.trades} realised</span>}
        </h2>
        <button
          type="button"
          disabled={pending}
          onClick={gotIt}
          className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-card-hover disabled:opacity-60"
        >
          {FIRST_READ_COPY.gotIt}
        </button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{view.scopeLine}</p>
      {view.kind === "choose-person" ? (
        <p className="mt-2 text-sm">
          {FIRST_READ_COPY.choosePerson}{" "}
          <Link href="/reports/tax" className="text-accent underline-offset-2 hover:underline">{FIRST_READ_COPY.taxLink}</Link>
        </p>
      ) : (
        <>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
            <div><dt className="text-xs text-muted-foreground">Gross</dt><dd className={`num ${pnl(view.read.gross)}`}>{inr(view.read.gross)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Charges</dt><dd className="num">{inr(view.read.charges)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Net realised</dt><dd className={`num ${pnl(view.read.net)}`}>{inr(view.read.net)}</dd></div>
          </dl>
          {view.read.heads.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {view.read.heads.map((h) => (
                <li key={h.key}><span className="text-muted-foreground">{h.label}</span> <span className={`num ${pnl(h.amount)}`}>{inr(h.amount)}</span></li>
              ))}
            </ul>
          )}
          {addBackLine(view.read, inr) && <p className="mt-2 text-xs text-muted-foreground">{addBackLine(view.read, inr)}</p>}
          {view.behaviour && <FirstReadBehaviourLine behaviour={view.behaviour} scope={view.behaviourScope} />}
          <p className="mt-2 text-xs text-muted-foreground">
            {FIRST_READ_COPY.footer}{" "}
            <Link href="/reports/tax" className="text-accent underline-offset-2 hover:underline">{FIRST_READ_COPY.taxLink}</Link>
          </p>
        </>
      )}
    </section>
  );
}

/**
 * v4.9.0 W2 UX-02 — the First read's ONE behaviour sentence (Pro; absent from
 * the free payload). The Clinic's own graded reading, rendered as given with
 * its grade badge as the evidence chip; the scope line names the VIEW it read.
 */
export function FirstReadBehaviourLine({ behaviour, scope }: { behaviour: FirstReadBehaviour; scope: BehaviourScope }) {
  return (
    <div className="mt-3 border-t border-border/60 pt-2 text-sm" data-testid="first-read-behaviour">
      {behaviour.kind === "finding" ? (
        <div className="flex flex-wrap items-center gap-2">
          <GradeBadge grade={behaviour.grade} />
          <span>{behaviour.headline}</span>
        </div>
      ) : behaviour.kind === "needs-trades" ? (
        <div className="flex flex-wrap items-center gap-2">
          <GradeBadge grade={behaviour.grade} />
          <span>{needsTradesLine(behaviour.tradesStillNeeded)}</span>
        </div>
      ) : (
        <p className="text-muted-foreground">{FIRST_READ_BEHAVIOUR_COPY.notComputed}</p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        {behaviour.kind === "finding" && <>{behaviour.provenanceLine} · </>}
        {behaviourScopeLine(scope)}{" "}
        <Link href="/reports/edge-clinic" className="text-accent underline-offset-2 hover:underline">{FIRST_READ_BEHAVIOUR_COPY.clinicLink}</Link>
      </p>
    </div>
  );
}

/**
 * The dashboard's getting-started strip (v4.6.0 W4, row 9.5): six first steps
 * since v4.9.0 B-2 (GETTING_STARTED_STEPS),
 * each ticked from data the app already holds (lib/queries/getting-started.ts,
 * computed on the server and passed in) plus the one fact only this browser
 * knows — a backup downloaded on this machine. Every undone step links to its
 * screen. Gone once all are done, or once dismissed.
 *
 * HYDRATION: `useStoredValue` is null on the server and during hydration, so
 * the strip server-renders and a stored dismissal (or backup) lands right
 * after — the documented pattern (components/layout/use-stored-value.ts).
 */
export function GettingStartedStrip({ facts }: { facts: GettingStartedServerFacts }) {
  const backup = parseMarker(useStoredValue(BACKUP_TAKEN_KEY));
  const dismissed = parseMarker(useStoredValue(GETTING_STARTED_DISMISSED_KEY));
  const view = deriveGettingStarted({ ...facts, backupTaken: backup != null });
  if (view.allDone || dismissed) return null;

  return (
    <section
      aria-label="Getting started"
      data-testid="getting-started-strip"
      className="rounded-lg border border-border bg-card/60 px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          Getting started <span className="font-normal text-muted-foreground">· {view.doneCount} of {view.steps.length} done</span>
        </h2>
        <button
          type="button"
          onClick={() => writeStored(GETTING_STARTED_DISMISSED_KEY, markerJson(new Date().toISOString()))}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-card-hover hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden /> Dismiss
        </button>
      </div>
      <ol className="mt-2 flex flex-wrap gap-2">
        {view.steps.map((s) => {
          const chip = (
            <>
              <span
                className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full border ${
                  s.done ? "border-profit bg-profit/20 text-profit" : "border-border"
                }`}
                aria-hidden
              >
                {s.done && <Check className="size-3" />}
              </span>
              <span>{s.title}</span>
              <span className="sr-only">{s.done ? "(done)" : "(not done yet)"}</span>
            </>
          );
          return (
            <li key={s.id}>
              {s.done ? (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-sm text-muted-foreground">
                  {chip}
                </span>
              ) : (
                <Link
                  href={s.href}
                  title={s.hint}
                  className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 px-2.5 py-1 text-sm hover:bg-card-hover"
                >
                  {chip}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
      {!view.steps.find((s) => s.id === "backup")?.done && (
        <p className="mt-2 text-xs text-muted-foreground">A backup is counted on this machine only — the journal itself records none.</p>
      )}
    </section>
  );
}
