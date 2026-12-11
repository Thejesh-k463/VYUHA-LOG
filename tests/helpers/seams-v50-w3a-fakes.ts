import crypto from "node:crypto";
import nodeFs from "node:fs";

/**
 * v5.0 W3a seam pass — the OUTSIDE services the four lanes talk to, faked at the wire (never a lane's own code):
 * the OCI Vault crypto endpoint (KMS), the store's entitlement endpoint, the S3-compatible replica bucket, and the
 * systemd half of Litestream (ExecStartPre writes the sha256 of the config it loaded). Used ONLY by
 * tests/seams-v50-w3a.test.ts.
 */

// Oracle's published Request Signatures TEST key (the same one tests/kek-oci-vault.test.ts uses for S-KMS-1): the
// production api-key signer signs every fake-KMS call with it, so the KMS client runs unmodified.
export const ORACLE_TEST_KEY = [
  "-----BEGIN RSA PRIVATE KEY-----",
  "MIICXgIBAAKBgQDCFENGw33yGihy92pDjZQhl0C36rPJj+CvfSC8+q28hxA161QF",
  "NUd13wuCTUcq0Qd2qsBe/2hFyc2DCJJg0h1L78+6Z4UMR7EOcpfdUE9Hf3m/hs+F",
  "UR45uBJeDK1HSFHD8bHKD6kv8FPGfJTotc+2xjJwoYi+1hqp1fIekaxsyQIDAQAB",
  "AoGBAJR8ZkCUvx5kzv+utdl7T5MnordT1TvoXXJGXK7ZZ+UuvMNUCdN2QPc4sBiA",
  "QWvLw1cSKt5DsKZ8UETpYPy8pPYnnDEz2dDYiaew9+xEpubyeW2oH4Zx71wqBtOK",
  "kqwrXa/pzdpiucRRjk6vE6YY7EBBs/g7uanVpGibOVAEsqH1AkEA7DkjVH28WDUg",
  "f1nqvfn2Kj6CT7nIcE3jGJsZZ7zlZmBmHFDONMLUrXR/Zm3pR5m0tCmBqa5RK95u",
  "412jt1dPIwJBANJT3v8pnkth48bQo/fKel6uEYyboRtA5/uHuHkZ6FQF7OUkGogc",
  "mSJluOdc5t6hI1VsLn0QZEjQZMEOWr+wKSMCQQCC4kXJEsHAve77oP6HtG/IiEn7",
  "kpyUXRNvFsDE0czpJJBvL/aRFUJxuRK91jhjC68sA7NsKMGg5OXb5I5Jj36xAkEA",
  "gIT7aFOYBFwGgQAQkWNKLvySgKbAZRTeLBacpHMuQdl1DfdntvAyqpAZ0lY0RKmW",
  "G6aFKaqQfOXKCyWoUiVknQJAXrlgySFci/2ueKlIE1QqIiLSZ8V8OlpFLRnb1pzI",
  "7U1yQXnTAEFYM560yJlzUpOb1V4cScGd365tiSMvxLOvTA==",
  "-----END RSA PRIVATE KEY-----",
].join("\n");
export const OCI_TENANCY = "ocid1.tenancy.oc1..aaaaaaaaba3pv6wkcr4jqae5f15p2b2m2yt2j6rx32uzr4h25vqstifsfdsq";
export const OCI_USER = "ocid1.user.oc1..aaaaaaaat5nvwcna5j6aqzjcaty5eqbb6qt2jvpkanghtgdaqedqw3rynjq";
export const OCI_FINGERPRINT = "20:3b:97:13:55:1c:5b:0d:d3:37:d8:50:4e:c5:3a:34";
export const KMS_ENDPOINT = "https://fake-kms.invalid";
export const KMS_KEY_ID = "ocid1.key.oc1.ap-mumbai-1.seamfake";

/** OCI Vault's encrypt / decrypt with associated-data binding, one master key. Counts calls per tenant (from the AAD). */
export class FakeKms {
  private master = crypto.randomBytes(32);
  down = false;
  calls: { op: string; tenant: string }[] = [];
  private aad(x: unknown): Buffer {
    const o = (x ?? {}) as Record<string, string>;
    return Buffer.from(JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]])));
  }
  callsFor(tenant: string, op?: string): number {
    return this.calls.filter((c) => c.tenant === tenant && (!op || c.op === op)).length;
  }
  async handle(op: string, body: Record<string, unknown>, headers: Record<string, string>): Promise<Response> {
    this.calls.push({ op, tenant: String((body.associatedData as Record<string, string> | undefined)?.tenant ?? "") });
    if (this.down) throw new TypeError("fetch failed");
    if (!headers.authorization?.startsWith('Signature version="1"')) return new Response("unsigned", { status: 401 });
    if (op === "encrypt") {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", this.master, iv);
      c.setAAD(this.aad(body.associatedData));
      const ct = Buffer.concat([c.update(Buffer.from(String(body.plaintext), "base64")), c.final()]);
      const blob = Buffer.from(JSON.stringify({ iv: iv.toString("base64"), ct: ct.toString("base64"), tag: c.getAuthTag().toString("base64") }));
      return Response.json({ ciphertext: blob.toString("base64"), keyId: KMS_KEY_ID, keyVersionId: "seam-v1" });
    }
    try {
      const blob = JSON.parse(Buffer.from(String(body.ciphertext), "base64").toString("utf8")) as { iv: string; ct: string; tag: string };
      const d = crypto.createDecipheriv("aes-256-gcm", this.master, Buffer.from(blob.iv, "base64"));
      d.setAAD(this.aad(body.associatedData));
      d.setAuthTag(Buffer.from(blob.tag, "base64"));
      const pt = Buffer.concat([d.update(Buffer.from(blob.ct, "base64")), d.final()]);
      return Response.json({ plaintext: pt.toString("base64"), keyId: KMS_KEY_ID, keyVersionId: "seam-v1" });
    } catch {
      return new Response(JSON.stringify({ code: "InvalidParameter" }), { status: 400 });
    }
  }
}

