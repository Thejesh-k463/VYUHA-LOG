// THE NSE F&O DATA DISCLOSURE (PURE, client-safe) — v4.9.0 W2, FE-02 / FE-03.
//
// Two opt-in switches in Settings, each OFF by default, each a download from
// nsearchives.nseindia.com — the host the end-of-day prices already use
// (docs/client/PRIVACY.md item 2; tests/egress-guard.test.ts). The two
// sentences are the OWNER'S MORNING READ-BACK text (B7, F4; W2-B-REVISE
// "Consent"), verbatim. `tests/nse-data-disclosure.test.ts` pins BOTH the
// version AND the sha256 of the accepted text, so a wording change without a
// version bump fails — an acknowledgement covers the words the user read,
// never later ones (the telegram-disclosure pattern, plus the hash pin the
// review asked for).

export const NSE_DATA_DISCLOSURE = {
  version: 1,
  foMarks:
    "F&O marks: if you switch this on, VYUHA downloads NSE's public F&O bhavcopy once each trading evening from nsearchives.nseindia.com, the host the end-of-day prices already use, and stores each contract's close (options) or settlement price (futures) on this computer. Nothing about you or your trades is sent.",
  foBan:
    "F&O ban list: if you switch this on, VYUHA downloads NSE's public securities-in-ban file each day from the same host and keeps a dated history here. A day it could not download is shown as unknown, never as no ban.",
} as const;

/** The text an acknowledgement covers, in one canonical string (the hash pin's input). */
export function nseDataDisclosureText(): string {
  return `v${NSE_DATA_DISCLOSURE.version}\n${NSE_DATA_DISCLOSURE.foMarks}\n${NSE_DATA_DISCLOSURE.foBan}`;
}

/** True when a stored acknowledgement covers the CURRENT disclosure. */
export function isNseDataAckCurrent(ackVersion: number | null | undefined): boolean {
  return typeof ackVersion === "number" && ackVersion === NSE_DATA_DISCLOSURE.version;
}

/** Both NSE F&O jobs run only when their switch is on AND the current text was acknowledged. */
export function nseDataGate(state: { enabled: boolean | null | undefined; ackVersion: number | null | undefined }): boolean {
  return state.enabled === true && isNseDataAckCurrent(state.ackVersion);
}
