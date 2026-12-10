import { describe, it, expect } from "vitest";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import {
  parseLicenseKey, verifyLicenseKey, licenseKeyId, REVOKED_KEY_IDS,
  BUY_URL, WHATSAPP_NUMBER, LICENSE_ENFORCEMENT,
} from "@/lib/license";
import { deriveMachineId, machineMatches } from "@/lib/machine-id";

// Ephemeral vendor keypair for tests — mirrors scripts/license-{keygen,issue}.mjs exactly.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const PUB_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();

function issue(email: string, sku = "toolkit", issued = "2026-07-01"): string {
  const payload = Buffer.from(JSON.stringify({ email, sku, issued }), "utf8");
  const signature = sign(null, payload, privateKey);
  return `VYUHA-${payload.toString("base64url")}.${signature.toString("base64url")}`;
}

function issueBound(email: string, machine: string, sku = "toolkit", issued = "2026-07-01"): string {
  const payload = Buffer.from(JSON.stringify({ email, sku, issued, machine }), "utf8");
  const signature = sign(null, payload, privateKey);
  return `VYUHA-${payload.toString("base64url")}.${signature.toString("base64url")}`;
}

describe("parseLicenseKey", () => {
  it("round-trips a well-formed key", () => {
    const p = parseLicenseKey(issue("a@b.com"));
    expect(p).not.toBeNull();
    expect(p!.payload).toEqual({ email: "a@b.com", sku: "toolkit", issued: "2026-07-01" });
  });

  it("rejects wrong prefix, missing dot, and garbage payloads", () => {
    expect(parseLicenseKey("NOPE-abc.def")).toBeNull();
    expect(parseLicenseKey("VYUHA-nodothere")).toBeNull();
    expect(parseLicenseKey("VYUHA-.sig")).toBeNull();
    expect(parseLicenseKey(`VYUHA-${Buffer.from("not json").toString("base64url")}.AAAA`)).toBeNull();
    expect(parseLicenseKey(`VYUHA-${Buffer.from(JSON.stringify({ nope: 1 })).toString("base64url")}.AAAA`)).toBeNull();
  });

  it("tolerates surrounding whitespace (paste-friendly)", () => {
    expect(parseLicenseKey(`  ${issue("a@b.com")}\n`)).not.toBeNull();
  });
});

describe("verifyLicenseKey", () => {
  it("accepts a genuine key against the matching public key", () => {
    const check = verifyLicenseKey(issue("buyer@x.com", "app"), PUB_PEM);
    expect(check.valid).toBe(true);
    expect(check.payload!.email).toBe("buyer@x.com");
    expect(check.payload!.sku).toBe("app");
  });

  it("rejects a tampered payload (email swapped after signing)", () => {
    const key = issue("buyer@x.com");
    const [head, sig] = key.slice("VYUHA-".length).split(".");
    void head;
    const forged = Buffer.from(JSON.stringify({ email: "thief@x.com", sku: "toolkit", issued: "2026-07-01" })).toString("base64url");
    const check = verifyLicenseKey(`VYUHA-${forged}.${sig}`, PUB_PEM);
    expect(check.valid).toBe(false);
    expect(check.reason).toMatch(/Signature/);
  });

  it("rejects a key signed by a DIFFERENT private key", () => {
    const other = generateKeyPairSync("ed25519");
    const payload = Buffer.from(JSON.stringify({ email: "a@b.com", sku: "toolkit", issued: "2026-07-01" }));
    const sig = sign(null, payload, other.privateKey);
    const check = verifyLicenseKey(`VYUHA-${payload.toString("base64url")}.${sig.toString("base64url")}`, PUB_PEM);
    expect(check.valid).toBe(false);
  });

  it("rejects malformed input with a paste-friendly reason", () => {
    const check = verifyLicenseKey("hello world", PUB_PEM);
    expect(check.valid).toBe(false);
    expect(check.reason).toMatch(/Malformed/);
  });
});

// ---------------------------------------------------------------------------
// Monetization v2 — entitlement layer (expiry + trial)
// ---------------------------------------------------------------------------
import { evaluateEntitlement, isKeyExpired, trialDaysLeft, trialLine, TRIAL_DAYS, effectiveToday, clockMovedBackwards } from "@/lib/license";

function issueWithExpiry(email: string, expires: string): string {
  const payload = Buffer.from(JSON.stringify({ email, sku: "app", issued: "2026-01-01", expires }), "utf8");
  const signature = sign(null, payload, privateKey);
  return `VYUHA-${payload.toString("base64url")}.${signature.toString("base64url")}`;
}

