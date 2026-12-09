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

  async function save() {
    setPending(true);
    try {
      const res = await fetch("/api/settings/nse-data", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ foMarksEnabled: marks, foBanEnabled: ban, acknowledge: accepted }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string };
      if (json.ok) {
        toast.success(json.message ?? "Saved.");
        router.refresh();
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
            {props.lastFoMarksDate ? <span className="block text-muted-foreground">Last stored: {props.lastFoMarksDate}</span> : null}
          </span>
        </label>
        <label className="flex items-start gap-3">
          <Switch checked={ban} onCheckedChange={(v) => setBan(Boolean(v))} data-testid="fo-ban-switch" />
          <span>
            {NSE_DATA_DISCLOSURE.foBan}
            {props.lastFoBanDate ? <span className="block text-muted-foreground">Last stored: {props.lastFoBanDate}</span> : null}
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
