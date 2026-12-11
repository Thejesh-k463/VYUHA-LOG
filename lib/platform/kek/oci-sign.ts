import fs from "node:fs";
import { X509Certificate, createHash, createPrivateKey, createSign, generateKeyPairSync, type KeyObject } from "node:crypto";

/**
 * v5.0 W3a (lane D-KMS) — signing requests to Oracle Cloud (design R2 §3.3; PLATFORM D99).
 *
 * OCI signs every API call per draft-cavage-http-signatures-08, `rsa-sha256`:
 *   GET / HEAD / DELETE   headers "date (request-target) host"
 *   POST / PUT / PATCH    + "content-length content-type x-content-sha256" (base64 SHA-256 of the body)
 *   Authorization: Signature version="1",headers="…",keyId="…",algorithm="rsa-sha256",signature="…"
 * (Oracle "Request Signatures", docs.oracle.com/en-us/iaas/Content/API/Concepts/signingrequests.htm; the
 * expected Authorization headers for its published test key are pinned in tests/kek-oci-vault.test.ts.)
 *
 * Two identities, both on node:crypto (no OCI SDK — AGENTS "Adding a dependency"; the plan rules no new npm
 * dependency):
 *   instance principal  (the default) the VM's leaf certificate + key from the instance metadata service,
 *                       exchanged at the auth service for a short-lived session token; requests are then
 *                       signed with keyId `ST$<token>` and a session key generated in memory. No credential
 *                       file on the VM.
 *   API key             (fallback, recorded in DECISIONS when used) a dedicated IAM user whose only policy is
 *                       `use keys` on the one key; keyId `<tenancy>/<user>/<fingerprint>`.
 *
 * UNVERIFIED until W4 spike S-KMS-3 on the owner's VM (read from oracle/oci-go-sdk common/auth, not proven):
 * the federation request (POST auth.<region>.oraclecloud.com/v1/x509, body certificate / publicKey /
 * intermediateCertificates / fingerprintAlgorithm "SHA256", signed with keyId `<tenancy>/fed-x509-sha256/<fp>`),
 * the IMDS v2 paths + `Authorization: Bearer Oracle`, the tenancy read from the leaf's `opc-tenant:` subject
 * attribute, and the token's lifetime (read from its JWT `exp`, else 15 minutes assumed).
 *
 * No `server-only` import on purpose: `scripts/web-kek-rewrap.mjs` loads this module through tsx, where the
 * `server-only` stub vitest aliases does not exist. Nothing client-side imports this file (it reads node:fs).
 */

/**
 * Every OCI call passes `redirect: "manual"` (W3a fix round, skeptic): a followed 307/308 would re-send the
 * signed body — a DEK in an Encrypt — to whatever host the Location names. A 3xx is answered as an error
 * (`IMDS_HTTP_3xx` / `OCI_AUTH_HTTP_3xx` / `KMS_HTTP_3xx`, the numeric status in place of `xx`), never followed.
 */
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal; redirect: "manual" }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/** A key id and the private key that signs under it. */
export interface OciCredential {
  keyId: string;
  key: KeyObject;
}

/** Produces the credential to sign with (may fetch: the instance-principal exchange). */
export type CredentialSource = (signal: AbortSignal | undefined, fetchImpl: FetchLike) => Promise<OciCredential>;

export class OciSignError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** The headers OCI requires in the signing string, in Oracle's order. */
export const GENERIC_SIGNED_HEADERS = ["date", "(request-target)", "host"] as const;
export const BODY_SIGNED_HEADERS = ["content-length", "content-type", "x-content-sha256"] as const;

const HAS_BODY = new Set(["post", "put", "patch"]);

export interface SignInput {
  method: string;
  url: string;
  /** Extra request headers (any case). `date` may be given (tests); otherwise now in RFC 7231 form. */
  headers?: Record<string, string>;
  body?: string;
}

/** The headers to send: the input headers lower-cased, plus date / host / body headers / authorization. */
export function signRequest(input: SignInput, cred: OciCredential): Record<string, string> {
  const u = new URL(input.url);
  const method = input.method.toLowerCase();
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers ?? {})) h[k.toLowerCase()] = v;
  h.date ??= new Date().toUTCString();
  h.host = u.host;
  const names: string[] = [...GENERIC_SIGNED_HEADERS];
  if (HAS_BODY.has(method)) {
    const body = input.body ?? "";
    h["content-type"] ??= "application/json";
    h["content-length"] = String(Buffer.byteLength(body, "utf8"));
    h["x-content-sha256"] = createHash("sha256").update(body, "utf8").digest("base64");
    names.push(...BODY_SIGNED_HEADERS);
  }
  const target = `${method} ${u.pathname}${u.search}`;
  const signing = names.map((n) => `${n}: ${n === "(request-target)" ? target : h[n]}`).join("\n");
  const signature = createSign("RSA-SHA256").update(signing, "utf8").sign(cred.key, "base64");
  h.authorization =
    `Signature version="1",headers="${names.join(" ")}",keyId="${cred.keyId}",` + `algorithm="rsa-sha256",signature="${signature}"`;
  return h;
}

