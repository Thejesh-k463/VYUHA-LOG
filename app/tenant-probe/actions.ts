"use server";
// v5.0 W1 (B-SPIKE) — probe SERVER ACTION. Answers {error:"NOT_FOUND"} unless VYUHA_TENANT_PROBE=1
// (checked OUTSIDE withRequestTenant, so a disabled probe never reads a header). A tenancy error is
// returned as its code so the spec can assert it (production redacts thrown messages).
import { withRequestTenant } from "@/lib/platform/storage/tenant-context";
import { probeEnabled, readProbe, tick } from "./probe-data";

export async function probeAction(): Promise<string> {
  if (!probeEnabled()) return JSON.stringify({ error: "NOT_FOUND" });
  try {
    return await withRequestTenant(async () => {
      await tick();
      return JSON.stringify(readProbe());
    });
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (typeof code === "string") return JSON.stringify({ error: code });
    throw e;
  }
}
