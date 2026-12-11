/**
 * v5.0 W3a (D-SCHED, R2 §4.1) — Next calls `register()` once when a server instance starts
 * (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation.md), in every runtime, so
 * node-only code is imported dynamically INSIDE the `NEXT_RUNTIME === "nodejs"` block — the guide's "Importing
 * runtime-specific code" shape, so the edge compile can drop the whole block. The WEB edition starts its server tick
 * here; the desktop edition does nothing (its open window's runner components trigger the jobs, as in v4.x).
 *
 * Shutdown: Next's own SIGTERM / SIGINT handler exits the process at once (start-server.js:388-391) unless
 * NEXT_MANUAL_SIG_HANDLE is set. The web unit sets it, so lib/platform/scheduler/shutdown.ts owns both signals there:
 * it awaits `stop()` (the running tenant finishes) and then exits. Without the variable the handler only asks the
 * tick to stop and Next's own handler exits. Desktop installs nothing.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { edition } = await import("@/lib/platform/edition");
    if (edition() === "web") {
      const { schedulerPort } = await import("@/lib/platform/scheduler/port");
      const { installShutdownHandlers } = await import("@/lib/platform/scheduler/shutdown");
      const port = schedulerPort();
      port.start(); // logs "[scheduler] server tick started" where the interval is created (server-tick.ts)
      installShutdownHandlers(process, () => port.stop());
    }
  }
}