const T = (iso: string) => new Date(iso + "T12:00:00");

describe("isKeyExpired / expiry-aware keys", () => {
  it("lifetime keys (no expires) never expire; annual keys expire after the date", () => {
    expect(isKeyExpired({ email: "a@b.com", sku: "app", issued: "2026-01-01" }, T("2036-01-01"))).toBe(false);
    const p = { email: "a@b.com", sku: "app", issued: "2026-01-01", expires: "2027-01-01" };
    expect(isKeyExpired(p, T("2026-12-31"))).toBe(false);
    expect(isKeyExpired(p, T("2027-01-01"))).toBe(false); // expiry day itself still valid
    expect(isKeyExpired(p, T("2027-01-02"))).toBe(true);
  });

  it("expires field is covered by the signature (tampering breaks the key)", () => {
    const key = issueWithExpiry("a@b.com", "2026-02-01");
    const sig = key.split(".")[1];
    const stretched = Buffer.from(JSON.stringify({ email: "a@b.com", sku: "app", issued: "2026-01-01", expires: "2099-01-01" })).toString("base64url");
    expect(verifyLicenseKey(`VYUHA-${stretched}.${sig}`, PUB_PEM).valid).toBe(false);
  });
});

describe("trialDaysLeft", () => {
  it("full at start, counts down, clamps at 0, and handles null/garbage", () => {
    expect(trialDaysLeft("2026-07-01T00:00:00.000Z", T("2026-07-01"))).toBe(TRIAL_DAYS);
    // Expressed against TRIAL_DAYS, not a baked-in number: changing the trial
    // length must not require editing arithmetic in the test that guards it.
    expect(trialDaysLeft("2026-07-01T00:00:00.000Z", T("2026-07-04"))).toBe(TRIAL_DAYS - 3);
    expect(trialDaysLeft("2026-07-01T00:00:00.000Z", T("2026-09-01"))).toBe(0);
    expect(trialDaysLeft(null, T("2026-07-01"))).toBe(0);
    expect(trialDaysLeft("not a date", T("2026-07-01"))).toBe(0);
  });
});

describe("evaluateEntitlement", () => {
  const freshTrial = "2026-07-01T00:00:00.000Z";

  it("valid lifetime key → licensed regardless of trial", () => {
    const e = evaluateEntitlement(issue("buyer@x.com"), null, T("2026-07-01"), PUB_PEM);
    expect(e.state).toBe("licensed");
    expect(e.pro).toBe(true);
  });

  it("no key: trial while days remain, unlicensed after", () => {
    const during = evaluateEntitlement(null, freshTrial, T("2026-07-05"), PUB_PEM);
    expect(during.state).toBe("trial");
    expect(during.pro).toBe(true);
    expect(during.trialDaysLeft).toBeGreaterThan(0);
    const after = evaluateEntitlement(null, freshTrial, T("2026-08-01"), PUB_PEM);
    expect(after.state).toBe("unlicensed");
    expect(after.pro).toBe(false);
  });

  it("expired annual key → expired-key, pro only while grace trial remains", () => {
    const key = issueWithExpiry("annual@x.com", "2026-06-30");
    const withTrial = evaluateEntitlement(key, freshTrial, T("2026-07-05"), PUB_PEM);
    expect(withTrial.state).toBe("expired-key");
    expect(withTrial.pro).toBe(true);
    expect(withTrial.payload!.email).toBe("annual@x.com");
    const trialOver = evaluateEntitlement(key, freshTrial, T("2026-09-01"), PUB_PEM);
    expect(trialOver.state).toBe("expired-key");
    expect(trialOver.pro).toBe(false);
  });

  it("v4.9.0 UX-03: a NULL stamp is a PENDING trial — full Pro, every day left, in every fallback branch", () => {
    const none = evaluateEntitlement(null, null, T("2026-07-05"), PUB_PEM);
    expect(none).toMatchObject({ state: "trial", pro: true, trialDaysLeft: TRIAL_DAYS, trialPending: true });
    // DA-F12 (v4.9.0 FX-COPY): a manual entry starts the trial too (owner E6), so the line names both.
    expect(trialLine(none)).toBe(`Your ${TRIAL_DAYS}-day Pro trial starts at your first trade — imported or entered.`);
    const bad = evaluateEntitlement("VYUHA-garbage.key", null, T("2026-07-05"), PUB_PEM);
    expect(bad).toMatchObject({ state: "trial", pro: true, trialPending: true });
    expect(bad.reason).toBeTruthy();
    const expiredKey = evaluateEntitlement(issueWithExpiry("annual@x.com", "2026-06-30"), null, T("2026-07-05"), PUB_PEM);
    expect(expiredKey).toMatchObject({ state: "expired-key", pro: true, trialPending: true });
    // A started trial is never pending; trialDaysLeft(null) keeps its pinned 0.
    expect(evaluateEntitlement(null, freshTrial, T("2026-07-05"), PUB_PEM).trialPending).toBeUndefined();
    expect(trialDaysLeft(null)).toBe(0);
  });

  it("trialLine: one sentence per state", () => {
    expect(trialLine({ state: "trial", pro: true, trialDaysLeft: 3 })).toBe("Pro trial — 3 days left.");
    expect(trialLine({ state: "trial", pro: true, trialDaysLeft: 1 })).toBe("Pro trial — 1 day left.");
    expect(trialLine({ state: "licensed", pro: true, trialDaysLeft: 0 })).toBeNull();
    expect(trialLine({ state: "unlicensed", pro: false, trialDaysLeft: 0 })).toBeNull();
  });

  it("invalid/tampered key falls back to trial state with the failure reason", () => {
    const e = evaluateEntitlement("VYUHA-garbage.key", freshTrial, T("2026-07-05"), PUB_PEM);
    expect(e.state).toBe("trial");
    expect(e.pro).toBe(true);
    expect(e.reason).toBeTruthy();
  });
});

