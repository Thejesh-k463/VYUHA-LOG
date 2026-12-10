"use client";
// v5.0 W1 (B-SPIKE) — calls the probe server action and prints its answer (no effect, no stored
// state). `data-run` counts completed calls, so the spec can wait for THIS call even when two
// calls answer the same text; a rejected call prints its error instead of hanging the spec.
import { useState } from "react";
import { probeAction } from "./actions";

export function ProbeForm() {
  const [out, setOut] = useState({ run: 0, text: "" });
  const run = async () => {
    let text: string;
    try {
      text = await probeAction();
    } catch (e) {
      text = JSON.stringify({ rejected: e instanceof Error ? e.message : String(e) });
    }
    setOut((o) => ({ run: o.run + 1, text }));
  };
  return (
    <div>
      <button type="button" data-probe="action-run" onClick={run}>
        Run probe action
      </button>
      <pre data-probe="action" data-run={out.run}>
        {out.text}
      </pre>
    </div>
  );
}
