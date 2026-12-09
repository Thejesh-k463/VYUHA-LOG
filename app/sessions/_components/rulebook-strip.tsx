import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { RULEBOOK_SOURCES, type RulebookLine, type RulebookStatus } from "@/lib/analytics/rulebook-today";
import type { RulebookResult } from "@/lib/queries/rulebook";

/**
 * TODAY'S RULEBOOK strip (v4.9.0 W3 FE-11) — a server component, shared by
 * /sessions and /live. Every line names its source; an empty plan prints no
 * adherence figure; there are no streaks or day counts (ruling B9); not
 * Pro-gated — a trader's own rules are the core journal (invariant 7).
 */
const STATUS: Record<RulebookStatus, { word: string; variant: "secondary" | "warning" | "loss" }> = {
  within: { word: "within", variant: "secondary" },
  near: { word: "near", variant: "warning" },
  reached: { word: "reached", variant: "loss" },
  set: { word: "set", variant: "secondary" },
};

function Line({ l }: { l: RulebookLine }) {
  const s = STATUS[l.status];
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 text-xs">
      <span className="font-medium">{l.label}</span>
      <span className="tabular-nums text-muted-foreground">{l.limit}</span>
      {l.now && <span className="tabular-nums">· {l.now}</span>}
      <Badge variant={s.variant} size="xs">{s.word}</Badge>
    </li>
  );
}

export function RulebookStrip({ result }: { result: RulebookResult }) {
  if (result.kind === "all-view") {
    return (
      <section aria-label="Today's rulebook" className="rounded-md border border-rule px-4 py-3 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Today&apos;s rulebook</span> — per account: choose an account to see the rules set for it today.
      </section>
    );
  }
  const r = result.rulebook;
  const plan = r.lines.filter((l) => l.source === "plan");
  const risk = r.lines.filter((l) => l.source === "risk");
  return (
    <section aria-label="Today's rulebook" className="space-y-2 rounded-md border border-rule px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">Today&apos;s rulebook · {r.today}</span>
        {r.hasPlan && (r.planMeasurable
          ? <span className="text-xs text-muted-foreground">plan kept so far: <b className="tabular-nums text-foreground">{r.adherencePct}%</b></span>
          : <span className="text-xs text-muted-foreground">today&apos;s plan states nothing measurable — no adherence figure</span>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">{RULEBOOK_SOURCES.plan}</p>
          {!r.hasPlan
            ? <p className="text-xs text-muted-foreground">No plan written for today. <Link className="underline" href="/sessions">Write one</Link></p>
            : plan.length === 0
              ? <p className="text-xs text-muted-foreground">No measurable rule in today&apos;s plan.</p>
              : <ul className="space-y-1">{plan.map((l) => <Line key={l.key} l={l} />)}</ul>}
        </div>
        <div>
          <p className="mb-1 text-[0.6875rem] uppercase tracking-wide text-muted-foreground">{RULEBOOK_SOURCES.risk}</p>
          {risk.length === 0
            ? <p className="text-xs text-muted-foreground">No daily risk limit set. <Link className="underline" href="/settings">Set limits</Link></p>
            : <ul className="space-y-1">{risk.map((l) => <Line key={l.key} l={l} />)}</ul>}
        </div>
      </div>
    </section>
  );
}
