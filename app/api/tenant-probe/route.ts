// v5.0 W1 (B-SPIKE) — probe ROUTE HANDLER (design R1 §3.4(c)). 404 unless VYUHA_TENANT_PROBE=1;
// the gate sits OUTSIDE tenantRoute( so a disabled probe never reads a header. See
// app/tenant-probe/probe-data.ts.
import { tenantRoute } from "@/lib/platform/storage/tenant-context";
import { probeEnabled, readProbe, tick } from "@/app/tenant-probe/probe-data";

export const dynamic = "force-dynamic";

const probed = tenantRoute(async (): Promise<Response> => {
  await tick();
  return Response.json(readProbe());
});

export async function GET(): Promise<Response> {
  if (!probeEnabled()) return new Response("Not Found", { status: 404 });
  return probed();
}
