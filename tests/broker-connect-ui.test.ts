import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AUTH_REENROL_CTA,
  KEY_KEPT_PLACEHOLDER,
  PICK_ACCOUNT_FIRST,
  PULL_FORCE_ROUTE_TAIL,
  SETTINGS_INTEGRATIONS_HREF,
  TOKEN_EXPIRY_SEEN_KEY,
  openAlgoBlockedNotice,
  openAlgoClosedReason,
} from "@/components/import/broker-connect";

/**
 * Source-level pins on components/import/broker-connect.tsx (v3.8 Wave 3).
 *
 * vitest runs in node with no DOM, so the component cannot be rendered here;
 * what CAN be pinned is that the wiring the owner ruled on (2026-09-04) is
 * present in the source — the pure gate is the gate, the placeholder is a
 * sentence and never a value shape, every row carries the mode label, the
 * expiry pop-up's storage key exists and every storage access is guarded.
 * Behaviour under a browser is e2e/z-broker-connect.spec.ts.
 */
// CRLF on disk (Windows checkout) — normalise so multi-line pins match either way.
const SRC = fs
  .readFileSync(path.join(process.cwd(), "components", "import", "broker-connect.tsx"), "utf8")
  .replace(/\r\n/g, "\n");

/** The source between two unique anchors — a named block, so a failure says WHERE. */
function between(start: string, end: string): string {
  const a = SRC.indexOf(start);
  expect(a, `anchor not found: ${start}`).toBeGreaterThan(-1);
  const b = SRC.indexOf(end, a + start.length);
  expect(b, `end anchor not found after ${start}: ${end}`).toBeGreaterThan(-1);
  return SRC.slice(a, b);
}

