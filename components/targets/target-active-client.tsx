"use client";

import * as React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { Meter } from "./meter";
import { OptionLotCalc } from "./calculators";
import { dailyLossStatus } from "@/lib/risk/calculators";
import { inr } from "@/lib/format";
import { todayIstIso } from "@/lib/domain/trading-day";
import { SEGMENT_LABELS, type Segment } from "@/lib/domain/constants";
import { OctagonAlert, ShieldCheck } from "lucide-react";

export interface DailySummary {
  date: string;
  net: number;
  optionTrades: number;
  intradayTrades: number;
  commodityTrades: number;
}
export interface SegLimit {
  segment: Segment;
  /** null = no per-segment cap configured. NEVER a stand-in — invariant 6. */
  perTradeMaxLoss: number | null;
  maxTradesDay: number | null;
  todayCount: number;
}

export function TargetActiveClient({
  daily,
  limits,
  openOptions,
  segLimits,
  defaultRisk,
  undatedActive,
  goalStrip,
}: {
  daily: DailySummary[];
  /** v4.4.0: null = never set — each meter then says so (no 15 / 12 / 10 / 8 stand-ins). */
  limits: { dailyLossStop: number | null; optionsMaxTrades: number | null; intradayMaxTrades: number | null; commodityMaxTrades: number | null; optionsMaxOpen: number | null };
  openOptions: number;
  segLimits: SegLimit[];
  defaultRisk: number | null;
  undatedActive: number;
  /**
   * The bucket's goal strip, rendered by the SERVER page and handed in as an
   * element (a server component crosses the boundary as a node, never as an
   * import). It sits BELOW the stop banner and the loss meter: a
   * stop-trading banner outranks a goal (v4.4.0 default order).
   */
  goalStrip?: React.ReactNode;
}) {
  // v4.9.0 W0 LB-04 (C9; 47 D1/D2): the page opens on TODAY (IST) — the day a
  // daily stop is about — not the worst-loss day of the record. A day with no
  // trades is a real day with a ₹0 net, offered in the list and never swapped
  // for another day's figures.
  const today = todayIstIso();
  const [date, setDate] = React.useState(today);
  const day = daily.find((d) => d.date === date) ?? null;
  const todayListed = daily.some((d) => d.date === today);

  // No configured stop, no budget: there is nothing honest to divide the day's
  // loss by, so this page states the day net and says what is missing rather
  // than measuring the trader against ₹25,000 nobody set (invariant 6).
  const stop = limits.dailyLossStop;
  const status = stop == null ? null : dailyLossStatus({ netToday: day?.net ?? 0, dailyStop: stop });
  const netToday = day?.net ?? 0;

  return (
    <div className="space-y-5">
      {/* Hard-stop cockpit banner */}
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-muted-foreground">
          Reviewing day:{" "}
          <Select value={date} onChange={(e) => setDate(e.target.value)} className="ml-1 inline-flex h-7 w-40">
            {!todayListed && <option value={today}>{today} · today, no trades</option>}
            {daily.map((d) => <option key={d.date} value={d.date}>{d.date}</option>)}
          </Select>
        </div>
      </div>

      {status == null ? (
        <Card className="border-border">
          <CardContent className="flex items-center justify-between gap-3 p-5">
            <div className="flex items-center gap-3">
              <OctagonAlert className="size-7 text-muted-foreground" />
              <div>
                <div className="text-base font-semibold">No daily loss stop set</div>
                <div className="text-sm text-muted-foreground">
                  Set one in Settings → Risk and this cockpit will measure the day against it. Until then there is no budget to report.
                </div>
              </div>
            </div>
            <div className="text-right text-sm">
              <div className="text-muted-foreground">Day net</div>
              <div className={`text-lg font-semibold tabular-nums ${netToday >= 0 ? "text-profit" : "text-loss"}`}>{inr(netToday)}</div>
            </div>
          </CardContent>
        </Card>
      ) : status.hit ? (
        <Card className="border-loss bg-loss/10">
          <CardContent className="flex items-center gap-3 p-5">
            <OctagonAlert className="size-8 text-loss" />
            <div>
              {/* LB-04 (C9): a statement of what the record shows, not an order. */}
              <div className="text-lg font-bold text-loss">Daily loss stop crossed · day net {inr(status.netToday)}</div>
              <div className="text-sm text-loss/80">
                The aggregate stop you set is ₹{status.limit.toLocaleString("en-IN")}.
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-profit/30">
          <CardContent className="flex items-center justify-between gap-3 p-5">
            <div className="flex items-center gap-3">
              <ShieldCheck className="size-7 text-profit" />
              <div>
                <div className="text-base font-semibold">Within daily loss limit</div>
                <div className="text-sm text-muted-foreground">Day net <span className={status.netToday >= 0 ? "text-profit" : "text-loss"}>{inr(status.netToday)}</span></div>
              </div>
            </div>
            <div className="text-right text-sm">
              <div className="text-muted-foreground">Loss budget left</div>
              <div className="text-lg font-semibold tabular-nums">{inr(status.remaining, { decimals: 0 })}</div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* loss budget meter — only with a stop to measure against */}
      {status != null && (
        <Card className="p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Daily loss used</span>
            <span className="tabular-nums">{inr(status.lossSoFar, { decimals: 0 })} / {inr(status.limit, { decimals: 0 })}</span>
          </div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-card-hover">
            <div className="h-full rounded-full" style={{ width: `${status.pctUsed * 100}%`, background: status.hit ? "var(--color-loss)" : status.pctUsed > 0.8 ? "var(--color-warning)" : "var(--color-primary)" }} />
          </div>
        </Card>
      )}

      {goalStrip}

      {/* counters */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Meter label="Options trades / day" used={day?.optionTrades ?? 0} limit={limits.optionsMaxTrades} />
        <Meter label="Intraday eq trades / day" used={day?.intradayTrades ?? 0} limit={limits.intradayMaxTrades} />
        <Meter label="Commodity trades / day" used={day?.commodityTrades ?? 0} limit={limits.commodityMaxTrades} />
        <Meter label="Open options positions" used={openOptions} limit={limits.optionsMaxOpen} />
      </section>

      {/* per-segment sub-limits */}
      <Card>
        <CardHeader><CardTitle>Per-segment sub-limits</CardTitle></CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {segLimits.map((s) => (
              <div key={s.segment} className="rounded-md border border-border bg-card-hover/30 p-3">
                <div className="text-xs font-medium">{SEGMENT_LABELS[s.segment]}</div>
                <div className="mt-1.5 space-y-1 text-[0.6875rem] text-muted-foreground">
                  <div className="flex justify-between"><span>Per-trade cap</span><span className="tabular-nums text-foreground">{s.perTradeMaxLoss == null ? "—" : inr(s.perTradeMaxLoss, { decimals: 0 })}</span></div>
                  <div className="flex justify-between"><span>Max trades/day</span><span className="tabular-nums text-foreground">{s.maxTradesDay ?? "—"}</span></div>
                  <div className="flex justify-between"><span>Today</span><span className="tabular-nums text-foreground">{s.todayCount}</span></div>
                </div>
              </div>
            ))}
          </div>
          {undatedActive > 0 && (
            <p className="mt-3 text-[0.6875rem] text-muted-foreground">
              Note: {undatedActive} Trade F&O-bucket trades (e.g. Dhan options) have no date in the P&L file and aren&apos;t attributed to a day. Add a tradebook import or manual dates for full daily counters.
            </p>
          )}
        </CardContent>
      </Card>

      <OptionLotCalc defaultRisk={defaultRisk} />
    </div>
  );
}
