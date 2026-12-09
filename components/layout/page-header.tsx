import * as React from "react";
import { BackButton } from "./back-button";
import { HelpLink } from "@/components/help/help-link";
import { HELP_TOPIC_LINKS } from "@/lib/domain/help-content";

export function PageHeader({
  title,
  description,
  actions,
  banner,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  /**
   * v4.9.0 W1 B-FIRST (B-FOLLOW item 4): ONE slot under the header bar, inside
   * the sticky header — where ProGate puts its trial band. The header reads no
   * licence itself; it renders whatever it is handed.
   */
  banner?: React.ReactNode;
}) {
  // Without a banner the header renders exactly as before (one sticky bar);
  // with one, the sticky shell moves to a wrapper so the band sticks with it.
  const shell = "sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur print:static print:bg-transparent print:backdrop-blur-none";
  const bar = (
    <div className={banner ? "flex items-center justify-between px-6 py-3" : `${shell} flex items-center justify-between px-6 py-3`}>
      {/* The back control is a client island that renders null until there is
          an earlier in-app screen, so every page gets it without changing its
          call site, and the first screen of a session shows nothing. Only the
          BUTTON is print:hidden — the title and description are the heading of
          every printed report and must survive. */}
      <div className="flex min-w-0 items-center gap-1">
        <span className="print:hidden"><BackButton /></span>
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          {description && (
            <p className="text-xs text-muted-foreground">{description}</p>
          )}
        </div>
      </div>
      {/* No search button here: v4.9.0 C5 (owner, DECISIONS 2026-12-09) —
          search is the sidebar's "Jump to…" and Ctrl K, nowhere else. */}
      <div className="flex items-center gap-2 print:hidden">
        {actions}
        {/* v4.6.0 W4: "?" opens this screen's help topic. The header stays a
            server component — it hands the island only the {href, id} pairs,
            so no help prose reaches a page's client bundle. */}
        <HelpLink topics={HELP_TOPIC_LINKS} />
      </div>
    </div>
  );
  if (!banner) return bar;
  return (
    <div className={shell}>
      {bar}
      <div className="px-6 pb-2 print:hidden">{banner}</div>
    </div>
  );
}
