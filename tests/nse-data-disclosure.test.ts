import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  NSE_DATA_DISCLOSURE,
  isNseDataAckCurrent,
  nseDataDisclosureText,
  nseDataGate,
} from "@/lib/domain/nse-data-disclosure";

/**
 * v4.9.0 W2 FE-02/FE-03 consent. The version AND the sha256 of the accepted text
 * are pinned together: changing a word without bumping the version reddens the
 * hash, so an old acknowledgement never covers new words (the review's ask over
 * the telegram-disclosure pattern, which pinned only the version).
 */
const ACCEPTED_SHA256 = "68e4f1735cf3f1d65417b24235e07b0d788cedd8d67dc9f35f5ce38ab28faba9";

describe("NSE data disclosure", () => {
  it("version 1, and the hash of the text the owner read back (B7 / F4, verbatim)", () => {
    expect(NSE_DATA_DISCLOSURE.version).toBe(1);
    expect(createHash("sha256").update(nseDataDisclosureText()).digest("hex")).toBe(ACCEPTED_SHA256);
    expect(NSE_DATA_DISCLOSURE.foMarks).toContain("nsearchives.nseindia.com");
    expect(NSE_DATA_DISCLOSURE.foBan).toContain("shown as unknown, never as no ban");
  });

  it("the gate needs the switch AND the current ack", () => {
    expect(isNseDataAckCurrent(1)).toBe(true);
    expect(isNseDataAckCurrent(0)).toBe(false);
    expect(isNseDataAckCurrent(null)).toBe(false);
    expect(nseDataGate({ enabled: true, ackVersion: 1 })).toBe(true);
    expect(nseDataGate({ enabled: false, ackVersion: 1 })).toBe(false);
    expect(nseDataGate({ enabled: true, ackVersion: null })).toBe(false);
  });

  it("PRIVACY item 2 names both downloads from the same host", () => {
    const privacy = readFileSync("docs/client/PRIVACY.md", "utf8").replace(/\s+/g, " ");
    expect(privacy).toContain("the F&O bhavcopy and the F&O ban list, from the same host");
  });
});