describe("the pure gate module is the gate", () => {
  it("imports saveDisabled, connectionModeLabel and saveTargetLabel from broker-connect-gate", () => {
    const m = SRC.match(/import \{([^}]*)\} from "@\/components\/import\/broker-connect-gate";/);
    expect(m, "no import from the gate module").not.toBeNull();
    for (const name of ["saveDisabled", "connectionModeLabel", "saveTargetLabel"]) {
      expect(m![1]).toContain(name);
    }
  });

  it("calls all three", () => {
    expect(SRC).toMatch(/\bsaveDisabled\(\{/);
    expect(SRC).toMatch(/\bconnectionModeLabel\(/);
    expect(SRC).toMatch(/\bsaveTargetLabel\(/);
  });

  it("the Save button's disabled prop IS the gate call — the inline rule is gone", () => {
    // The v3.7.1 inline expression's opening — `!apiKey` alone was the bug.
    expect(SRC).not.toMatch(/busy != null \|\| !apiKey \|\|/);
    const btn = between("onClick={save}", '{busy === "save"');
    // `[\s\S]*` between `disabled={` and `saveDisabled({` accepted ANYTHING in
    // the gap, so re-inserting the v3.7.1 inline rule on its own line passed
    // this pin. Read the gap and require it to be EXACTLY the account guard.
    const at = btn.indexOf("disabled={");
    expect(at, "the Save button has no disabled prop").toBeGreaterThan(-1);
    const call = btn.indexOf("saveDisabled({", at);
    expect(call, "the disabled prop does not call the gate").toBeGreaterThan(-1);
    const gap = btn.slice(at + "disabled={".length, call);
    expect(gap.replace(/\s+/g, " ").trim(), "the disabled prop carries a rule the gate module does not own").toBe("pickMissing ||");
    expect(btn).toMatch(/saveDisabled\(\{[\s\S]*hasSavedRow: saveTargetConn != null/);
  });
});

describe("the key box placeholder is a sentence, never a value shape", () => {
  it("no literal 1000000009 remains anywhere", () => {
    expect(SRC).not.toContain("1000000009");
  });

  it("with no saved row, Dhan's placeholder is the field label", () => {
    const dhan = between('label: "Dhan",', "needsToken: true,");
    expect(dhan).toContain('keyLabel: "Client ID"');
    expect(dhan).toContain('keyPlaceholder: "Client ID"');
  });

  it("with a saved row, the placeholder is the leave-blank sentence — not the masked key", () => {
    expect(KEY_KEPT_PLACEHOLDER).toBe("saved — leave blank to keep");
    expect(SRC).toContain("placeholder={saveTargetConn ? KEY_KEPT_PLACEHOLDER : spec.keyPlaceholder}");
    expect(SRC).not.toMatch(/placeholder=\{saveTargetConn \? saveTargetConn\.apiKeyMasked/);
  });
});

describe("the mode label is on EVERY connection row and the single badge", () => {
  /** A rendered row block: keyed per (account, broker) and ending in its own Disconnect button. */
  function rowBlocks(): string[] {
    const key = "key={`${c.accountId}:${c.broker}`}";
    const blocks: string[] = [];
    let i = SRC.indexOf(key);
    while (i !== -1) {
      const next = SRC.indexOf(key, i + key.length);
      const end = SRC.indexOf("Disconnect\n", i);
      // A block is a ROW only if its Disconnect comes before the next key
      // (the expiry dialog reuses the key shape and has no Disconnect).
      if (end !== -1 && (next === -1 || end < next)) blocks.push(SRC.slice(i, end));
      i = next;
    }
    return blocks;
  }

  it("two row lists exist (OpenAlgo instances, per-account rows), each rendering the ModeBadge", () => {
    const blocks = rowBlocks();
    expect(blocks).toHaveLength(2);
    for (const b of blocks) expect(b).toContain("<ModeBadge conn={c} />");
  });

  it("the single-connection header badge carries it too", () => {
    const header = between("brokerConns.length === 1 && conn && (", "brokerConns.length > 1 && (");
    expect(header).toContain("<ModeBadge conn={conn} />");
  });

  it("ModeBadge is connectionModeLabel, localised, in a highlighted pill", () => {
    const label = between("function modeLabelOf(", "function ModeBadge(");
    expect(label).toMatch(/connectionModeLabel\(\s*\{[^}]*\},\s*formatTs,?\s*\)/);
    const badge = between("function ModeBadge(", "function readExpirySeen(");
    expect(badge).toContain("modeLabelOf(conn)");
    expect(badge).toMatch(/<Badge variant=\{variant\}/);
    expect(badge).toContain('data-testid="connection-mode"');
  });
});

describe("the one-time expired-token pop-up", () => {
  it("uses the vyuha- kebab storage key, and the key string is in the source", () => {
    expect(TOKEN_EXPIRY_SEEN_KEY).toBe("vyuha-token-expiry-seen");
    expect(SRC).toContain('"vyuha-token-expiry-seen"');
  });

  it("every localStorage / writeStored access sits inside a try block", () => {
    const accesses = [...SRC.matchAll(/localStorage\.|writeStored\(/g)].map((m) => m.index!);
    expect(accesses.length).toBeGreaterThanOrEqual(2);
    for (const idx of accesses) {
      const lastTry = SRC.lastIndexOf("try {", idx);
      const lastCatch = SRC.lastIndexOf("} catch", idx);
      expect(lastTry, `unguarded storage access at offset ${idx}`).toBeGreaterThan(lastCatch);
    }
  });

  it("is a Dialog keyed on the unseen-expired list, and closing it marks the pair seen", () => {
    const dlg = between("open={expiryPrompt != null}", "</Dialog>");
    expect(dlg).toContain("markExpirySeen(expiryPrompt)");
    expect(dlg).toContain("TOKEN_EXPIRED_TITLE");
    expect(dlg).toContain("tokenExpiredMessage(");
    // The identity of a dead token is (broker, tokenExpiresAt).
    expect(SRC).toContain("`${c.broker}@${c.tokenExpiresAt}`");
    // Trigger: a pasted token whose exp is behind us — never a TOTP row.
    expect(between("function tokenExpired(", "function formatTs(")).toContain('c.authMode !== "token"');
  });

  it("is set from the fetch callbacks, never from an effect", () => {
    const effect = between("useEffect(() => {", "}, []);");
    expect(effect).toContain("setExpiryPrompt(dead)");
    expect(effect).not.toMatch(/setDhanTotp/);
    expect((SRC.match(/setExpiryPrompt\(dead\)/g) ?? []).length).toBe(2); // initial load + refresh()
  });
});

describe("the 'not yet verified' badge follows UNVERIFIED_PULL_BROKERS (seam D-C6-1)", () => {
  it("is DERIVED from the row's `unverified`, else the list — never from the tab — and the intro names the list", () => {
    expect(SRC).toContain("const pullUnverified = pullSheet != null && (conn?.unverified ?? UNVERIFIED_PULL_BROKERS.includes(active));");
    expect(between('{pullUnverified && (', "</Badge>")).toContain('data-testid="pull-unverified"');
    expect(SRC).not.toMatch(/\{pullSheet && \(\s*<Badge/);
    expect(SRC).not.toContain("the last three");
    expect(SRC).toMatch(/PULL_BROKERS\.filter\(\(b\) => UNVERIFIED_PULL_BROKERS\.includes\(b\)\)/);
    expect(between("are wired for live API pulls", "{openalgoAvailable")).toContain("{unverifiedPullClause}");
  });
});

describe("Dhan's TOTP toggle is DERIVED from the saved row", () => {
  it("no boolean useState for the mode; the user's pick overrides the row's authMode", () => {
    expect(SRC).not.toMatch(/\[dhanTotpMode, setDhanTotpMode\] = useState/);
    expect(SRC).toContain('const dhanTotpMode = dhanTotpPick ?? saveTargetConn?.authMode === "totp";');
    // switchBroker returns it to "follow the row", not to false.
    expect(between("function switchBroker(", "setMsg(null);")).toContain("setDhanTotpPick(null)");
  });
});

describe("the unreadable-enrolment warning and the visible remove button", () => {
  it("renders the server's authWarning prominently with the re-enrol call to action and the clear action", () => {
    const block = between('data-testid="auth-unreadable"', "</div>\n        )}");
    expect(block).toContain("saveTargetConn.authWarning");
    expect(block).toContain("AUTH_REENROL_CTA");
    expect(block).toContain("onClick={clearAuthEnrollment}");
    expect(AUTH_REENROL_CTA).toMatch(/enrol again/);
  });

  it("no removal button is a ghost any more; the Dhan one is labelled from the mode", () => {
    expect(SRC).not.toMatch(/variant="ghost" onClick=\{clearAuthEnrollment\}/);
    expect((SRC.match(/variant="secondary" onClick=\{clearAuthEnrollment\}/g) ?? []).length).toBe(3);
    expect(SRC).toMatch(/saveTargetConn\.authMode === "totp"\s*\? "Remove PIN \+ TOTP enrolment/);
  });
});

describe("the All-accounts save names the account", () => {
  it("with 2+ accounts there is NO default pick, and the button waits on one", () => {
    expect(SRC).toContain("useState<number>(needsPick ? 0 : writeAccounts[0]?.id ?? 0)");
    expect(SRC).toContain("const pickMissing = needsPick && saveAccountId === 0;");
    const btn = between("onClick={save}", "{/* With several accounts connected");
    expect(btn).toMatch(/disabled=\{\s*pickMissing \|\|/);
    expect(btn).toContain("? PICK_ACCOUNT_FIRST");
    expect(PICK_ACCOUNT_FIRST).toBe("Pick an account first");
  });

  it("the picker gets an explicit empty row (id 0 — the aggregate, never a write target) and says 'Saving to <name>'", () => {
    expect(SRC).toContain("[{ id: 0, name: PICK_ACCOUNT_PLACEHOLDER }, ...writeAccounts]");
    expect(SRC).toContain("saveTargetLabel(pickerAccounts, savePick, 0)");
    expect((SRC.match(/Saving to \{saveTarget\}/g) ?? []).length).toBe(2); // beside the picker + beside the button
  });
});

/**
 * R48 — "last pull" printed the server's UTC ISO clock with the T swapped out
 * (`2026-09-10 20:00`): no zone stated, five and a half hours from the IST the
 * rest of the card speaks. formatTs is already pinned in
 * broker-connect-copy.test.ts; what can go red here is the call site.
 */
describe("every 'last pull' stamp is the one IST formatter (R48)", () => {
  it("no row prints the raw UTC ISO clock", () => {
    expect(SRC).not.toContain("lastPullAt.slice(0, 16)");
  });

  it("all three sites — OpenAlgo rows, per-account rows, the single row — go through formatTs", () => {
    expect(SRC.match(/last pull \{formatTs\(c\.lastPullAt\)\}/g) ?? []).toHaveLength(2);
    expect(SRC.match(/last pull \{formatTs\(conn\.lastPullAt\)\}/g) ?? []).toHaveLength(1);
  });
});

/**
 * Seam D1 (v4.3.0 fix wave 2F) — the call sites of the pure copy pinned in
 * broker-connect-copy.test.ts. Before: the 409 kept only `collisions` (the
 * route's `message` was dropped), the badge was an inline ternary ending in
 * "partial overlap", and the "Different sources …" lead and the "same trades
 * from another source" footer rendered for every collision.
 */
describe("the collision dialog renders the pure copy (seam D1)", () => {
  it("a needsForce 409 keeps the route's message beside the collisions", () => {
    const branch = between("if (res?.status === 409 && data.needsForce) {", "await fail(res, data");
    expect(branch).toContain("setCollisionPrompt({ brokerId, accountId, collisions: (data.collisions ?? []) as CollisionLite[], message: data.message });");
  });

  it("the badge is collisionBadge(…kind), and 'partial overlap' is written once — inside it", () => {
    const dialog = between("{/* Blocked-commit dialog", "{/* Zerodha daily-login dialog");
    // W2N (D8): one listed ROW can carry two blockers (today's earlier pull AND
    // an older file), so the badge is written once per entry of the row — `e`,
    // the row's own collision and each of its `also`, never a re-typed label.
    // v4.7.0 C6: the row's own `monthOnly` rides along (a month-level contract match).
    expect(dialog).toContain("{collisionBadge(e.kind, e.monthOnly)}");
    expect(dialog).toContain("{[c, ...(c.also ?? [])].map((e, j) => (");
    expect(SRC.match(/"partial overlap"/g) ?? []).toHaveLength(1);
    expect(SRC.match(/Different sources state the same trade/g) ?? []).toHaveLength(1);
  });

  it("the lead, the route's sentence and the other-source footer all come from collisionDialogCopy", () => {
    expect(SRC).toContain("const collisionCopy = collisionPrompt && !collisionPrompt.nothingNew ? collisionDialogCopy(collisionPrompt) : null;");
    const dialog = between("{/* Blocked-commit dialog", "{/* Zerodha daily-login dialog");
    expect(dialog).toContain(": collisionCopy?.description}");
    expect(dialog).toMatch(/\{collisionCopy\?\.serverMessage && \(\s*<p[^>]*>\{collisionCopy\.serverMessage\}<\/p>/);
    expect(dialog).toMatch(/\{collisionCopy\?\.otherSourceFooter && \(\s*<p[^>]*>\s*If this pull is the <b>same trades from another source<\/b>/);
  });

  it("the tail the card strips is the one the route appends", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "app", "api", "import", "broker", "route.ts"), "utf8");
    expect(route).toContain(`\`\${pre.crossSource.message}${PULL_FORCE_ROUTE_TAIL}\``);
  });
});

/**
 * v4.7.0 audit UJ-2 — a CLOSED OpenAlgo gate no longer makes saved instances
 * vanish: the route's `openalgo.reason` (its documented contract) is shown with
 * the Settings path, and the instances stay listed. Someone with no saved
 * instance still sees no OpenAlgo teaser.
 */
describe("UJ-2 — the closed OpenAlgo gate says why, and keeps the saved instances in view", () => {
  const OFF = "The OpenAlgo integration is off. Turn it on in Settings → Integrations after reading what it does.";
  const STALE = "The OpenAlgo disclosure has changed since you accepted it. Open Settings → Integrations and read it again to continue.";

  it("openAlgoClosedReason reads GET's closed shape and nothing else", () => {
    expect(openAlgoClosedReason({ available: false, reason: OFF })).toBe(OFF);
    expect(openAlgoClosedReason({ available: false, reason: `  ${STALE} ` })).toBe(STALE);
    expect(openAlgoClosedReason({ available: true })).toBeNull();
    expect(openAlgoClosedReason({ available: true, reason: OFF })).toBeNull();
    expect(openAlgoClosedReason({ available: false })).toBeNull();
    expect(openAlgoClosedReason({ available: false, reason: "  " })).toBeNull();
    expect(openAlgoClosedReason(undefined)).toBeNull();
  });

  it("openAlgoBlockedNotice: the reason only when closed AND at least one instance is saved", () => {
    expect(openAlgoBlockedNotice(false, STALE, 1)).toBe(STALE);
    expect(openAlgoBlockedNotice(false, OFF, 2)).toBe(OFF);
    expect(openAlgoBlockedNotice(false, OFF, 0), "no saved instance → no teaser").toBeNull();
    expect(openAlgoBlockedNotice(true, OFF, 1), "an open gate shows the tab instead").toBeNull();
    expect(openAlgoBlockedNotice(false, null, 1)).toBeNull();
  });

  it("both GET callbacks store the reason beside `available`, and the notice is DERIVED at render", () => {
    expect(SRC.match(/setOpenalgoAvailable\(Boolean\((data|d)\.openalgo\?\.available\)\);\n\s+setOpenalgoReason\(openAlgoClosedReason\(\1\.openalgo\)\);/g) ?? []).toHaveLength(2);
    expect(SRC).toContain("const openalgoBlocked = openAlgoBlockedNotice(openalgoAvailable, openalgoReason, openAlgoConns.length);");
  });

  it("the notice renders the reason, links Settings → Integrations, and lists every saved instance", () => {
    const block = between("{openalgoBlocked && (", "{/* v4.7.0 C6 (ruling B2 / owner Q4)");
    expect(block).toContain('data-testid="openalgo-blocked"');
    expect(block).toContain("{openalgoBlocked}");
    expect(block).toContain("<Link href={SETTINGS_INTEGRATIONS_HREF}");
    expect(block).toContain("{openAlgoConns.map((c) => {");
    expect(block).toContain("{c.openalgoHost ?? \"host unknown\"} · key {c.apiKeyMasked}");
    expect(SETTINGS_INTEGRATIONS_HREF).toBe("/settings#settings-integrations");
    const settings = fs.readFileSync(path.join(process.cwd(), "app", "(app)", "settings", "page.tsx"), "utf8");
    expect(settings).toContain('<Section id="settings-integrations">');
  });
});

/**
 * v4.7.0 audit UJ-7 (review R10) — an adopted streaming address must not ride
 * a save to a DIFFERENT instance. A host change clears the box to "" (the save
 * sends it; the route clears the stored address); a broker change clears it to
 * null (the save omits it; the route keeps that broker's instance's own).
 */
describe("UJ-7 — the streaming address is cleared in the host and broker onChange handlers", () => {
  it("host onChange → setWsUrl(\"\")", () => {
    const host = between('id="openalgo-host"', "placeholder={OPENALGO_DEFAULT_HOST}");
    expect(host).toMatch(/onChange=\{\(e\) => \{\s*setHost\(e\.target\.value\);\s*setWsUrl\(""\);\s*\}\}/);
  });

  it("broker onChange → setWsUrl(null)", () => {
    const sel = between('id="openalgo-underlying-broker"', "Which broker is it connected to?");
    expect(sel).toMatch(/onChange=\{\(e\) => \{\s*setUnderlyingBroker\(e\.target\.value\);\s*setWsUrl\(null\);\s*\}\}/);
  });

  it("a cleared box reaches the save body the way R10 says: \"\" is sent, null is omitted", async () => {
    const { openAlgoSaveFields } = await import("@/components/import/broker-connect");
    expect(openAlgoSaveFields({ host: "http://127.0.0.1:5051", underlyingBroker: "dhan", wsUrl: "" })).toEqual({
      host: "http://127.0.0.1:5051",
      underlyingBroker: "dhan",
      wsUrl: "",
    });
    expect(openAlgoSaveFields({ host: "http://127.0.0.1:5051", underlyingBroker: "dhan", wsUrl: null })).not.toHaveProperty("wsUrl");
  });
});

/** v4.7.0 audit U-A1 — every C6 credential field (and the App Secret) is a labelled control. */
describe("U-A1 — htmlFor/id pairs on the C6 credential fields", () => {
  const IDS = ["broker-api-key", "broker-api-secret", "kotak-mobile", "kotak-ucc", "kotak-mpin", "kotak-totp-secret", "broker-login-paste", "openalgo-host", "openalgo-underlying-broker"];
  it.each(IDS)("%s: one <Label htmlFor> and one control id", (id) => {
    expect(SRC.match(new RegExp(`htmlFor="${id}"`, "g")) ?? []).toHaveLength(1);
    expect(SRC.match(new RegExp(`\\bid="${id}"`, "g")) ?? []).toHaveLength(1);
  });

  it("the App Secret / API secret label is the one bound to the secret input", () => {
    expect(SRC).toContain('<Label htmlFor="broker-api-secret">{active === "fyers" ? "App Secret" : "API secret"}</Label>');
  });
});