/** The fallback identity: an IAM user's API key. `privateKeyPem` or a path in `privateKeyFile`. */
export function apiKeyCredential(opts: { tenancy: string; user: string; fingerprint: string; privateKeyPem?: string; privateKeyFile?: string }): CredentialSource {
  return async () => {
    const pem = opts.privateKeyPem ?? (opts.privateKeyFile ? fs.readFileSync(opts.privateKeyFile, "utf8") : "");
    if (!pem) throw new OciSignError("OCI_API_KEY_MISSING", "the API-key signer has no private key");
    return { keyId: `${opts.tenancy}/${opts.user}/${opts.fingerprint}`, key: createPrivateKey(pem) };
  };
}

// ── Instance principal ────────────────────────────────────────────────────────────────────────────────────
// IMDS v2 (UNVERIFIED, see the header). The literal host is the link-local metadata address.
const IMDS_BASE = "http://169.254.169.254/opc/v2";
const IMDS_HEADERS = { authorization: "Bearer Oracle" };
const TOKEN_ASSUMED_LIFETIME_MS = 15 * 60_000;
const TOKEN_REFRESH_EARLY_MS = 60_000;

type CachedToken = { cred: OciCredential; expiresAt: number };
// One session token per PROCESS: it names the VM's identity, never a tenant's data.
const gTok = globalThis as unknown as { __vyuhaOciSessionToken?: CachedToken };

/** Test seam: forget the cached session token. */
export function __resetOciTokenForTests(): void {
  delete gTok.__vyuhaOciSessionToken;
}

const pemBody = (pem: string): string =>
  pem.replace(/-----(BEGIN|END) [A-Z ]+-----/g, "").replace(/\s+/g, "");

async function imds(path: string, f: FetchLike, signal?: AbortSignal): Promise<string> {
  const r = await f(`${IMDS_BASE}${path}`, { method: "GET", headers: IMDS_HEADERS, signal, redirect: "manual" });
  if (!r.ok) throw new OciSignError(`IMDS_HTTP_${r.status}`, `instance metadata ${path} answered ${r.status}`);
  return r.text();
}

function jwtExpiry(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** The default identity: the VM's instance principal, exchanged for a session token (cached until near expiry). */
export function instancePrincipalCredential(opts: { region: string; now?: () => number }): CredentialSource {
  const now = opts.now ?? Date.now;
  return async (signal, f) => {
    const cached = gTok.__vyuhaOciSessionToken;
    if (cached && cached.expiresAt - TOKEN_REFRESH_EARLY_MS > now()) return cached.cred;
    if (!/^[a-z0-9-]+$/.test(opts.region)) throw new OciSignError("OCI_REGION_INVALID", "VYUHA_OCI_REGION is not a region identifier");
    const [certPem, keyPem, interPem] = [
      await imds("/identity/cert.pem", f, signal),
      await imds("/identity/key.pem", f, signal),
      await imds("/identity/intermediate.pem", f, signal),
    ];
    const cert = new X509Certificate(certPem);
    const tenancy = /opc-tenant:([^\s,\n]+)/.exec(cert.subject)?.[1];
    if (!tenancy) throw new OciSignError("OCI_TENANCY_UNKNOWN", "the instance certificate names no opc-tenant");
    const fp = createHash("sha256").update(cert.raw).digest("hex").match(/../g)!.join(":");
    const session = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const body = JSON.stringify({
      certificate: pemBody(certPem),
      publicKey: pemBody(session.publicKey.export({ type: "spki", format: "pem" }).toString()),
      intermediateCertificates: [pemBody(interPem)],
      fingerprintAlgorithm: "SHA256",
    });
    const url = `https://auth.${opts.region}.oraclecloud.com/v1/x509`;
    const headers = signRequest({ method: "POST", url, body }, { keyId: `${tenancy}/fed-x509-sha256/${fp}`, key: createPrivateKey(keyPem) });
    const r = await f(url, { method: "POST", headers, body, signal, redirect: "manual" });
    if (!r.ok) throw new OciSignError(`OCI_AUTH_HTTP_${r.status}`, `the auth service answered ${r.status}`);
    const token = (JSON.parse(await r.text()) as { token?: unknown }).token;
    if (typeof token !== "string" || !token) throw new OciSignError("OCI_AUTH_NO_TOKEN", "the auth service returned no token");
    const cred = { keyId: `ST$${token}`, key: session.privateKey };
    gTok.__vyuhaOciSessionToken = { cred, expiresAt: jwtExpiry(token) ?? now() + TOKEN_ASSUMED_LIFETIME_MS };
    return cred;
  };
}
