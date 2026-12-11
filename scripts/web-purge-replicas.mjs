// v5.0 W3a (lane D-OPS) — D101 replica purge: delete one tenant's Litestream prefix in Object Storage.
//
// UNVERIFIED AGAINST OCI UNTIL W4 (R2 §9 U3). The signer is AWS Signature V4 on node:crypto (no new npm
// dependency), proven in vitest against AWS's published SigV4 test-suite vector (tests/deploy-oracle.test.ts);
// that OCI's S3-compatibility API (https://<namespace>.compat.objectstorage.<region>.oraclecloud.com, path-style)
// accepts these exact requests, honours `prefix=` on ListObjectsV2 and answers DELETE the AWS way is NOT proven here.
//
// Library + CLI. The app's replica adapter (lib/platform/replicas/oci-s3.ts) imports the pure half below and
// passes its own `fetch`, so the egress call site stays visible to tests/egress-guard.test.ts; this file never
// calls the network on import. The CLI is the ops re-run path (a purge that crashed half-way):
//
//   node scripts/web-purge-replicas.mjs --tenant <26-char id> [--dry-run]
//     env (from /etc/vyuha/replica.env, pasted by the OWNER): LITESTREAM_ACCESS_KEY_ID, LITESTREAM_SECRET_ACCESS_KEY
//     env (non-secret, /etc/vyuha/replica-target.env): VYUHA_REPLICA_S3_ENDPOINT, VYUHA_REPLICA_S3_REGION, VYUHA_REPLICA_BUCKET
//
// Idempotent: it lists what is left under t/<id>/ and deletes it; a re-run after a crash deletes the rest and
// reports what it deleted THIS run. It never deletes a key outside the prefix, even if the server ignores `prefix=`.
import crypto from "node:crypto";

/** A web tenant id (lib/platform/storage/port.ts). `default` (desktop) is deliberately NOT accepted: it has no replica. */
export const WEB_TENANT_ID = /^[a-z2-7]{26}$/;

/** The replica prefix of a web tenant, with the trailing slash (so t/abc… never matches t/abcd…). */
export function tenantReplicaPrefix(tenant) {
  if (typeof tenant !== "string" || !WEB_TENANT_ID.test(tenant)) {
    throw Object.assign(new Error(`Refusing a replica prefix for a non-web tenant id ${JSON.stringify(String(tenant).slice(0, 40))}`), {
      code: "REPLICA_TENANT_INVALID",
    });
  }
  return `t/${tenant}/`;
}

const sha256Hex = (data) => crypto.createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

