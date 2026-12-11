import type { TenantId } from "@/lib/platform/storage/port";

/**
 * v5.0 W3a — the replica port. Contract committed by the main session before the lanes launch (names and signatures
 * below are fixed: lane D-CONTROL's D101 purge calls them in R2-REVIEW revision 4's order — drop the DB from the
 * Litestream config + restart, wait → forgetTenant → receipt counted (before any delete) → delete dir → delete prefix → status purged). Lane D-OPS owns it.
 *
 * Adapters: "none" (desktop, tests, a web dev run — no replication configured) and "litestream-oci"
 * (`./oci-s3.ts`: Litestream config regeneration + the OCI S3-compatible prefix delete). `replicaPort()` picks by env
 * AT CALL TIME (importing this file reads no env and loads no adapter):
 *   VYUHA_REPLICAS=litestream-oci → the OCI adapter (web edition only; desktop never replicates)
 *   VYUHA_REPLICAS=none or unset  → noReplicas (desktop, tests, a web dev run), EXCEPT a production web process, which
 *                                   throws REPLICAS_NOT_CONFIGURED either way: a D101 receipt must never claim
 *                                   "0 replica objects" while replicas exist.
 */
export interface ReplicaPort {
  readonly kind: "none" | "litestream-oci";
  /** Remove tenant `t`'s database from the replicator's config and restart it; resolves once it no longer replicates `t`. Idempotent. */
  dropFromReplication(t: TenantId): Promise<void>;
  /** Delete every replica object under `t`'s prefix. Idempotent: a re-run after a crash deletes the rest and returns what it deleted this time. */
  purgeReplicaPrefix(t: TenantId): Promise<{ objects: number; bytes: number }>;
}

export const noReplicas: ReplicaPort = {
  kind: "none",
  async dropFromReplication() {},
  async purgeReplicaPrefix() {
    return { objects: 0, bytes: 0 };
  },
};

/** Loaded on first use, so the desktop graph never evaluates the adapter (or its node:fs / network code). */
const lazyOci: ReplicaPort = {
  kind: "litestream-oci",
  async dropFromReplication(t) {
    const { ociLitestreamReplicas } = await import("./oci-s3");
    return ociLitestreamReplicas().dropFromReplication(t);
  },
  async purgeReplicaPrefix(t) {
    const { ociLitestreamReplicas } = await import("./oci-s3");
    return ociLitestreamReplicas().purgeReplicaPrefix(t);
  },
};

const configError = (message: string, code: string) => Object.assign(new Error(message), { code });

/** The configured replica adapter (see the header for the env rule). */
export function replicaPort(env: Readonly<Record<string, string | undefined>> = process.env): ReplicaPort {
  const sel = env.VYUHA_REPLICAS;
  const web = env.VYUHA_EDITION === "web";
  if (sel === "litestream-oci") {
    if (!web) throw configError("VYUHA_REPLICAS=litestream-oci on a non-web edition — desktop never replicates.", "REPLICAS_WEB_ONLY");
    return lazyOci;
  }
  if (sel === "none" || sel === undefined || sel === "") {
    if (web && env.NODE_ENV === "production") {
      throw configError(
        `VYUHA_REPLICAS is ${sel ? `"${sel}"` : "not set"} on a production web server — refusing to report a purge with 0 replica objects.`,
        "REPLICAS_NOT_CONFIGURED",
      );
    }
    return noReplicas;
  }
  throw configError(`VYUHA_REPLICAS must be "litestream-oci" or "none", got ${JSON.stringify(sel)}`, "REPLICAS_UNKNOWN");
}
