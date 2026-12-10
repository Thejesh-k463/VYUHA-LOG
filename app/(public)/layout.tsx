import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { inter, jbMono, spaceGrotesk } from "../fonts/fonts";
import "../globals.css";
import { cn } from "@/lib/utils";
import { skinClass } from "@/lib/domain/skin";
import { appearanceVars, DEFAULT_TINT_INTENSITY } from "@/lib/domain/appearance";

/**
 * v5.0 W1 (B-ENTRY, R1-REVIEW revision 5) — the BOOK-LESS root layout of the `(public)` route group.
 *
 * Pages here hold no user data (tests/helpers/tenant-route-registry.ts, PUBLIC), so on the web edition they
 * must render for a request that carries no tenant. This layout therefore never calls bindRequestTenant and
 * never imports `@/lib/db` or `@/lib/queries/*` (tests/tenant-route-registry.test.ts fails on either). It
 * renders the shell's DEFAULT appearance (dark, luxe, the default tint) from pure lib/domain helpers.
 *
 * A route group gets its own root layout only when app/layout.tsx is gone and every group has one
 * (node_modules/next/dist/docs/01-app/01-getting-started/02-project-structure.md:407-409, layout.md:142-145);
 * a navigation ACROSS root layouts is a full page load (route-groups.md:30). Today the group holds only the
 * seven legacy `/reports/*` redirects, which render nothing.
 */

export const metadata: Metadata = {
  title: "Vyuha — Trade Journal",
  description: "Trade journal & analytics cockpit for Indian markets.",
  icons: {
    icon: [{ url: "/brand/vyuha-512.png", type: "image/png", sizes: "512x512" }],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const dynamic = "force-dynamic";

export default function PublicRootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const style = appearanceVars({ skin: "luxe", theme: "dark", intensity: DEFAULT_TINT_INTENSITY, panelStyle: "luxe" }) as CSSProperties;
  return (
    <html lang="en" className={cn("h-full", inter.variable, jbMono.variable, spaceGrotesk.variable, skinClass("luxe"))} style={style}>
      <body className="min-h-full font-sans antialiased">
        <main className="relative min-h-full">{children}</main>
      </body>
    </html>
  );
}
