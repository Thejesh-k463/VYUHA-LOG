/**
 * v5.0 W3a fix round (D-SCHED) — the WEB process's SIGTERM / SIGINT handler.
 *
 * Next's own handler exits AT ONCE (143 on SIGTERM, 130 on SIGINT) — and is installed only when
 * NEXT_MANUAL_SIG_HANDLE is unset: `if (!process.env.NEXT_MANUAL_SIG_HANDLE) { process.on('SIGINT', cleanup);
 * process.on('SIGTERM', cleanup) }` (node_modules/next/dist/server/lib/start-server.js:388-391). The web unit sets
 * NEXT_MANUAL_SIG_HANDLE=1, so the APP owns both signals: this handler awaits the scheduler's stop() (the running
 * tenant finishes, no further tenant starts) and only THEN exits. Without the variable Next owns shutdown: the
 * handler still asks the tick to stop (no further tenant starts) but never exits — Next's own exit ends the process.
 *
 * `once`: a second signal while stop() is still awaiting finds no listener and takes Node's default action (the
 * process ends) — the operator's "press it again" escape. Installed at most once per process (a marker on the
 * process object itself — no module state). Called from instrumentation.ts's web branch only; desktop installs nothing.
 */
export interface SignalTarget {
  env: Record<string, string | undefined>;
  once(signal: "SIGTERM" | "SIGINT", listener: (signal: NodeJS.Signals) => void): unknown;
  exit(code: number): void;
}

const INSTALLED = Symbol.for("vyuha.scheduler.shutdownInstalled");

/** Exit codes: SIGTERM is the service manager's normal stop → 0; SIGINT keeps the shell convention 130. */
export const SHUTDOWN_EXIT = { SIGTERM: 0, SIGINT: 130 } as const;

/** Returns true when the handlers were installed by THIS call. */
export function installShutdownHandlers(
  proc: SignalTarget,
  stop: () => Promise<void>,
  log: (message: string, error?: unknown) => void = (m, e) => console.error(`[scheduler] ${m}`, e ?? ""),
): boolean {
  const marked = proc as SignalTarget & { [INSTALLED]?: true };
  if (marked[INSTALLED]) return false;
  marked[INSTALLED] = true;
  const onSignal = (signal: NodeJS.Signals) => {
    const code = signal === "SIGINT" ? SHUTDOWN_EXIT.SIGINT : SHUTDOWN_EXIT.SIGTERM;
    // Read at signal time: Next's start-server reads the same variable when it decides whether to install its own.
    const manual = !!proc.env.NEXT_MANUAL_SIG_HANDLE;
    void stop()
      .catch((e) => log(`stop() failed during ${signal}${manual ? "; exiting anyway" : ""}`, e))
      .then(() => {
        if (manual) proc.exit(code);
      });
  };
  proc.once("SIGTERM", onSignal);
  proc.once("SIGINT", onSignal);
  return true;
}