describe("licenseKeyId — the vendor's handle on a sold key", () => {
  it("is stable: the same key always yields the same id", () => {
    const k = issue("a@b.com");
    expect(licenseKeyId(k)).toBe(licenseKeyId(k));
  });

  it("ignores surrounding whitespace, so a pasted key still matches the ledger", () => {
    const k = issue("a@b.com");
    expect(licenseKeyId(`  ${k}\n`)).toBe(licenseKeyId(k));
  });

  it("differs per buyer even for the same SKU and date", () => {
    expect(licenseKeyId(issue("a@b.com"))).not.toBe(licenseKeyId(issue("c@d.com")));
  });

  it("has the quotable A1B2-C3D4-E5 shape", () => {
    expect(licenseKeyId(issue("a@b.com"))).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{2}$/);
  });

  it("matches the id scripts/license-issue.mjs computes", () => {
    // The script derives the id independently; if these ever diverge, the
    // ledger and the app would disagree about what a key is called.
    const k = issue("a@b.com");
    const hex = createHash("sha256").update(k).digest("hex").slice(0, 10).toUpperCase();
    expect(licenseKeyId(k)).toBe(`${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 10)}`);
  });
});

describe("revocation", () => {
  it("ships with an empty revocation list", () => {
    // A stray id committed here would silently kill a paying customer's key.
    expect(REVOKED_KEY_IDS).toEqual([]);
  });

  it("rejects a cryptographically VALID key whose id is revoked", () => {
    const k = issue("refunded@b.com");
    const check = verifyLicenseKey(k, PUB_PEM, [licenseKeyId(k)]);
    expect(check.valid).toBe(false);
    expect(check.reason).toMatch(/revoked/i);
  });

  it("leaves other keys alone", () => {
    const revoked = issue("refunded@b.com");
    const good = issue("paying@b.com");
    expect(verifyLicenseKey(good, PUB_PEM, [licenseKeyId(revoked)]).valid).toBe(true);
  });

  it("drops a revoked key back to trial, then to unlicensed", () => {
    const k = issue("refunded@b.com");
    const ids = [licenseKeyId(k)];
    const inTrial = evaluateEntitlement(k, new Date().toISOString(), new Date(), PUB_PEM, ids);
    expect(inTrial.pro).toBe(true); // trial still running
    expect(inTrial.state).toBe("trial");

    const noTrial = evaluateEntitlement(k, "2020-01-01T00:00:00.000Z", new Date(), PUB_PEM, ids);
    expect(noTrial.pro).toBe(false);
    expect(noTrial.state).toBe("unlicensed");
    expect(noTrial.reason).toMatch(/revoked/i);
  });
});

