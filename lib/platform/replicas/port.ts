import type { TenantId } from "@/lib/platform/storage/port";

/**
 * v5.0 W3a — CONTRACT STUB committed by the main session before the lanes launch, so lane D-CONTROL's
 * D101 purge (R2-REVIEW revision 4: drop the DB from the Litestream config + restart, wait → forgetTenant
 * → delete dir → delete prefix → receipt) can call the replica side that lane D-OPS builds.
 * Lane D-OPS OWNS this file: it keeps these signatures and adds the real adapter (Litestream config
 * regeneration + the OCI S3-compatible prefix delete, SigV4 on node:crypto, no new dependency).
 *
 * The stub adapter is "none": no replication configured (desktop, tests, a web dev run).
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

/** The configured replica adapter. Stub: always "none" until D-OPS wires `litestream-oci` by env. */
export function replicaPort(): ReplicaPort {
  return noReplicas;
}