/** The store's GET /api/entitlements/:sub — one product state per sub; `down` = unreachable. */
export class FakeStore {
  down = false;
  docs = new Map<string, "active" | "revoked" | null>();
  calls: string[] = [];
  callsFor(sub: string): number {
    return this.calls.filter((s) => s === sub).length;
  }
  async handle(url: URL, headers: Record<string, string>): Promise<Response> {
    const sub = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    this.calls.push(sub);
    if (this.down) throw new TypeError("fetch failed");
    if (headers.authorization !== "Bearer seam-store-token") return new Response("no", { status: 401 });
    const state = this.docs.get(sub) ?? null;
    return Response.json({
      v: 1,
      sub,
      asOf: new Date().toISOString(),
      products: state ? [{ product: "vyuha-web", tier: "pro", state, expiresAt: null, orderId: `o-${sub}` }] : [],
    });
  }
}

/** S3 ListObjectsV2 (2 keys a page) + DELETE; `failDeleteAt` = the N-th DELETE answers 500 once (a crash mid-purge). */
export function fakeS3(onList: (prefix: string) => void) {
  const store = new Map<string, number>();
  const o = { failDeleteAt: 0, deletes: 0 };
  const fetchImpl = async (url: string, init: { method: string; headers: Record<string, string> }): Promise<Response> => {
    if (!init.headers.authorization?.startsWith("AWS4-HMAC-SHA256")) return new Response("unsigned", { status: 403 });
    const u = new URL(url);
    if (init.method === "GET") {
      const prefix = u.searchParams.get("prefix") ?? "";
      if (!u.searchParams.get("continuation-token")) onList(prefix);
      const all = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(u.searchParams.get("continuation-token") ?? 0);
      const page = all.slice(start, start + 2);
      const more = start + 2 < all.length;
      const xml = `<ListBucketResult>${page.map((k) => `<Contents><Key>${k}</Key><Size>${store.get(k)}</Size></Contents>`).join("")}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ""}</ListBucketResult>`;
      return new Response(xml, { status: 200 });
    }
    o.deletes++;
    if (o.failDeleteAt && o.deletes === o.failDeleteAt) {
      o.failDeleteAt = 0;
      return new Response("boom", { status: 500 });
    }
    const key = decodeURIComponent(u.pathname.split("/").slice(2).join("/"));
    if (!store.delete(key)) return new Response("", { status: 404 });
    return new Response(null, { status: 204 });
  };
  return { store, o, fetchImpl };
}

/**
 * The replica adapter renders absolute POSIX paths of a SAFE shape only (`SAFE_PATH` in
 * scripts/web-litestream-config.mjs, `/^\/[A-Za-z0-9._\/-]+$/` — a Linux VM). The test's real root is a temp dir whose
 * path the OS picks: `C:\…` on Windows, and on the GitHub Windows runner an 8.3 short name `C:\Users\RUNNER~1\…` whose
 * `~` the renderer refuses (CI 48740543483: no config written, every purge stuck at deletion-pending — reproduced
 * locally with a temp path holding spaces). So this view hands the adapter a FIXED virtual root, `/seam-root/…`, for
 * every path under `root`, and maps every fs call back onto the real dir: the REAL adapter code runs unchanged whatever
 * the temp path's characters. `onWrite(file)` observes each write (the drop marker, the config, the applied hash).
 */
export function posixView(root: string, onWrite: (file: string) => void) {
  const VIRTUAL = "/seam-root";
  const realRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const toPosix = (p: string) => {
    const q = p.replace(/\\/g, "/");
    if (q !== realRoot && !q.startsWith(`${realRoot}/`)) throw new Error(`posixView: ${p} is outside the seam root`);
    return VIRTUAL + q.slice(realRoot.length);
  };
  const back = (p: unknown) =>
    typeof p === "string" && (p === VIRTUAL || p.startsWith(`${VIRTUAL}/`)) ? realRoot + p.slice(VIRTUAL.length) : p;
  const fsView = new Proxy(nodeFs, {
    get(target, prop: string) {
      const v = (target as unknown as Record<string, unknown>)[prop];
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        args[0] = back(args[0]);
        if (prop === "renameSync" || prop === "copyFileSync") args[1] = back(args[1]);
        if (prop === "writeFileSync" || prop === "renameSync") onWrite(String(prop === "renameSync" ? args[1] : args[0]));
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { fs: fsView, toPosix };
}
