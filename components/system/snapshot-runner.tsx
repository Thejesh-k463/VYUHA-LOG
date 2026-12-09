"use client";

// FE-14 (v4.9.0 W3) — fires the once-a-day verified snapshot. Renders nothing.
// Once per browser session (the auto-pull-runner pattern); the server no-ops
// when today's IST snapshot exists. The ON/OFF switch is per-device
// localStorage, not a settings column: every existing job toggle is a column,
// and a column needs a migration this wave rules out (W3-REVISE "NO migration
// 0088"). Default ON — the snapshot is local, no egress.

import * as React from "react";
import { useStoredValue } from "@/components/layout/use-stored-value";

export const SNAPSHOTS_KEY = "vyuha-snapshots";
const SESSION_KEY = "vyuha-snapshots-fired";

/** `{v:1, enabled}`; anything unreadable or absent is the default, ON. */
export function snapshotsEnabled(raw: string | null): boolean {
  if (!raw) return true;
  try {
    const p = JSON.parse(raw) as { v?: unknown; enabled?: unknown };
    return p?.v === 1 && p.enabled === false ? false : true;
  } catch {
    return true;
  }
}

export function SnapshotRunner() {
  const raw = useStoredValue(SNAPSHOTS_KEY);
  const enabled = snapshotsEnabled(raw);

  React.useEffect(() => {
    if (!enabled) return;
    // The hydration render reads null (= ON) before a stored "off" lands, so
    // the POST waits a beat; a stored "off" re-runs this effect and the
    // cleanup cancels the timer before it fires.
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      if (sessionStorage.getItem(SESSION_KEY)) return;
      sessionStorage.setItem(SESSION_KEY, "1");
      fetch("/api/snapshots", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "auto" }),
        signal: ctrl.signal,
      }).catch(() => {
        /* best-effort: the next session tries again */
      });
    }, 1500);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [enabled]);

  return null;
}
