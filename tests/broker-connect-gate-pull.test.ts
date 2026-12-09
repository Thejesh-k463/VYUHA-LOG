import { describe, expect, it } from "vitest";
import * as gate from "@/components/import/broker-connect-gate";
import { saveDisabled, type SaveGateState } from "@/components/import/broker-connect-gate";
import { pullSaveBlocked as cardPullSaveBlocked } from "@/components/import/broker-connect";

/**
 * v4.9.0 W1 SE-09 (STATE §0.4 item 22): `broker-connect-gate.ts` named only the
 * five older brokers, so Fyers / Kotak Neo / Nuvama fell through its default
 * branch (key rule only) and the card had to OR its own `pullSaveBlocked`. The
 * gate now tables the three itself when handed their fields (`pull`), and this
 * file pins (a) every branch of the three, (b) that the gate's rule equals the
 * card's exported one over the whole table, (c) that a caller passing no `pull`
 * keeps exactly the old answer.
 */

const base: SaveGateState = {
  busy: false,
  active: "fyers",
  apiKey: "key",
  hasSavedRow: false,
  token: "",
  totpMode: false,
  consent: false,
  pin: "",
  totpSecret: "",
  clientCode: "",
  apiSecret: "",
  host: "",
  underlyingBroker: "",
  needsToken: false,
};
const pull = { consentShowing: true, consentAccepted: true, mobileNumber: "", ucc: "" };
const g = (over: Partial<SaveGateState>, p: Partial<typeof pull> = {}): SaveGateState => ({ ...base, ...over, pull: { ...pull, ...p } });

const cases: [string, SaveGateState, boolean][] = [
  ["fyers first save, no app secret → disabled", g({}), true],
  ["fyers first save, secret + consent → enabled", g({ apiSecret: "s" }), false],
  ["fyers, consent sheet showing and NOT accepted → disabled", g({ apiSecret: "s" }, { consentAccepted: false }), true],
  ["fyers re-save, saved row, empty secret, consent current → enabled", g({ hasSavedRow: true }, { consentShowing: false, consentAccepted: false }), false],
  ["fyers re-save with the sheet showing un-ticked → disabled", g({ hasSavedRow: true }, { consentAccepted: false }), true],
  ["nuvama first save, no secret → disabled", g({ active: "nuvama" }), true],
  ["nuvama first save, secret → enabled", g({ active: "nuvama", apiSecret: "s" }), false],
  ["kotak first save, every box → enabled", g({ active: "kotakneo", pin: "1234", totpSecret: "S" }, { mobileNumber: "9", ucc: "U" }), false],
  ["kotak first save, no MPIN → disabled", g({ active: "kotakneo", totpSecret: "S" }, { mobileNumber: "9", ucc: "U" }), true],
  ["kotak first save, no UCC → disabled", g({ active: "kotakneo", pin: "1234", totpSecret: "S" }, { mobileNumber: "9" }), true],
  ["kotak first save, blank mobile → disabled", g({ active: "kotakneo", pin: "1234", totpSecret: "S" }, { mobileNumber: "  ", ucc: "U" }), true],
  ["kotak re-save, saved row, empty boxes → enabled", g({ active: "kotakneo", hasSavedRow: true }), false],
  ["kotak, no key and no saved row → disabled by the key rule", g({ active: "kotakneo", apiKey: "", pin: "1", totpSecret: "S" }, { mobileNumber: "9", ucc: "U" }), true],
];

describe("saveDisabled — the three C6 pull brokers (SE-09)", () => {
  it.each(cases)("%s", (_name, s, expected) => {
    expect(saveDisabled(s)).toBe(expected);
  });

  it("the gate's own pullSaveBlocked equals the card's exported one over the whole table", () => {
    expect(typeof (gate as Record<string, unknown>).pullSaveBlocked).toBe("function");
    for (const [name, s] of cases) {
      const args = { ...s.pull!, active: s.active, hasSavedRow: s.hasSavedRow, apiSecret: s.apiSecret, mpin: s.pin, totpSecret: s.totpSecret };
      const fn = (gate as unknown as { pullSaveBlocked: typeof cardPullSaveBlocked }).pullSaveBlocked;
      expect(fn(args), name).toBe(cardPullSaveBlocked(args));
    }
  });

  it("no `pull` passed → the old key-only answer for the three (today's call site is unchanged)", () => {
    for (const active of ["fyers", "kotakneo", "nuvama"] as const) {
      expect(saveDisabled({ ...base, active }), active).toBe(false);
      expect(saveDisabled({ ...base, active, apiKey: "" }), active).toBe(true);
    }
  });

  it("the five older brokers ignore `pull` entirely", () => {
    expect(saveDisabled({ ...g({ active: "zerodha", token: "t" }, { consentAccepted: false }) })).toBe(false);
  });
});
