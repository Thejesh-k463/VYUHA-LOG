"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { inr } from "@/lib/format";
import type { TicketView } from "@/lib/queries/trade-tickets";

/**
 * v4.9.0 W2 (FE-01) — the Trade Ticket: a plan written down BEFORE the fill,
 * so "planned" can be PROVEN by timestamp rather than claimed.
 *
 * The levels come from the calculator above (one source; edit them there).
 * Saved tickets are immutable except thesis / grade / cancel — an editable
 * level would forge "planned". Writes: route handler + fetch + router.refresh()
 * (never a server action — AGENTS.md). Under All accounts the save is disabled.
 * The decision price is taken by the SERVER at save time (today's stored quote,
 * or "—"), never the typed entry.
 */

export interface TicketPrefill {
  symbol: string;
  side: "long" | "short";
  segment: string;
  exchange: string;
  entry: number | null;
  sl: number | null;
  target: number | null;
  qty: number | null;
  /** Rupees, only when the user typed a budget (null is not 0). */
  riskBudget: number | null;
  strike: number | null;
  optionType: string | null;
}

interface ListResponse {
  ok: boolean;
  today: string;
  allView: boolean;
  tickets: TicketView[];
}

const GRADES = [
  { id: "right", label: "Thesis right" },
  { id: "partly", label: "Partly" },
  { id: "wrong", label: "Thesis wrong" },
] as const;

/** How many tickets the list shows — the server sends them newest first. */
export const TICKET_WINDOW = 20;
/** Shown when the request itself fails (network, server down) — not a refusal. */
export const ACT_FAILED = "Could not reach the journal — nothing was confirmed. Try again.";

/** The window line, stated only when it actually hides tickets. */
export function ticketWindowLine(total: number): string | null {
  return total > TICKET_WINDOW ? `Showing the latest ${TICKET_WINDOW} of ${total}.` : null;
}

/** A grade note is saved with the ticket's EXISTING grade, so it needs one, and only a changed note is saved. */
export function noteSavable(grade: string | null, draft: string | undefined, saved: string | null): boolean {
  return grade != null && draft !== undefined && draft.trim() !== (saved ?? "").trim();
}

const fmtLevel = (v: number | null) => (v == null ? "—" : inr(v));

/** "2026-12-08 05:12:00" (UTC) → "10:42 IST, 8 Dec". */
function istStamp(utc: string | null): string {
  if (!utc) return "—";
  const d = new Date(`${utc.replace(" ", "T")}Z`);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short", hour12: false }) + " IST";
}