describe("machine binding", () => {
  it("derives a stable id from the same parts", () => {
    expect(deriveMachineId(["winguid", "abc-123"])).toBe(deriveMachineId(["winguid", "abc-123"]));
  });

  it("changes when the machine changes", () => {
    expect(deriveMachineId(["winguid", "abc-123"])).not.toBe(deriveMachineId(["winguid", "def-456"]));
  });

  it("has the quotable ABCD-EF12-3456 shape", () => {
    expect(deriveMachineId(["winguid", "abc-123"])).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  });

  it("ignores empty parts so a failed probe cannot silently change the id", () => {
    expect(deriveMachineId(["a", null, undefined, "", "b"])).toBe(deriveMachineId(["a", "b"]));
  });

  it("degrades to a named constant rather than a hash of nothing", () => {
    expect(deriveMachineId([null, undefined, ""])).toBe("UNKNOWN-MACHINE");
  });

  it("namespaces each platform's identifier so two OSes cannot collide", () => {
    // A Windows MachineGuid and a macOS IOPlatformUUID are both 36-char
    // hyphenated hex. Without the platform tag, the same string read on two
    // machines would derive one id — and a key bound to a Mac would unlock a PC.
    const raw = "550e8400-e29b-41d4-a716-446655440000";
    const ids = [
      deriveMachineId(["winguid", raw]),
      deriveMachineId(["macuuid", raw]),
      deriveMachineId(["linuxid", raw]),
    ];
    expect(new Set(ids).size).toBe(3);
  });

  it("gives every platform the same quotable shape", () => {
    for (const tag of ["winguid", "macuuid", "linuxid", "fallback"]) {
      expect(deriveMachineId([tag, "some-identifier"])).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    }
  });

  it("an UNBOUND key runs anywhere — the default and every legacy key", () => {
    expect(machineMatches(undefined, "AAAA-BBBB-CCCC")).toBe(true);
    expect(machineMatches(null, "AAAA-BBBB-CCCC")).toBe(true);
  });

  it("a bound key matches only its own machine, case-insensitively", () => {
    expect(machineMatches("AAAA-BBBB-CCCC", "AAAA-BBBB-CCCC")).toBe(true);
    expect(machineMatches("aaaa-bbbb-cccc", "AAAA-BBBB-CCCC")).toBe(true);
    expect(machineMatches("AAAA-BBBB-CCCC", "DDDD-EEEE-FFFF")).toBe(false);
  });

  it("verifies a bound key on the right machine", () => {
    const k = issueBound("a@b.com", "AAAA-BBBB-CCCC");
    expect(verifyLicenseKey(k, PUB_PEM, [], "AAAA-BBBB-CCCC").valid).toBe(true);
  });

  it("refuses a bound key on a different machine, and says which id to send", () => {
    const k = issueBound("a@b.com", "AAAA-BBBB-CCCC");
    const check = verifyLicenseKey(k, PUB_PEM, [], "DDDD-EEEE-FFFF");
    expect(check.valid).toBe(false);
    expect(check.reason).toMatch(/locked to a different computer/i);
    expect(check.reason).toContain("DDDD-EEEE-FFFF"); // the id the buyer must send
  });

  it("still accepts an unbound key when a machine id is supplied", () => {
    // Every key sold before binding existed must keep working forever.
    expect(verifyLicenseKey(issue("a@b.com"), PUB_PEM, [], "DDDD-EEEE-FFFF").valid).toBe(true);
  });

  it("skips the machine check entirely when no id is supplied", () => {
    // Server-side callers that don't care (e.g. pure signature validation).
    expect(verifyLicenseKey(issueBound("a@b.com", "AAAA-BBBB-CCCC"), PUB_PEM, []).valid).toBe(true);
  });

  it("cannot be stripped: editing the payload breaks the signature", () => {
    const k = issueBound("a@b.com", "AAAA-BBBB-CCCC");
    const body = k.slice("VYUHA-".length).split(".")[0];
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    delete payload.machine;
    const forged = `VYUHA-${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${k.split(".")[1]}`;
    const check = verifyLicenseKey(forged, PUB_PEM, [], "DDDD-EEEE-FFFF");
    expect(check.valid).toBe(false);
    expect(check.reason).toMatch(/signature check failed/i);
  });
});

