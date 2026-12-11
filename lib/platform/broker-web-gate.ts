import { isWebEdition } from "@/lib/platform/edition";

/**
 * v5.0 W3a-0 — the WEB edition's broker-API gate (PLATFORM D48: "the web tier never holds broker
 * credentials; broker pulls and live feeds are desktop-only; web = file import + read + analytics";
 * Q61: web = file import, a broker's API only after its own conditions). The live-feed half is
 * `webLiveFeedRefusal` in lib/quotes/registry.ts (W2); this is the same shape for the broker PULL
 * surfaces: app/api/import/broker (GET lists + decrypts, POST saves / pulls), its auto-pull route,
 * `runAutoPull`, and a web restore (which drops every broker_connections row).
 *
 * Stateless on purpose: no module-level memo and no test override — the edition is the only input.
 * Desktop: never refuses (returns null), so every desktop path is byte-identical.
 */
export const BROKER_API_WEB_OFF = "BROKER_API_WEB_OFF" as const;

export class BrokerApiWebOffError extends Error {
  readonly code = BROKER_API_WEB_OFF;
  /** The HTTP answer a route gives it: a feature that is off, not a server fault. */
  readonly status = 403;
  constructor() {
    super("Broker API connections are not offered on the web edition — import your broker's tradebook file instead. Broker pulls run in the desktop app.");
    this.name = "BrokerApiWebOffError";
  }
}

/** Null when broker API credentials may be read, stored or used in this edition; otherwise the refusal. */
export function webBrokerApiRefusal(web: boolean = isWebEdition()): BrokerApiWebOffError | null {
  return web ? new BrokerApiWebOffError() : null;
}

/** The JSON body a route answers the refusal with (status = `err.status`). */
export function brokerApiWebOffBody(err: BrokerApiWebOffError): { ok: false; code: typeof BROKER_API_WEB_OFF; message: string } {
  return { ok: false, code: err.code, message: err.message };
}