function chipFor(k: TicketView): { label: string; variant: "secondary" | "outline" | "profit" | "loss" | "warning" } {
  if (k.status === "cancelled") return { label: "Cancelled", variant: "outline" };
  if (k.status === "expired") return { label: "Expired", variant: "outline" };
  if (k.status === "waiting") return { label: "Waiting", variant: "secondary" };
  const v = k.trade?.verdict;
  if (v === "planned") return { label: "Planned", variant: "profit" };
  if (v === "unproven") return { label: "Timing unproven", variant: "warning" };
  if (v === "after") return { label: "Written after the fill", variant: "loss" };
  return { label: "Matched", variant: "secondary" };
}

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; message?: string }> {
  const res = await fetch("/api/tickets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return (await res.json().catch(() => ({ ok: false, message: `HTTP ${res.status}` }))) as { ok: boolean; message?: string };
}

export function TradeTicketPanel({ prefill }: { prefill: TicketPrefill }) {
  const router = useRouter();
  const [data, setData] = useState<ListResponse | null>(null);
  const [thesis, setThesis] = useState("");
  const [validThrough, setValidThrough] = useState("");
  const [expiry, setExpiry] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});

  const load = useCallback(() => fetch("/api/tickets").then((r) => r.json() as Promise<ListResponse>), []);
  // One-shot mount load (the async `then` idiom; nothing here syncs state from other state).
  useEffect(() => {
    let live = true;
    load().then((d) => { if (live) setData(d); }).catch(() => { if (live) setMessage("Could not load your tickets."); });
    return () => { live = false; };
  }, [load]);

  const fo = !prefill.segment.startsWith("eq_");
  const allView = data?.allView ?? false;
  const canSave = !busy && !allView && prefill.symbol.length > 0 && (!fo || /^\d{4}-\d{2}-\d{2}$/.test(expiry));

  async function act(body: Record<string, unknown>, done?: () => void) {
    setBusy(true);
    setMessage(null);
    // try/finally (FX-UI-a, UB-F5/UA-F2): a rejected fetch — the POST or the
    // reload after it — used to leave `busy` stuck true, every button disabled,
    // and no word on screen.
    try {
      const res = await post(body);
      if (!res.ok) { setMessage(res.message ?? "Not saved."); return; }
      done?.();
      setData(await load());
      router.refresh();
    } catch {
      setMessage(ACT_FAILED);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    void act(
      {
        action: "create",
        symbol: prefill.symbol,
        segment: prefill.segment,
        exchange: prefill.exchange,
        side: prefill.side,
        plannedEntry: prefill.entry,
        plannedSl: prefill.sl,
        plannedTarget: prefill.target,
        plannedQty: prefill.qty,
        riskAmount: prefill.riskBudget,
        thesis: thesis.trim() || null,
        validThrough: validThrough || null,
        ...(fo ? { contractExpiry: expiry, strike: prefill.strike, optionType: prefill.optionType } : {}),
      },
      () => { setThesis(""); },
    );
  }

  return (
    <Card data-testid="trade-ticket-panel">
      <CardHeader><CardTitle>Trade ticket</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground">
          Write the plan down before you place the order. A ticket matched to a fill it preceded reads <b>Planned</b>; the time
          of writing is the proof.
        </p>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs tabular-nums">
          <span className="text-muted-foreground">Symbol</span><span>{prefill.symbol || "—"} · {prefill.side}</span>
          <span className="text-muted-foreground">Entry / SL / Target</span>
          <span>{fmtLevel(prefill.entry)} / {fmtLevel(prefill.sl)} / {fmtLevel(prefill.target)}</span>
          <span className="text-muted-foreground">Qty</span><span>{prefill.qty ?? "—"}</span>
          <span className="text-muted-foreground">Risk budget</span><span>{prefill.riskBudget == null ? "— none typed" : inr(prefill.riskBudget)}</span>
          <span className="text-muted-foreground">Decision price</span><span>today&apos;s stored quote at save, or “— no quote”</span>
        </div>
        <div className="space-y-1">
          <Label className="text-[0.6875rem] text-muted-foreground">Thesis (why this trade)</Label>
          <Textarea value={thesis} onChange={(e) => setThesis(e.target.value)} rows={2} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-[0.6875rem] text-muted-foreground">Valid through (default today)</Label>
            <Input type="date" value={validThrough} onChange={(e) => setValidThrough(e.target.value)} />
          </div>
          {fo ? (
            <div className="space-y-1">
              <Label className="text-[0.6875rem] text-muted-foreground">Contract expiry (required)</Label>
              <Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
            </div>
          ) : null}
        </div>
        <Button size="sm" disabled={!canSave} onClick={save} data-testid="ticket-save">
          {allView ? "Pick an account to save a ticket" : "Save ticket"}
        </Button>
        {message ? <p className="text-xs text-loss" role="alert">{message}</p> : null}

        <div className="space-y-2 pt-2">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Tickets</div>
          {data == null ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
          {data != null && data.tickets.length === 0 ? <p className="text-xs text-muted-foreground">No tickets yet.</p> : null}
          {data != null && ticketWindowLine(data.tickets.length) ? (
            <p className="text-xs text-muted-foreground" data-testid="ticket-window">{ticketWindowLine(data.tickets.length)}</p>
          ) : null}
          {(data?.tickets ?? []).slice(0, TICKET_WINDOW).map((k) => {
            const chip = chipFor(k);
            return (
              <div key={k.id} className="rounded-md border border-border px-2 py-1.5 text-xs" data-testid="ticket-row">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{k.symbol} · {k.side}</span>
                  <Badge variant={chip.variant}>{chip.label}</Badge>
                </div>
                <div className="text-muted-foreground tabular-nums">
                  {fmtLevel(k.plannedEntry)} / {fmtLevel(k.plannedSl)} / {fmtLevel(k.plannedTarget)} · written {istStamp(k.createdAt)} · valid
                  through {k.validThrough}
                </div>
                <div className="text-muted-foreground tabular-nums">
                  {k.decisionPrice == null ? "Decision price — no quote" : `Decision price ${inr(k.decisionPrice)} at ${istStamp(k.decisionPriceAt)}`}
                </div>
                {k.trade ? (
                  <div className="tabular-nums">
                    <Link href={`/trades?trade=${k.trade.id}`} className="underline underline-offset-2">trade #{k.trade.id}</Link>
                    {k.trade.verdict === "planned" && k.trade.lead ? ` · before the fill by ${k.trade.lead}` : ""}
                    {k.trade.verdict === "after" ? " · written after the fill" : ""}
                    {` · filled ${inr(k.trade.fillPrice)}`}
                    {k.trade.gap ? ` (${k.trade.gap.perUnit >= 0 ? "+" : ""}${inr(k.trade.gap.perUnit)} / ${k.trade.gap.pct}% vs decision)` : ""}
                    {k.trade.rMultiple != null && !k.trade.isOpen ? ` · ${k.trade.rMultiple.toFixed(2)}R` : ""}
                  </div>
                ) : null}
                {k.thesis ? <div className="italic">{k.thesis}</div> : null}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {k.status === "waiting" && !allView ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void act({ action: "cancel", id: k.id })}>Cancel</Button>
                  ) : null}
                  {k.trade && !k.trade.isOpen && !allView
                    ? GRADES.map((g) => (
                        <Button
                          key={g.id}
                          size="sm"
                          variant={k.grade === g.id ? "default" : "outline"}
                          disabled={busy}
                          onClick={() => void act({ action: "grade", id: k.id, grade: g.id, note: notes[k.id] ?? k.gradeNote ?? null })}
                        >
                          {g.label}
                        </Button>
                      ))
                    : null}
                  {k.trade && !k.trade.isOpen && !allView ? (
                    <Input
                      className="h-7 w-40 text-xs"
                      placeholder="Grade note"
                      value={notes[k.id] ?? k.gradeNote ?? ""}
                      onChange={(e) => setNotes((n) => ({ ...n, [k.id]: e.target.value }))}
                    />
                  ) : null}
                  {/* The note's own Save (UB-F5): it used to be saved only by a
                      grade click. A button, not blur — a blur save sets `busy`
                      and disables the grade button being clicked. The route
                      saves a note WITH a grade, so ungraded tickets say so. */}
                  {k.trade && !k.trade.isOpen && !allView && noteSavable(k.grade, notes[k.id], k.gradeNote) ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      data-testid="ticket-note-save"
                      onClick={() => void act({ action: "grade", id: k.id, grade: k.grade, note: notes[k.id] ?? null })}
                    >
                      Save note
                    </Button>
                  ) : null}
                  {k.trade && !k.trade.isOpen && !allView && k.grade == null && (notes[k.id] ?? "").trim() !== "" ? (
                    <span className="text-[0.6875rem] text-muted-foreground">Pick a grade to save the note.</span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