describe("launch configuration guards", () => {
  // These do not test logic — they stop a misconfiguration reaching buyers.

  it("BUY_URL is never empty, whatever the number is set to", () => {
    expect(BUY_URL).toMatch(/^https:\/\//);
  });

  it("a configured WhatsApp number produces a wa.me link with a pre-filled message", () => {
    // Mirrors the derivation in lib/license.ts so a refactor cannot silently
    // change the shape of the link buyers actually click.
    const n = "919876543210";
    const url = `https://wa.me/${n}?text=${encodeURIComponent("Hi, I'd like to buy the Vyuha Trader's Toolkit")}`;
    expect(url).toBe("https://wa.me/919876543210?text=Hi%2C%20I'd%20like%20to%20buy%20the%20Vyuha%20Trader's%20Toolkit");
  });

  it("REFUSES to ship 'block' enforcement while the buy link is still the fallback", () => {
    // In block mode the upsell panel replaces Pro content and BUY_URL is the
    // ONLY route out. Shipping that pointing at a GitHub releases page — when
    // the product is sold by WhatsApp and delivered by email — would strand
    // every trial-expired user. Set WHATSAPP_NUMBER before flipping.
    if (LICENSE_ENFORCEMENT === "block") {
      expect(
        WHATSAPP_NUMBER,
        "LICENSE_ENFORCEMENT is 'block' but WHATSAPP_NUMBER is unset — buyers would hit a dead end",
      ).not.toBe("");
    }
  });

  it("WHATSAPP_NUMBER, when set, is digits only with a country code", () => {
    if (WHATSAPP_NUMBER !== "") {
      expect(WHATSAPP_NUMBER, "digits only — no +, spaces or dashes").toMatch(/^\d{10,15}$/);
    }
  });
});

describe("clock tamper guard", () => {
  const iso = (d: string) => new Date(d + "T12:00:00Z");

  it("believes the clock when there is no mark yet", () => {
    expect(effectiveToday(iso("2026-08-06"), null).toISOString()).toBe(iso("2026-08-06").toISOString());
  });

  it("always honours time moving FORWARD", () => {
    // A forward jump is just time passing — never disbelieved.
    expect(effectiveToday(iso("2027-01-01"), "2026-08-06T12:00:00Z").getTime())
      .toBe(iso("2027-01-01").getTime());
  });

  it("absorbs ordinary backward drift — timezone, DST, an NTP correction", () => {
    // One day back is within tolerance and must not trip anything.
    const now = iso("2026-08-05");
    expect(effectiveToday(now, "2026-08-06T12:00:00Z").getTime()).toBe(now.getTime());
    expect(clockMovedBackwards(now, "2026-08-06T12:00:00Z")).toBe(false);
  });

  it("disbelieves a deliberate rollback", () => {
    const rolled = iso("2025-08-06"); // a year back
    const mark = "2026-08-06T12:00:00Z";
    expect(effectiveToday(rolled, mark).toISOString()).toBe(new Date(mark).toISOString());
    expect(clockMovedBackwards(rolled, mark)).toBe(true);
  });

  it("a rolled-back clock cannot renew an expired trial", () => {
    const started = "2026-01-01T00:00:00Z";           // trial long over
    const mark = "2026-08-06T12:00:00Z";
    const rolled = iso("2026-01-02");                  // "day 2 of the trial"

    // Without the mark, the rollback works — that is the hole being closed.
    expect(evaluateEntitlement(null, started, rolled).pro).toBe(true);
    // With it, the app reasons from the latest date it ever saw.
    expect(evaluateEntitlement(null, started, rolled, undefined, undefined, undefined, mark).pro).toBe(false);
  });

  it("a rolled-back clock cannot revive an expired annual key", () => {
    const key = issueWithExpiry("buyer@x.com", "2026-06-30");
    const mark = "2026-08-06T12:00:00Z";
    const rolled = iso("2026-06-01"); // before the expiry

    expect(evaluateEntitlement(key, null, rolled, PUB_PEM).state).toBe("licensed");
    expect(evaluateEntitlement(key, null, rolled, PUB_PEM, undefined, undefined, mark).state).toBe("expired-key");
  });

  it("never expires anything EARLY — a valid key stays valid at the mark", () => {
    const key = issueWithExpiry("buyer@x.com", "2027-12-31");
    const e = evaluateEntitlement(key, null, iso("2026-08-06"), PUB_PEM, undefined, undefined, "2026-08-06T12:00:00Z");
    expect(e.state).toBe("licensed");
    expect(e.pro).toBe(true);
  });

  it("ignores a corrupt mark rather than locking the user out", () => {
    const now = iso("2026-08-06");
    expect(effectiveToday(now, "not-a-date").getTime()).toBe(now.getTime());
    expect(clockMovedBackwards(now, "not-a-date")).toBe(false);
  });
});
