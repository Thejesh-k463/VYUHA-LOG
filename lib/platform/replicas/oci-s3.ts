/**
 * v5.0 W3a (lane D-OPS) — the `litestream-oci` replica adapter: D101's "hard delete including replicas".
 *
 * UNVERIFIED AGAINST OCI UNTIL W4 (R2 §9 U3): the S3 requests are AWS SigV4 on node:crypto (the signer in
 * scripts/web-purge-replicas.mjs, pinned to AWS's published test-suite vector in tests/deploy-oracle.test.ts),
 * path-style against `https://<namespace>.compat.objectstorage.<region>.oraclecloud.com` (host from env
 * VYUHA_REPLICA_S3_ENDPOINT). That OCI accepts them, honours `prefix=` and that the systemd reload path fires on the
 * config rename are proven only on the owner's VM.
 *
 * R2-REVIEW revision 4 order (the caller, D-CONTROL's purge, runs it): dropFromReplication → forgetTenant → delete dir
 * → purgeReplicaPrefix → receipt.
 *   dropFromReplication(t): writes a persistent DROP_MARKER in t's dir, re-renders the Litestream config without t
 *     and WAITS until litestream.service has loaded a config with that sha256 (its ExecStartPre writes
 *     VYUHA_LITESTREAM_APPLIED). Timeout → throws REPLICA_DROP_TIMEOUT, so the purge defers instead of deleting a
 *     prefix Litestream is still writing.
 *   purgeReplicaPrefix(t): refuses while t's book still exists WITHOUT the marker (it would be re-uploaded), then
 *     lists t/<id>/ and deletes each object. Both are idempotent: a re-run after a crash deletes the rest.
 * Path from env only — never a process.cwd() join (AGENTS "Desktop build": the standalone tracer).
 */
import nodeFs from "node:fs";
import path from "node:path";
import type { TenantId } from "@/lib/platform/storage/port";
import type { ReplicaPort } from "./port";
import { purgePrefix, replicaEnvConfig, tenantReplicaPrefix } from "../../../scripts/web-purge-replicas.mjs";
import { DROP_MARKER, litestreamEnv, syncLitestreamConfig } from "../../../scripts/web-litestream-config.mjs";

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; redirect: "manual" }) => Promise<Response>;

export interface OciReplicaDeps {
  env?: Readonly<Record<string, string | undefined>>;
  fs?: typeof nodeFs;
  fetchImpl?: FetchLike;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** How long dropFromReplication waits for litestream to load the new config. */
  dropTimeoutMs?: number;
  pollMs?: number;
}

const replicaError = (message: string, code: string) => Object.assign(new Error(message), { code });

function tenantDir(root: string, t: string): string {
  return path.posix.join(root.replace(/\\/g, "/"), "t", t.slice(0, 2), t);
}

export function ociLitestreamReplicas(deps: OciReplicaDeps = {}): ReplicaPort {
  // The .mjs helpers infer `process.env`'s type from their default; any string map is what they read.
  const env = (deps.env ?? process.env) as NodeJS.ProcessEnv;
  const fs = deps.fs ?? nodeFs;
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const dropTimeoutMs = deps.dropTimeoutMs ?? 90_000;
  const pollMs = deps.pollMs ?? 1_000;

  return {
    kind: "litestream-oci",

    async dropFromReplication(t: TenantId): Promise<void> {
      tenantReplicaPrefix(t); // refuses "default" and any malformed id before touching disk
      const e = litestreamEnv(env);
      const applied = env.VYUHA_LITESTREAM_APPLIED;
      if (!applied) throw replicaError("VYUHA_LITESTREAM_APPLIED is not set.", "REPLICA_ENV_MISSING");
      const dir = tenantDir(String(e.tenantRoot), t);
      if (fs.existsSync(dir)) fs.writeFileSync(path.posix.join(dir, DROP_MARKER), `${now().toISOString()}\n`);
      const { sha256 } = syncLitestreamConfig({ env, fs });
      const deadline = Date.now() + dropTimeoutMs;
      for (;;) {
        let loaded = "";
        try {
          loaded = fs.readFileSync(applied, "utf8").trim();
        } catch {
          loaded = "";
        }
        if (loaded === sha256) return;
        if (Date.now() >= deadline) {
          throw replicaError(
            `Litestream did not load the config without ${t} within ${dropTimeoutMs} ms — purge deferred.`,
            "REPLICA_DROP_TIMEOUT",
          );
        }
        await sleep(pollMs);
      }
    },

    async purgeReplicaPrefix(t: TenantId): Promise<{ objects: number; bytes: number }> {
      const prefix = tenantReplicaPrefix(t);
      const root = env.VYUHA_TENANT_ROOT;
      if (!root) throw replicaError("VYUHA_TENANT_ROOT is not set.", "REPLICA_ENV_MISSING");
      const dir = tenantDir(root, t);
      if (fs.existsSync(path.posix.join(dir, "vyuha.sqlite")) && !fs.existsSync(path.posix.join(dir, DROP_MARKER))) {
        throw replicaError(
          `Tenant ${t} is still replicated — dropFromReplication must run before the prefix delete (R2-REVIEW rev. 4).`,
          "REPLICA_STILL_REPLICATED",
        );
      }
      return purgePrefix(replicaEnvConfig(env), prefix, { fetchImpl, now });
    },
  };
}
