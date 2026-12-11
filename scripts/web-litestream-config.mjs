// v5.0 W3a (lane D-OPS) — render the Litestream config for the web edition: one replica per database
// (the control DB under `control/`, each tenant book under `t/<id>/`), from deploy/oracle/litestream.yml.tmpl.
//
// Why a renderer: whether the Litestream release on the VM can follow a DIRECTORY of databases is UNVERIFIED
// (R2 §9 U3), so the config names every file. It is regenerated (a) by the app's replica adapter when a tenant is
// dropped for a D101 purge (lib/platform/replicas/oci-s3.ts), (b) by the 5-minute `litestream-sync.timer`
// (RUNBOOK.md step 6) so a newly provisioned book is replicated without any other lane calling us. A changed file
// is picked up by `litestream-reload.path`, which restarts litestream.service; that unit's ExecStartPre records
// the sha256 of the config it loaded in `applied.sha256`, which the adapter waits for.
//
// A tenant whose directory holds DROP_MARKER is never rendered again (R2-REVIEW revision 4: the purge drops the DB
// from replication FIRST; without a persistent marker the next render would re-add it and re-upload after the
// prefix delete).
//
//   node scripts/web-litestream-config.mjs [--check]
//     VYUHA_TENANT_ROOT, VYUHA_CONTROL_DB, VYUHA_LITESTREAM_TEMPLATE, VYUHA_LITESTREAM_CONFIG,
//     VYUHA_REPLICA_S3_ENDPOINT, VYUHA_REPLICA_S3_REGION, VYUHA_REPLICA_BUCKET   (all non-secret)
//   --check prints the rendered DB count and whether the file would change; writes nothing.
//
// Library half is pure apart from fs (injected in tests); no import.meta, no top-level await (the app bundles it).
import crypto from "node:crypto";
import nodeFs from "node:fs";
import path from "node:path";

export const DROP_MARKER = ".replica-dropped";
const TENANT_ID = /^[a-z2-7]{26}$/;
const BUCKET = /^[a-z0-9][a-z0-9._-]{1,62}$/;
const REGION = /^[a-z0-9-]{2,40}$/;
const ENDPOINT = /^https:\/\/[a-z0-9.-]+$/i;
const SAFE_PATH = /^\/[A-Za-z0-9._\/-]+$/;

/**
 * Every database to replicate: the control DB (when it exists) then each tenant book that exists and carries no
 * DROP_MARKER, in a stable order. Same layout as scripts/web-migrate-all.mjs `tenantFiles` (<root>/t/<id[0..1]>/<id>/
 * vyuha.sqlite) — re-implemented, not imported, because that file runs its CLI with a top-level await and this
 * one is bundled into the server.
 * @returns {{ file: string, replicaPath: string, tenant: string | null }[]}
 */
export function replicatedDatabases({ tenantRoot, controlDb, fs = nodeFs }) {
  const out = [];
  if (controlDb && fs.existsSync(controlDb)) out.push({ file: controlDb, replicaPath: "control", tenant: null });
  const base = path.posix.join(tenantRoot.replace(/\\/g, "/"), "t");
  if (!fs.existsSync(base)) return out;
  for (const shard of fs.readdirSync(base).sort()) {
    const shardDir = path.posix.join(base, shard);
    if (!fs.statSync(shardDir).isDirectory()) continue;
    for (const id of fs.readdirSync(shardDir).sort()) {
      if (!TENANT_ID.test(id) || id.slice(0, 2) !== shard) continue;
      const dir = path.posix.join(shardDir, id);
      const file = path.posix.join(dir, "vyuha.sqlite");
      if (!fs.existsSync(file)) continue;
      if (fs.existsSync(path.posix.join(dir, DROP_MARKER))) continue;
      out.push({ file, replicaPath: `t/${id}`, tenant: id });
    }
  }
  return out;
}

