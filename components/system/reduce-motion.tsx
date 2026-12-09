"use client";

import * as React from "react";
import { useStoredValue } from "@/components/layout/use-stored-value";

/**
 * v4.9.0 C8 (owner, DECISIONS 2026-12-09): the in-app "Reduce motion" switch.
 * Per DEVICE (a comfort preference, like the sidebar width), so it lives in
 * localStorage — never the settings table — under the AGENTS convention: a
 * `vyuha-` key and a versioned envelope, so a future shape reads as OFF rather
 * than being mis-read. `html.motion-reduce` is answered by the catch-all in
 * app/globals.css, the same rules the OS `prefers-reduced-motion` query gets.
 */
export const REDUCE_MOTION_KEY = "vyuha-reduce-motion";

export function serializeReduceMotion(on: boolean): string {
  return JSON.stringify({ v: 1, on });
}

export function parseReduceMotion(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const o = JSON.parse(raw) as unknown;
    if (typeof o !== "object" || o === null) return false;
    const env = o as { v?: unknown; on?: unknown };
    return env.v === 1 && env.on === true;
  } catch {
    return false;
  }
}

/**
 * Mirrors the stored switch onto <html>. Mounted once in the sidebar, which
 * every route renders. The value is DERIVED from storage (useStoredValue) and
 * the effect only writes the DOM — no React state, so nothing to keep in sync.
 */
export function ReduceMotionSync() {
  const on = parseReduceMotion(useStoredValue(REDUCE_MOTION_KEY));
  React.useEffect(() => {
    document.documentElement.classList.toggle("motion-reduce", on);
  }, [on]);
  return null;
}
