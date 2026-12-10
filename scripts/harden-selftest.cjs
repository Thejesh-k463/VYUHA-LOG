/**
 * Behavioural self-test of the licence module inside ONE built server chunk.
 *
 *   <shipped node> scripts/harden-selftest.cjs <nextDir> <chunkRel> <marker> [moduleIds,comma-separated]
 *
 * The caller sets cwd and VYUHA_DB_PATH to a temp folder: on the server-render
 * tree the licence module is merged with lib/queries/license.ts, so loading it
 * loads lib/db, which creates its database file on import. Run with cwd inside
 * the bundle, that file landed IN the bundle (found on the first trial run).
 *
 * Run by scripts/harden-desktop.mjs under the Node binary that SHIPS
 * (desktop-dist/node), twice per chunk: once on the original bytes (baseline —
 * it also reports the module id, which is found by the key marker in the
 * factory's text) and once after the hardened bytes are in place (the module id
 * is then passed in, because hardened text is unreadable by design). The two
 * `verdicts` objects must be identical, or the build stops.
 *
 * It loads the chunk through the bundle's own Turbopack runtime — the same path
 * the server takes — so "it loads and exports the same names" is not accepted
 * as proof; the functions are CALLED.
 *
 * Keys are made here from an ed25519 pair generated in this process. The
 * vendor's signing key and the sales ledger are never involved, and nothing
 * this file makes can unlock a shipped build: the embedded key rejects it
 * (that rejection is one of the vectors).
 */
// CommonJS on purpose: the bundle's Turbopack runtime and its chunks are
// CommonJS, and this file loads them with the same `require` the server uses.
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const [nextDirArg, chunkRelArg, marker, moduleIdArg] = process.argv.slice(2);
if (!nextDirArg || !chunkRelArg || !marker) {
  console.error("usage: harden-selftest.cjs <nextDir> <chunkRel> <marker> [moduleIds]");
  process.exit(2);
}
const nextDir = path.resolve(nextDirArg);
const chunkRel = chunkRelArg.replace(/\\/g, "/"); // e.g. server/chunks/ssr/x.js
const tree = path.posix.dirname(chunkRel);

/**
 * Every module id served by the factory that carries the key. Turbopack merges
 * modules: on the server-render tree ONE factory serves lib/license.ts,
 * lib/queries/license.ts and a third module under three ids, and only one of
 * those ids exposes the licence exports. So all of them are returned and the
 * exports are gathered across them.
 */
function findModuleIds() {
  const factories = require(path.join(nextDir, chunkRel));
  if (!Array.isArray(factories)) throw new Error(`${chunkRel} is not a Turbopack chunk (no module table)`);
  let ids = [];
  for (const el of factories) {
    if (typeof el === "number") ids.push(el);
    else {
      if (typeof el === "function" && String(el).includes(marker) && ids.length) return ids;
      ids = [];
    }
  }
  throw new Error(`no module in ${chunkRel} carries the licence key`);
}

const moduleIds = moduleIdArg !== undefined ? moduleIdArg.split(",").map(Number) : findModuleIds();

// WHICH KEY DOES THE CHECK ACTUALLY USE? Every vector that goes through the
// embedded key expects a refusal — and a transform that corrupted the embedded
// key would refuse too, with the same message, while refusing every paying
// customer's real key as well. So the signature primitive is observed: each
// public key handed to crypto.verify is hashed, and the caller requires the
// embedded-key path to have used exactly lib/license.ts's key, before AND after
// hardening. Installed before the bundle's modules are instantiated.
const seenKeys = [];
let watching = false;
const realVerify = crypto.verify;
crypto.verify = function (algorithm, data, key, signature, ...rest) {
  if (watching) {
    const pem = typeof key === "string" ? key : Buffer.isBuffer(key) ? key.toString("utf8") : null;
    seenKeys.push(pem === null ? "not-a-pem" : crypto.createHash("sha256").update(pem.replace(/\r\n/g, "\n")).digest("hex"));
  }
  return realVerify.call(this, algorithm, data, key, signature, ...rest);
};
const keysUsedBy = (fn) => {
  seenKeys.length = 0;
  watching = true;
  try {
    fn();
  } catch {
    /* the verdict is recorded elsewhere; here only the key matters */
  } finally {
    watching = false;
  }
  return [...seenKeys];
};

