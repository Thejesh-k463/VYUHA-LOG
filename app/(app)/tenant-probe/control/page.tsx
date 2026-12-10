// v5.0 W1 (B-SPIKE) — CONTROL page (design R1 §2.3 / §3.4(c)): NO bindRequestTenant. The body runs
// inside runWithTenant(<header's tenant>) and its children read the RAW AsyncLocalStorage store, so
// the spec can record whether React renders children inside the parent's ALS context. The cache()
// cell is bypassed on purpose (a root layout that binds would fill it and mask the answer).
// 404 unless VYUHA_TENANT_PROBE=1.
import { notFound } from "next/navigation";
import { requestTenant, runWithTenant } from "@/lib/platform/storage/tenant-context";
import { currentOrCode, probeEnabled, rawAlsTenant, tick } from "@/app/tenant-probe/probe-data";

export const dynamic = "force-dynamic";

function SyncChild() {
  return <pre data-probe="control-sync-child">{JSON.stringify({ als: rawAlsTenant(), current: currentOrCode() })}</pre>;
}

async function AsyncChild() {
  await tick();
  return <pre data-probe="control-async-child">{JSON.stringify({ als: rawAlsTenant(), current: currentOrCode() })}</pre>;
}

export default async function TenantProbeControlPage() {
  if (!probeEnabled()) notFound();
  const t = await requestTenant();
  return runWithTenant(t, async () => {
    await tick();
    return (
      <main>
        <pre data-probe="control-parent">{JSON.stringify({ als: rawAlsTenant(), current: currentOrCode() })}</pre>
        <SyncChild />
        <AsyncChild />
      </main>
    );
  });
}
