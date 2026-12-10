import type { CSSProperties } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { inter, jbMono, spaceGrotesk } from "./fonts/fonts";
import "./globals.css";
import { cn } from "@/lib/utils";
import { skinClass } from "@/lib/domain/skin";
import { appearanceVars, DEFAULT_TINT_INTENSITY } from "@/lib/domain/appearance";

/**
 * v5.0 W1 — the 404 for a URL that matches no route. With two root layouts (`(app)` and `(public)`) there is
 * no single layout to compose a 404 from, so Next needs `experimental.globalNotFound` plus this file
 * (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/not-found.md:45-71). It bypasses
 * every layout, so it imports its own styles and fonts, and it is BOOK-LESS like the (public) layout: no
 * bindRequestTenant, no `@/lib/db`, no `@/lib/queries` — a stranger's mistyped URL on the web edition must
 * never need a tenant.
 */
export const metadata: Metadata = {
  title: "Not found — Vyuha",
  description: "This page does not exist.",
};

export default function GlobalNotFound() {
  const style = appearanceVars({ skin: "luxe", theme: "dark", intensity: DEFAULT_TINT_INTENSITY, panelStyle: "luxe" }) as CSSProperties;
  return (
    <html lang="en" className={cn("h-full", inter.variable, jbMono.variable, spaceGrotesk.variable, skinClass("luxe"))} style={style}>
      <body className="min-h-full font-sans antialiased">
        <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-8 text-center">
          <h1 className="text-2xl font-semibold">Page not found</h1>
          <p className="text-sm text-muted-foreground">This page does not exist.</p>
          <Link href="/" className="text-sm underline underline-offset-4">
            Back to the dashboard
          </Link>
        </main>
      </body>
    </html>
  );
}