const runtime = require(path.join(nextDir, tree, "[turbopack]_runtime.js"))("server/_harden-selftest.js");
runtime.c(chunkRel); // the chunk under test registers FIRST, so its copy of the module is the one instantiated
for (const f of fs.readdirSync(path.join(nextDir, tree)).sort()) {
  if (!f.endsWith(".js") || f.startsWith("[turbopack]")) continue;
  const rel = `${tree}/${f}`;
  if (rel === chunkRel) continue;
  try {
    runtime.c(rel); // registration only — nothing runs until a module is instantiated
  } catch {
    /* a sibling chunk that cannot register is not this test's subject */
  }
}
const KNOWN = [
  "LICENSE_PUBLIC_KEY_PEM",
  "verifyLicenseKey",
  "evaluateEntitlement",
  "licenseKeyId",
  "trialDaysLeft",
  "renewalDaysLeft",
  "effectiveToday",
];
const lic = {};
const exportsById = {};
for (const id of moduleIds) {
  const ex = runtime.m(id).exports;
  exportsById[id] = Object.keys(ex).sort();
  for (const name of KNOWN) if (!(name in lic) && name in ex) lic[name] = ex[name];
}

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const pub = publicKey.export({ type: "spki", format: "pem" });
const mint = (payload) => {
  const raw = Buffer.from(JSON.stringify(payload), "utf8");
  return "VYUHA-" + raw.toString("base64url") + "." + crypto.sign(null, raw, privateKey).toString("base64url");
};
const base = { email: "selftest@example.invalid", sku: "app", issued: "2026-01-01" };
const good = mint({ ...base, expires: "2099-12-31" });
const perpetual = mint(base);
const expired = mint({ ...base, issued: "2020-01-01", expires: "2020-12-31" });
const bound = mint({ ...base, expires: "2099-12-31", machine: "SELFTEST-MACHINE-A" });
const [goodPayload, goodSig] = good.slice("VYUHA-".length).split(".");
const flip = (s) => (s.startsWith("A") ? "B" : "A") + s.slice(1);
const signatureTampered = `VYUHA-${goodPayload}.${flip(goodSig)}`;
const otherPayload = Buffer.from(JSON.stringify({ ...base, sku: "toolkit", expires: "2099-12-31" }), "utf8").toString("base64url");
const payloadTampered = `VYUHA-${otherPayload}.${goodSig}`;
const NOW = new Date("2026-12-10T10:00:00+05:30");
// lib/license.ts licenseKeyId, restated: a chunk may not export it, and the id of
// an ephemeral key must not appear in the compared output anyway.
const keyIdOf = (key) => {
  const hex = crypto.createHash("sha256").update(key.trim()).digest("hex").slice(0, 10).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 10)}`;
};

const plain = (fn) => {
  try {
    const r = fn();
    return r === undefined ? { undefined: true } : JSON.parse(JSON.stringify(r));
  } catch (e) {
    return { threw: String(e && e.message) };
  }
};
const has = (name) => typeof lic[name] === "function";

const verdicts = { exports: exportsById };
const called = [];
if (typeof lic.LICENSE_PUBLIC_KEY_PEM === "string") {
  verdicts.pemSha = crypto.createHash("sha256").update(lic.LICENSE_PUBLIC_KEY_PEM.replace(/\r\n/g, "\n")).digest("hex");
}
if (has("verifyLicenseKey")) {
  called.push("verifyLicenseKey");
  const v = lic.verifyLicenseKey;
  verdicts.verify = {
    garbage: plain(() => v("hello")),
    empty: plain(() => v("")),
    prefixOnly: plain(() => v("VYUHA-")),
    valid: plain(() => v(good, pub)),
    perpetual: plain(() => v(perpetual, pub)),
    expiredStillSigned: plain(() => v(expired, pub)),
    otherBuild: plain(() => v(good)), // against the EMBEDDED key: must fail
    signatureTampered: plain(() => v(signatureTampered, pub)),
    payloadTampered: plain(() => v(payloadTampered, pub)),
    revoked: plain(() => v(good, pub, [keyIdOf(good)])),
    machineMatch: plain(() => v(bound, pub, [], "SELFTEST-MACHINE-A")),
    machineMismatch: plain(() => v(bound, pub, [], "SELFTEST-MACHINE-B")),
    unboundOnAnyMachine: plain(() => v(good, pub, [], "SELFTEST-MACHINE-B")),
  };
}
if (has("evaluateEntitlement")) {
  called.push("evaluateEntitlement");
  const e = lic.evaluateEntitlement;
  verdicts.entitlement = {
    licensed: plain(() => e(good, null, NOW, pub, [])),
    expired: plain(() => e(expired, null, NOW, pub, [])),
    expiredInTrial: plain(() => e(expired, "2026-12-08T10:00:00+05:30", NOW, pub, [])),
    noKey: plain(() => e(null, null, NOW, pub, [])),
    noKeyInTrial: plain(() => e(null, "2026-12-08T10:00:00+05:30", NOW, pub, [])),
    noKeyTrialOver: plain(() => e(null, "2026-11-01T10:00:00+05:30", NOW, pub, [])),
    invalidKey: plain(() => e(signatureTampered, null, NOW, pub, [])),
    embeddedKeyRejects: plain(() => e(good, null, NOW)),
    machineMismatch: plain(() => e(bound, null, NOW, pub, [], "SELFTEST-MACHINE-B")),
  };
}
// The key the DEFAULT path verifies against (see the wrapper above).
verdicts.embeddedKeyUsed = {
  verify: has("verifyLicenseKey") ? keysUsedBy(() => lic.verifyLicenseKey(good)) : null,
  entitlement: has("evaluateEntitlement") ? keysUsedBy(() => lic.evaluateEntitlement(good, null, NOW)) : null,
};
if (has("licenseKeyId")) {
  called.push("licenseKeyId");
  verdicts.keyId = plain(() => lic.licenseKeyId("VYUHA-selftest.fixed"));
}
if (has("trialDaysLeft")) {
  called.push("trialDaysLeft");
  verdicts.trial = [null, "2026-12-08T10:00:00+05:30", "2026-11-01T10:00:00+05:30", "not a date"].map((s) =>
    plain(() => lic.trialDaysLeft(s, NOW)),
  );
}
if (has("renewalDaysLeft")) {
  called.push("renewalDaysLeft");
  verdicts.renewal = [{ ...base }, { ...base, expires: "2026-12-20" }, { ...base, expires: "2099-12-31" }].map((p) =>
    plain(() => lic.renewalDaysLeft(p, NOW)),
  );
}
if (has("effectiveToday")) {
  called.push("effectiveToday");
  verdicts.clock = [null, "2026-12-01T00:00:00+05:30", "2027-06-01T00:00:00+05:30"].map((h) =>
    plain(() => lic.effectiveToday(NOW, h).toISOString()),
  );
}

// Per-call cost of the check that runs on every render. Timing is NOT part of
// `verdicts` (it is never compared for equality); the caller applies a ceiling.
let perCallMicros = null;
const hot = has("evaluateEntitlement")
  ? () => lic.evaluateEntitlement(good, null, NOW, pub, [])
  : has("verifyLicenseKey")
    ? () => lic.verifyLicenseKey(good, pub)
    : null;
if (hot) {
  for (let i = 0; i < 200; i++) hot();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 1500; i++) hot();
  perCallMicros = Number(process.hrtime.bigint() - t0) / 1500 / 1000;
}

process.stdout.write(JSON.stringify({ moduleIds, called, verdicts, perCallMicros }));
