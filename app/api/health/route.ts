import { NextResponse } from "next/server";
import pkg from "@/package.json";

/**
 * The desktop shell's readiness probe (v4.9.0 W1 UX-01).
 *
 * The Tauri shell spawns the Node sidecar with a fresh random `VYUHA_BOOT_TOKEN`
 * and polls this route; the journal is "ready" only when it answers 200 AND
 * echoes that token. A bare TCP connect (the old check) could not tell the
 * journal from any other program holding port 3000, and navigated to it.
 *
 * Deliberately cheap and side-effect free: NO database, NO licence read — a
 * cold start must not wait on SQLite or the vault to say "I am up", and a
 * failing migration must not make the server look dead. `app` + `version` let
 * the shell recognise its own orphan from an earlier launch (same version →
 * reuse it; anything else → the failure page).
 *
 * The token is a per-launch nonce, not a secret that guards anything: it only
 * proves which process answered. Outside the desktop shell it is null.
 *
 * `force-dynamic`: a prerendered answer would bake in the BUILD's environment
 * (no token), and readiness would never pass.
 */
export const dynamic = "force-dynamic";

export function GET(): NextResponse {
  return NextResponse.json(
    { app: "vyuha", version: pkg.version, token: process.env.VYUHA_BOOT_TOKEN ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
