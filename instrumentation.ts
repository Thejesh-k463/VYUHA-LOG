/**
 * v5.0 W3a (D-SCHED, R2 §4.1) — Next calls `register()` once when a server instance starts
 * (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation.md), in every runtime, so
 * node-only code is imported dynamically INSIDE the `NEXT_RUNTIME === "nodejs"` block — the guide's "Importing
 * runtime-specific code" shape, so the edge compile can drop the whole block. The WEB edition starts its server tick
 * here; the desktop edition does nothing (its open window's runner components trigger the jobs, as in v4.x).
 *
 * Shutdown: Next's own SIGTERM handler exits the process (start-server.js) unless NEXT_MANUAL_SIG_HANDLE is set. With
 * it set, this file owns SIGTERM / SIGINT: it awaits `stop()` (the running tenant finishes) and then exits. Without it,
 * the handler still asks the tick to stop, but Next may exit first.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { edition } = await import("@/lib/platform/edition");
    if (edition() === "web") {
      const { schedulerPort } = await import("@/lib/platform/scheduler/port");
      const port = schedulerPort();
      port.start(); // logs "[scheduler] server tick started" where the interval is created (server-tick.ts)
      const manual = !!process.env.NEXT_MANUAL_SIG_HANDLE;
      const onSignal = (signal: NodeJS.Signals) => {
        void port.stop().finally(() => {
          if (manual) process.exit(signal === "SIGINT" ? 130 : 0);
        });
      };
      process.once("SIGTERM", onSignal);
      process.once("SIGINT", onSignal);
    }
  }
}
