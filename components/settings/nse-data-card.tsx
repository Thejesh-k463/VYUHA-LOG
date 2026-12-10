"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { NSE_DATA_DISCLOSURE } from "@/lib/domain/nse-data-disclosure";

/**
 * v4.9.0 W2 FE-02/FE-03 — Settings → NSE F&O data. Two opt-in switches, both
 * OFF by default, each described by the owner's read-back sentence verbatim
 * (lib/domain/nse-data-disclosure.ts). Turning either on needs the disclosure
 * accepted (checked again server-side, app/api/settings/nse-data/route.ts).
 * Saved through that route + router.refresh(), never a server action.
 */
/** One job's last outcome, as GET /api/settings/nse-data returns it (lib/jobs/fo-bhavcopy.ts NseDataRun). */
export interface NseDataRunView {
  at: string;
  ran: boolean;
  reason: string;
}
export interface NseDataStatus {
  newestFoMarksDate: string | null;
  runs: { marks: NseDataRunView | null; ban: NseDataRunView | null };
}

/**
 * The marks switch's status line (UB-F4 + design review D6): the newest session
 * whose marks are STORED (never the job's stamp), then what the last run said.
 * null before the status has loaded — the card prints nothing rather than guess.
 */
export function foMarksStatusLines(status: NseDataStatus | null): string[] {
  if (!status) return [];
  const out = [status.newestFoMarksDate ? `Newest stored session: ${status.newestFoMarksDate}` : "No F&O marks stored yet."];
  if (status.runs.marks) out.push(`Last run: ${status.runs.marks.reason}`);
  return out;
}

/** The ban switch's last-run line (UB-F4); the stored day stays the page's prop. */
export function foBanRunLine(status: NseDataStatus | null): string | null {
  return status?.runs.ban ? `Last run: ${status.runs.ban.reason}` : null;
}

/** GET the card's status; null when the route cannot be read (the card then shows no line). */
async function fetchNseDataStatus(): Promise<NseDataStatus | null> {
  try {
    const res = await fetch("/api/settings/nse-data", { cache: "no-store" });
    const json = (await res.json()) as { ok?: boolean } & Partial<NseDataStatus>;
    return json.ok && json.runs ? { newestFoMarksDate: json.newestFoMarksDate ?? null, runs: json.runs } : null;
  } catch {
    return null;
  }
}

/** Status re-reads after a save that started a download (ms after the save). */
const STATUS_RECHECK_MS = [3_000, 15_000, 60_000] as const;

export function NseDataCard(props: {
  foMarksEnabled: boolean;
  foBanEnabled: boolean;
  ackCurrent: boolean;
  lastFoMarksDate: string | null;
  lastFoBanDate: string | null;
}) {
  const router = useRouter();
  const [marks, setMarks] = React.useState(props.foMarksEnabled);
  const [ban, setBan] = React.useState(props.foBanEnabled);
  const [accepted, setAccepted] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const needsAck = (marks || ban) && !props.ackCurrent;
  const [status, setStatus] = React.useState<NseDataStatus | null>(null);

  // The status is fetched, never derived from the page's props: the page holds
  // the job's stamp, and the card must show what is STORED (D6) plus the last
  // outcome, which only the server process knows (UB-F4).
  // The state is set only in the fetch's callback (an external system answering),
  // never synchronously in the effect body.
  const loadStatus = React.useCallback(
    () =>
      fetchNseDataStatus().then((s) => {
        if (s) setStatus(s);
      }),
    [],
  );
  React.useEffect(() => {
    let live = true;
    fetchNseDataStatus().then((s) => {
      if (live && s) setStatus(s);
    });
    return () => {
      live = false;
    };
  }, []);

  async function save() {
    setPending(true);
    try {
      const res = await fetch("/api/settings/nse-data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ foMarksEnabled: marks, foBanEnabled: ban, acknowledge: accepted }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; started?: string[] };
      if (json.ok) {
        toast.success(json.message ?? "Saved.");
        router.refresh();
        // UB-F4: a switch turned on started its first download in the background;
        // re-read the outcome a few times so the card says how it went.
        if (json.started?.length) for (const ms of STATUS_RECHECK_MS) setTimeout(() => void loadStatus(), ms);
      } else toast.error(json.message ?? "Failed.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="p-0" data-testid="nse-data-card">
      <CardHeader>
        <CardTitle>NSE F&amp;O data</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <label className="flex items-start gap-3">
          <Switch checked={marks} onCheckedChange={(v) => setMarks(Boolean(v))} data-testid="fo-marks-switch" />
          <span>
            {NSE_DATA_DISCLOSURE.foMarks}
            {foMarksStatusLines(status).map((line) => (
              <span key={line} className="block text-muted-foreground" data-testid="fo-marks-status">
                {line}
              </span>
            ))}
          </span>
        </label>
        <label className="flex items-start gap-3">
          <Switch checked={ban} onCheckedChange={(v) => setBan(Boolean(v))} data-testid="fo-ban-switch" />
          <span>
            {NSE_DATA_DISCLOSURE.foBan}
            {props.lastFoBanDate ? <span className="block text-muted-foreground">Last stored: {props.lastFoBanDate}</span> : null}
            {foBanRunLine(status) ? (
              <span className="block text-muted-foreground" data-testid="fo-ban-status">
                {foBanRunLine(status)}
              </span>
            ) : null}
          </span>
        </label>
        {needsAck ? (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} data-testid="nse-data-ack" />
            <span>I have read what each switch downloads.</span>
          </label>
        ) : null}
        <Button type="button" size="sm" onClick={save} disabled={pending || (needsAck && !accepted)}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </CardContent>
    </Card>
  );
}