/** RFC 3986 unreserved-only encoding (SigV4's UriEncode). */
export function uriEncode(s, encodeSlash = true) {
  let out = "";
  for (const ch of String(s)) {
    if (/[A-Za-z0-9\-._~]/.test(ch)) out += ch;
    else if (ch === "/" && !encodeSlash) out += ch;
    else for (const b of Buffer.from(ch, "utf8")) out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

/**
 * AWS Signature Version 4 for one request. Pure: the clock is a parameter.
 * @param {{ method: string, url: string, headers?: Record<string,string>, payloadHash?: string,
 *           accessKeyId: string, secretAccessKey: string, region: string, service: string, amzDate: string }} r
 *   amzDate = "YYYYMMDDTHHMMSSZ". payloadHash defaults to sha256("") (GET / DELETE carry no body).
 * @returns {{ headers: Record<string,string>, canonicalRequest: string, stringToSign: string, signature: string }}
 *   `headers` = the input headers + host + x-amz-date + authorization (callers add x-amz-content-sha256 for S3
 *   BEFORE signing, so it is a signed header).
 */
export function signV4(r) {
  const u = new URL(r.url);
  const payloadHash = r.payloadHash ?? sha256Hex("");
  const headers = { ...(r.headers ?? {}), host: u.host, "x-amz-date": r.amzDate };
  const lower = new Map();
  for (const [k, v] of Object.entries(headers)) lower.set(k.toLowerCase(), String(v).trim().replace(/\s+/g, " "));
  const names = [...lower.keys()].sort();
  const canonicalHeaders = names.map((n) => `${n}:${lower.get(n)}\n`).join("");
  const signedHeaders = names.join(";");
  // Path: S3 encodes each segment once; "/" stays.
  const canonicalUri = uriEncode(decodeURIComponent(u.pathname || "/"), false) || "/";
  const params = [...u.searchParams.entries()].map(([k, v]) => [uriEncode(k), uriEncode(v)]);
  params.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const canonicalQuery = params.map(([k, v]) => `${k}=${v}`).join("&");
  const canonicalRequest = [r.method.toUpperCase(), canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const day = r.amzDate.slice(0, 8);
  const scope = `${day}/${r.region}/${r.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", r.amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${r.secretAccessKey}`, day);
  const kSigning = hmac(hmac(hmac(kDate, r.region), r.service), "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  const authorization = `AWS4-HMAC-SHA256 Credential=${r.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { headers: { ...headers, authorization }, canonicalRequest, stringToSign, signature };
}

export const amzDateOf = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Replica settings from the environment; throws naming the FIRST missing variable (never prints a value). */
export function replicaEnvConfig(env = process.env) {
  const need = [
    "VYUHA_REPLICA_S3_ENDPOINT",
    "VYUHA_REPLICA_S3_REGION",
    "VYUHA_REPLICA_BUCKET",
    "LITESTREAM_ACCESS_KEY_ID",
    "LITESTREAM_SECRET_ACCESS_KEY",
  ];
  for (const n of need) {
    if (!env[n]) throw Object.assign(new Error(`${n} is not set (replica purge refuses to guess).`), { code: "REPLICA_ENV_MISSING" });
  }
  const endpoint = env.VYUHA_REPLICA_S3_ENDPOINT.replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(endpoint)) {
    throw Object.assign(new Error("VYUHA_REPLICA_S3_ENDPOINT must be https://<host> with no path."), { code: "REPLICA_ENV_INVALID" });
  }
  return {
    endpoint,
    region: env.VYUHA_REPLICA_S3_REGION,
    bucket: env.VYUHA_REPLICA_BUCKET,
    accessKeyId: env.LITESTREAM_ACCESS_KEY_ID,
    secretAccessKey: env.LITESTREAM_SECRET_ACCESS_KEY,
  };
}

const xmlAll = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);
const xmlOne = (xml, tag) => xmlAll(xml, tag)[0];
const xmlUnescape = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

async function signedFetch(cfg, fetchImpl, method, url, now) {
  const { headers } = signV4({
    method,
    url,
    headers: { "x-amz-content-sha256": sha256Hex("") },
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    region: cfg.region,
    service: "s3",
    amzDate: amzDateOf(now()),
  });
  delete headers.host; // fetch sets Host from the URL; it was signed with the same value
  return fetchImpl(url, { method, headers, redirect: "manual" });
}

/** ListObjectsV2 under `prefix`, every page. Returns [{ key, size }]. */
export async function listPrefix(cfg, prefix, { fetchImpl, now = () => new Date() }) {
  const out = [];
  let token;
  for (let page = 0; page < 10_000; page++) {
    const u = new URL(`${cfg.endpoint}/${uriEncode(cfg.bucket)}`);
    u.searchParams.set("list-type", "2");
    u.searchParams.set("prefix", prefix);
    if (token) u.searchParams.set("continuation-token", token);
    const res = await signedFetch(cfg, fetchImpl, "GET", u.toString(), now);
    const body = await res.text();
    if (res.status !== 200) {
      throw Object.assign(new Error(`ListObjectsV2 ${prefix} answered ${res.status}`), { code: "REPLICA_LIST_FAILED", status: res.status });
    }
    for (const c of xmlAll(body, "Contents")) {
      out.push({ key: xmlUnescape(xmlOne(c, "Key") ?? ""), size: Number(xmlOne(c, "Size") ?? 0) });
    }
    if (xmlOne(body, "IsTruncated") !== "true") return out;
    token = xmlUnescape(xmlOne(body, "NextContinuationToken") ?? "");
    if (!token) throw Object.assign(new Error("ListObjectsV2 truncated without a continuation token"), { code: "REPLICA_LIST_FAILED" });
  }
  throw Object.assign(new Error("ListObjectsV2 did not finish in 10,000 pages"), { code: "REPLICA_LIST_FAILED" });
}

/**
 * Delete every object under `prefix`. Every listed key is checked to start with the prefix BEFORE any delete
 * (a server that ignored `prefix=` would otherwise hand us every tenant's replicas). 404 on a DELETE = already gone.
 * @returns {Promise<{ objects: number, bytes: number }>} what THIS run deleted
 */
export async function purgePrefix(cfg, prefix, { fetchImpl, now = () => new Date(), dryRun = false }) {
  if (!prefix || !prefix.endsWith("/") || prefix === "/") {
    throw Object.assign(new Error(`Refusing to purge an open prefix ${JSON.stringify(prefix)}`), { code: "REPLICA_PREFIX_UNSAFE" });
  }
  const listed = await listPrefix(cfg, prefix, { fetchImpl, now });
  const stray = listed.find((o) => !o.key.startsWith(prefix));
  if (stray) {
    throw Object.assign(new Error(`The listing for ${prefix} returned a key outside it — nothing deleted.`), {
      code: "REPLICA_PREFIX_MISMATCH",
    });
  }
  let objects = 0;
  let bytes = 0;
  for (const o of listed) {
    if (dryRun) {
      objects++;
      bytes += o.size;
      continue;
    }
    const url = `${cfg.endpoint}/${uriEncode(cfg.bucket)}/${uriEncode(o.key, false)}`;
    const res = await signedFetch(cfg, fetchImpl, "DELETE", url, now);
    await res.text().catch(() => "");
    if (res.status === 404) continue; // a concurrent / earlier run removed it
    if (res.status !== 204 && res.status !== 200) {
      throw Object.assign(new Error(`DELETE of an object under ${prefix} answered ${res.status} after ${objects} deleted`), {
        code: "REPLICA_DELETE_FAILED",
        status: res.status,
        deletedSoFar: { objects, bytes },
      });
    }
    objects++;
    bytes += o.size;
  }
  return { objects, bytes };
}

// ---- CLI (no import.meta, no top-level await: the app bundles this file through oci-s3.ts) ----
const invokedAsCli = !!process.argv[1] && /web-purge-replicas\.mjs$/.test(process.argv[1].replace(/\\/g, "/"));
if (invokedAsCli) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--tenant");
  const tenant = at >= 0 ? args[at + 1] : undefined;
  const dryRun = args.includes("--dry-run");
  Promise.resolve()
    .then(async () => {
      const prefix = tenantReplicaPrefix(tenant);
      const cfg = replicaEnvConfig(process.env);
      const r = await purgePrefix(cfg, prefix, { fetchImpl: globalThis.fetch, dryRun });
      console.log(`[vyuha] replica purge ${prefix}${dryRun ? " (dry run)" : ""}: objects=${r.objects} bytes=${r.bytes}`);
    })
    .catch((e) => {
      console.error(`[vyuha] replica purge FAILED (${e?.code ?? "error"}): ${e?.message ?? e}`);
      process.exitCode = 1;
    });
}