/** Fill the template. Refuses any value that could break out of its YAML scalar. */
export function renderLitestreamConfig(template, { dbs, endpoint, region, bucket }) {
  if (!ENDPOINT.test(endpoint)) throw new Error("Litestream endpoint must be https://<host> with no path.");
  if (!REGION.test(region)) throw new Error("Litestream region has unexpected characters.");
  if (!BUCKET.test(bucket)) throw new Error("Litestream bucket has unexpected characters.");
  const begin = template.indexOf("# BEGIN-DB\n");
  const end = template.indexOf("# END-DB");
  if (begin < 0 || end < begin) throw new Error("Template has no BEGIN-DB / END-DB block.");
  const head = template.slice(0, begin);
  const block = template.slice(begin + "# BEGIN-DB\n".length, end);
  const tail = template.slice(end + "# END-DB".length).replace(/^\r?\n/, "");
  const fill = (s, vars) => s.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => {
    if (!(k in vars)) throw new Error(`Template names an unknown variable {{${k}}}`);
    return vars[k];
  });
  let body = "";
  for (const d of dbs) {
    if (!SAFE_PATH.test(d.file)) throw new Error("A database path has unexpected characters.");
    if (d.replicaPath !== "control" && !/^t\/[a-z2-7]{26}$/.test(d.replicaPath)) throw new Error("Bad replica path.");
    body += fill(block, { DB_PATH: d.file, REPLICA_PATH: d.replicaPath, ENDPOINT: endpoint, REGION: region, BUCKET: bucket });
  }
  // An empty list must still be valid YAML (Litestream with no DBs replicates nothing).
  const headOut = dbs.length ? head : head.replace(/^dbs:\s*$/m, "dbs: []");
  return `${headOut}${body}${tail}`;
}

export const sha256Text = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

/** Atomic write (tmp + rename) only when the content differs. */
export function writeConfigIfChanged(file, text, fs = nodeFs) {
  const sha256 = sha256Text(text);
  let current = null;
  try {
    current = fs.readFileSync(file, "utf8");
  } catch {
    current = null;
  }
  if (current === text) return { changed: false, sha256 };
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { changed: true, sha256 };
}

/** Everything the renderer needs, from env. Throws naming the first missing variable. */
export function litestreamEnv(env = process.env) {
  const need = [
    "VYUHA_TENANT_ROOT",
    "VYUHA_LITESTREAM_TEMPLATE",
    "VYUHA_LITESTREAM_CONFIG",
    "VYUHA_REPLICA_S3_ENDPOINT",
    "VYUHA_REPLICA_S3_REGION",
    "VYUHA_REPLICA_BUCKET",
  ];
  for (const n of need) if (!env[n]) throw Object.assign(new Error(`${n} is not set.`), { code: "REPLICA_ENV_MISSING" });
  return {
    tenantRoot: env.VYUHA_TENANT_ROOT,
    controlDb: env.VYUHA_CONTROL_DB || null,
    template: env.VYUHA_LITESTREAM_TEMPLATE,
    config: env.VYUHA_LITESTREAM_CONFIG,
    endpoint: env.VYUHA_REPLICA_S3_ENDPOINT.replace(/\/+$/, ""),
    region: env.VYUHA_REPLICA_S3_REGION,
    bucket: env.VYUHA_REPLICA_BUCKET,
  };
}

/** Render from env + disk and write if changed. */
export function syncLitestreamConfig({ env = process.env, fs = nodeFs, check = false } = {}) {
  const e = litestreamEnv(env);
  const dbs = replicatedDatabases({ tenantRoot: e.tenantRoot, controlDb: e.controlDb, fs });
  const text = renderLitestreamConfig(fs.readFileSync(e.template, "utf8").replace(/\r\n/g, "\n"), {
    dbs,
    endpoint: e.endpoint,
    region: e.region,
    bucket: e.bucket,
  });
  if (check) {
    let current = null;
    try {
      current = fs.readFileSync(e.config, "utf8");
    } catch {}
    return { dbs: dbs.length, changed: current !== text, sha256: sha256Text(text), configPath: e.config };
  }
  return { dbs: dbs.length, ...writeConfigIfChanged(e.config, text, fs), configPath: e.config };
}

const invokedAsCli = !!process.argv[1] && /web-litestream-config\.mjs$/.test(process.argv[1].replace(/\\/g, "/"));
if (invokedAsCli) {
  try {
    const r = syncLitestreamConfig({ check: process.argv.includes("--check") });
    console.log(`[vyuha] litestream config: ${r.dbs} database(s), ${r.changed ? "changed" : "unchanged"}, sha256 ${r.sha256}`);
  } catch (e) {
    console.error(`[vyuha] litestream config FAILED: ${e?.message ?? e}`);
    process.exitCode = 1;
  }
}
