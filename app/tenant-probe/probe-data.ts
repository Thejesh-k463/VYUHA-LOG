/**
 * v5.0 W1 (B-SPIKE) — the build-level tenancy spike, design R1 §3.4(c); review R1 open point 7.
 *
 * Shared by the probe page, its CONTROL variant, the probe route and the probe action. Every probe
 * answers 404 unless VYUHA_TENANT_PROBE=1 (read at REQUEST time, never at build). With the flag set,
 * the web edition answers the header's tenant and the desktop edition answers "default".
 * e2e/z-tenant-context.spec.ts (config playwright.tenant.config.ts) is the only reader of the output.
 *
 * The output is what the spike must tell apart: the tenant in scope, the tenant's file RELATIVE to
 * VYUHA_TENANT_ROOT (the basename alone is "vyuha.sqlite" for every tenant, so it proves nothing),
 * and the marker row scripts/tenant-probe-setup.mjs wrote into that tenant's own book, read through
 * the `sqlite` resolver — the connection actually used, not only its name.
 */
import path from "node:path";
import { sqlite } from "@/lib/db";
import { currentTenant, edition } from "@/lib/platform/storage/tenant-context";

export function probeEnabled(): boolean {
  return process.env.VYUHA_TENANT_PROBE === "1";
}

export type ProbeReading = { edition: string; tenant: string; file: string; marker: string | null };

function fileLabel(name: string): string {
  const root = process.env.VYUHA_TENANT_ROOT;
  if (edition() === "web" && root) return path.relative(root, name).split(path.sep).join("/");
  return path.basename(name);
}

/** Throws whatever currentTenant() throws (TENANT_MISSING outside a scope on web). */
export function readProbe(): ProbeReading {
  const tenant = currentTenant();
  const file = fileLabel(sqlite.name);
  let marker: string | null = null;
  try {
    marker = (sqlite.prepare("SELECT tenant FROM tenant_probe_marker LIMIT 1").get() as { tenant?: string } | undefined)?.tenant ?? null;
  } catch {
    marker = null; // a book without the marker table (desktop, or a book the setup did not write)
  }
  return { edition: edition(), tenant, file, marker };
}

/** The raw ALS store, bypassing the cache() cell — the CONTROL case's only honest signal. */
export function rawAlsTenant(): string | null {
  const g = globalThis as unknown as { __vyuhaTenantAls?: { getStore(): { tenant?: string } | undefined } };
  return g.__vyuhaTenantAls?.getStore()?.tenant ?? null;
}

/** currentTenant() as data: the tenant, or the error code it threw. */
export function currentOrCode(): string {
  try {
    return currentTenant();
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return `error:${typeof code === "string" ? code : "unknown"}`;
  }
}

export const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5));
