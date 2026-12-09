"use client";

// FE-14 (v4.9.0 W3) — the rolling snapshots card for /backup. Self-fetching
// (GET /api/snapshots), writes through the route + router.refresh(), never a
// server action (AGENTS.md conventions).

import * as React from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { useStoredValue, writeStored } from "@/components/layout/use-stored-value";
import { SNAPSHOTS_KEY, snapshotsEnabled } from "@/components/system/snapshot-runner";
import type { SnapshotCatalogue } from "@/lib/queries/snapshots";

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

export function SnapshotCard() {
  const router = useRouter();
  const enabled = snapshotsEnabled(useStoredValue(SNAPSHOTS_KEY));
  const [cat, setCat] = React.useState<SnapshotCatalogue | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [tick, setTick] = React.useState(0);

  React.useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/snapshots", { signal: ctrl.signal })
      .then((r) => r.json())
      .then((d: SnapshotCatalogue) => setCat(d))
      .catch(() => {
        /* aborted / offline */
      });
    return () => ctrl.abort();
  }, [tick]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const r = await fetch("/api/snapshots", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const d = (await r.json()) as { ok?: boolean; message?: string };
      if (d.ok) toast.success(d.message ?? "Done.");
      else toast.error(d.message ?? "Failed.");
      setTick((n) => n + 1);
      if (d.ok && body.action === "restore") router.refresh();
    } catch {
      toast.error("Could not reach the snapshot service.");
    } finally {
      setBusy(false);
    }
  }

  function onRestore(name: string) {
    const ok = window.confirm(
      `Restore ${name}? Your journal is replaced by that day's copy. A snapshot of the journal as it is now is taken first, so this can be undone from this list.`,
    );
    if (ok) void post({ action: "restore", name });
  }

  return (
    <Card id="snapshots">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Rolling snapshots</CardTitle>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Daily snapshot
          <Switch
            checked={enabled}
            onCheckedChange={(v: boolean) => writeStored(SNAPSHOTS_KEY, JSON.stringify({ v: 1, enabled: v }))}
            aria-label="Take a daily snapshot"
          />
        </label>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground">
          A verified copy of the journal the first time you open VYUHA each day: the last 7 days you opened VYUHA, plus the
          first of each month for 12 months. They are on this disk; not a substitute for a backup elsewhere. Snapshots hold
          no screenshots — restoring one leaves your attachments as they are. Tables outside the backup (Atlas cache, Edge
          Clinic cache, data-fix markers, sent Telegram alerts, Angel One instrument tokens) stay live and are not rolled back.
        </p>
        <div className="flex items-center gap-3">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void post({ action: "take" })}>
            Take now
          </Button>
          {cat && (
            <span className="text-xs text-muted-foreground">
              {cat.entries.length} snapshot{cat.entries.length === 1 ? "" : "s"} · {mb(cat.totalBytes)}
            </span>
          )}
        </div>
        {cat && cat.entries.length > 0 && (
          <table className="w-full text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-normal">Snapshot</th>
                <th className="py-1 text-left font-normal">Taken</th>
                <th className="py-1 text-right font-normal">Size</th>
                <th className="py-1 text-left font-normal">Integrity</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cat.entries.map((e) => (
                <tr key={e.name} className="border-t border-rule">
                  <td className="py-1 font-mono">{e.name.replace(/\.sqlite$/, "")}</td>
                  <td className="py-1">{e.meta ? new Date(e.meta.createdAt).toLocaleString("en-IN") : "unknown"}</td>
                  <td className="py-1 text-right tabular-nums">{mb(e.bytes)}</td>
                  <td className="py-1">{e.meta?.integrity ?? "unknown"}</td>
                  <td className="py-1 text-right">
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => onRestore(e.name)}>
                      Restore
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
