// v5.0 W1 (B-SPIKE) — probe PAGE: binds, then a sync read, an ASYNC child and a client form calling
// the probe action. 404 unless VYUHA_TENANT_PROBE=1. See ./probe-data.ts.
import { notFound } from "next/navigation";
import { bindRequestTenant } from "@/lib/platform/storage/tenant-context";
import { probeEnabled, readProbe, tick } from "@/app/tenant-probe/probe-data";
import { ProbeForm } from "@/app/tenant-probe/probe-form";

export const dynamic = "force-dynamic";

async function AsyncChild() {
  await tick();
  return <pre data-probe="child">{JSON.stringify(readProbe())}</pre>;
}

export default async function TenantProbePage() {
  if (!probeEnabled()) notFound();
  await bindRequestTenant();
  return (
    <main>
      <pre data-probe="page">{JSON.stringify(readProbe())}</pre>
      <AsyncChild />
      <ProbeForm />
    </main>
  );
}
