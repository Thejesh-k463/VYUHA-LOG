"use client";

import * as React from "react";
import { inr } from "@/lib/format";

/** Leading sign + rupee symbol of an already-formatted money string. `inr()`
 *  emits "₹39,701.00" and "-₹39,701.00"; `inrCompact()` emits "-₹39.7K". */
const CURRENCY_PREFIX = /^([+\-−–]?\s?₹)/;

/** v3 §2.2: the currency sign renders smaller and muted so the MAGNITUDE reads
 *  first — `<span style="font-size:.6em">-₹</span>39,701`. This only wraps the
 *  leading sign/symbol; the digits are passed through byte-for-byte, so no
 *  formatting decision moves out of `lib/format.ts`. Non-string values (a
 *  caller-composed ReactNode) are left completely alone. Lives HERE, not in
 *  kpi-card, because both components need it and kpi-card imports CountUp —
 *  the other direction would be a module cycle. */
export function quietCurrency(value: React.ReactNode): React.ReactNode {
  if (typeof value !== "string") return value;
  const m = CURRENCY_PREFIX.exec(value);
  if (!m) return value;
  return (
    <>
      <span className="text-[0.6em] font-normal text-muted-foreground">{m[1]}</span>
      {value.slice(m[1].length)}
    </>
  );
}

/**
 * A KPI figure. v4.9.0 C1 (owner, DECISIONS 2026-12-09): the count-up is
 * RETIRED — for 700 ms it displayed figures that never existed (Net P&L passed
 * through −₹12,000 on its way to −₹39,701). The first paint is the final
 * figure; a value that CHANGES while mounted gets the neutral 180 ms settle
 * (`animate-settle`, opacity only — no red/green flash). The name and props are
 * kept so call sites need no edit.
 *
 * No effect, no animation frame, no setState: `first` is the value this
 * instance mounted with, and the span is keyed on the value, so each new value
 * remounts it and replays the CSS animation exactly once. Reduced motion (the
 * OS query or the in-app setting) is the globals.css catch-all's job.
 */
export function CountUp({
  value,
  decimals = 0,
  format = "inr",
  suffix = "",
}: {
  value: number;
  decimals?: number;
  /** "inr" | "plain", or any formatter from lib/format (inrCompact, pct, …). */
  format?: "inr" | "plain" | ((n: number) => string);
  suffix?: string;
}) {
  const [first] = React.useState(value);

  const text =
    typeof format === "function"
      ? format(value)
      : format === "inr"
        ? inr(value, { decimals })
        : `${value.toFixed(decimals)}${suffix}`;
  // The v3 KPI rule — currency sign smaller and muted so the magnitude reads
  // first — happens HERE because these values arrive as a component, and
  // KpiCard can only split a string it was handed. Net P&L and Total charges
  // are the biggest numbers on the dashboard, so skipping it would miss
  // precisely the values the rule exists for. quietCurrency is a no-op on
  // strings without a leading ₹, so custom formatters get it unconditionally.
  return (
    <span key={value} className={value !== first ? "animate-settle" : undefined}>
      {format === "plain" ? text : quietCurrency(text)}
    </span>
  );
}
