import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { inter, jbMono, spaceGrotesk } from "../fonts/fonts";
import "../globals.css";
import { Sidebar } from "@/components/layout/sidebar";
import { CommandPalette } from "@/components/system/command-palette";
import { SearchPanel } from "@/components/system/search-panel";
import { ShortcutsSheet } from "@/components/help/shortcuts-sheet";
import { NavHistoryTracker } from "@/components/layout/nav-history-tracker";
import { OnboardingWizard, type OnboardingWizardProps } from "@/components/system/onboarding-wizard";
import { TelegramFailureNote } from "@/components/system/telegram-failure-note";
import { TelegramAlertRunner } from "@/components/system/telegram-alert-runner";
import { TelegramReconsentStrip } from "@/components/system/telegram-reconsent-strip";
import { SnapshotRunner } from "@/components/system/snapshot-runner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getSettings } from "@/lib/queries/settings";
import { cn } from "@/lib/utils";
import { getAccounts, getSelectedAccountId } from "@/lib/queries/accounts";
import { bindRequestTenant } from "@/lib/platform/storage/tenant-context";
import { mountsClientRunners } from "@/lib/platform/scheduler/port";
import { asWorkspace, type Workspace } from "@/lib/domain/workspace";
import { asSkin, skinClass, type Skin } from "@/lib/domain/skin";
import {
  appearanceClasses,
  appearanceVars,
  asPanelStyle,
  clampIntensity,
  parseCustomTheme,
  DEFAULT_TINT_INTENSITY,
  DEFAULT_WALLPAPER_OPACITY,
  type CustomTheme,
  type PanelStyle,
} from "@/lib/domain/appearance";

// C1 typography — Inter / JetBrains Mono / Space Grotesk, self-hosted from
// committed woff2 files (app/fonts/fonts.ts, next/font/local; v4.9.0 IN-01), so
// neither the build nor the shipped app touches the network.

export const metadata: Metadata = {
  title: "Vyuha — Trade Journal",
  description: "Trade journal & analytics cockpit for Indian markets.",
  // app/favicon.ico is picked up by convention; these add the retina PNG and
  // the iOS home-screen icon. All local files — the app must run offline.
  icons: {
    icon: [{ url: "/brand/vyuha-512.png", type: "image/png", sizes: "512x512" }],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // v5.0 W1 (R1-REVIEW revision 10): bind the request's tenant before any book read. A no-op on the desktop
  // edition; on web it throws TENANT_MISSING without a valid tenant header (B-ENTRY moves pre-auth pages to
  // their own root layout so they render without a book).
  await bindRequestTenant();
  // v5.0 W3a (D-SCHED): the open window triggers the jobs on desktop only; on web the server tick runs them.
  const runners = mountsClientRunners();
  let colorblind = false;
  let theme = "dark";
  let density = "compact";
  let workspace: Workspace = "both";
  let skin: Skin = "luxe";
  let intensity = DEFAULT_TINT_INTENSITY;
  let panelStyle: PanelStyle = "luxe";
  let customTheme: CustomTheme | null = null;
  let wallpaper: { storedName: string | null; opacity: number } = { storedName: null, opacity: DEFAULT_WALLPAPER_OPACITY };
  // First-run wizard (v3.7 WS3). `show` is the only field that costs anything
  // when the flag is already stamped — the account read below runs ONLY on an
  // install that has never finished a first run, so the steady state pays for
  // nothing. Inside the same try/catch: an unmigrated DB has no column to read.
  let onboarding: OnboardingWizardProps = { show: false, accountId: null, accountName: "", equityCapital: null, activeCapital: null };
  // v4.7.0 C5 (design D9/D13) — read from the SAME settings row below, no new
  // query. `alertsKey` remounts the alert runner when a setting its answer
  // depends on changes (the window, the consent, the feed pick or its consent,
  // the credentials being on file), so the card's status line is re-asked at
  // once after a save instead of at the next slow tick.
  let telegram: { enabled: boolean; ackVersion: number | null; alertsEnabled: boolean; alertsKey: string } = {
    enabled: false,
    ackVersion: null,
    alertsEnabled: false,
    alertsKey: "",
  };
  try {
    const s = getSettings();
    if (s) {
      telegram = {
        enabled: s.telegramEnabled,
        ackVersion: s.telegramAckVersion ?? null,
        alertsEnabled: s.telegramAlertsEnabled,
        alertsKey: [
          s.telegramAckVersion ?? "",
          s.telegramAlertFrom ?? "",
          s.telegramAlertTo ?? "",
          s.liveFeedProvider,
          s.liveFeedAckJson ?? "",
          s.openalgoEnabled ? 1 : 0,
          s.openalgoAckVersion ?? "",
          s.telegramTokenEnc && s.telegramChatId ? 1 : 0,
        ].join("|"),
      };
    }
    colorblind = s?.colorblindSafe ?? false;
    theme = s?.theme ?? "dark";
    density = s?.density ?? "compact";
    workspace = asWorkspace(s?.workspace);
    skin = asSkin(s?.accentSkin);
    intensity = clampIntensity(s?.tintIntensity);
    panelStyle = asPanelStyle(s?.panelStyle);
    customTheme = parseCustomTheme(s?.customTheme);
    wallpaper = { storedName: s?.wallpaperStoredName ?? null, opacity: clampIntensity(s?.wallpaperOpacity ?? DEFAULT_WALLPAPER_OPACITY) };
    if (s && s.onboardingCompletedAt == null) {
      // The book the wizard names in step 1: the selected account, falling back
      // to the default one. Capital is passed through so "Run setup again" on a
      // configured install prefills instead of blanking it (invariant 6 — a
      // wizard must never overwrite a real capital base with a NULL).
      const all = getAccounts();
      const selected = getSelectedAccountId();
      const a = all.find((x) => x.id === selected) ?? all.find((x) => x.isDefault) ?? all[0];
      onboarding = {
        show: true,
        accountId: a?.id ?? null,
        accountName: a?.name ?? "",
        equityCapital: a?.equityCapital ?? null,
        activeCapital: a?.activeCapital ?? null,
      };
    }
  } catch {
    // DB not migrated yet — render with defaults.
  }
  // Read ONCE, server-side: the sidebar renders it and the command palette is
  // KEYED on it (below), so both halves of the page agree on which book is
  // open even across a switch that only calls router.refresh().
  const selectedAccountId = getSelectedAccountId();
  const themeSide = theme === "light" ? "light" : "dark";
  // Literal --color-* tokens (chrome tint / custom theme / wallpaper) applied
  // inline so they win over every class-level token — and so the chart canvas,
  // which reads them via getComputedStyle, gets parseable colours.
  // See lib/domain/appearance.ts.
  const appearanceStyle = appearanceVars({ skin, theme: themeSide, intensity, panelStyle, customTheme, wallpaper }) as CSSProperties;

  return (
    <html
      lang="en"
      className={cn(
        "h-full",
        inter.variable,
        jbMono.variable,
        spaceGrotesk.variable,
        theme === "light" && "theme-light",
        colorblind && "cb-safe",
        // Accent skin (restored in v4 as a coordinated TRIPLE — see
        // lib/domain/skin.ts). Luxe emits no class; it IS the default.
        skinClass(skin),
        // Panel style (panel-flat / panel-soft / panel-glow; luxe = none) and
        // the "wallpaper" flag when a wallpaper file is stored.
        ...appearanceClasses({ panelStyle, wallpaper }),
        density === "comfortable" && "density-comfortable",
      )}
      style={appearanceStyle}
    >
      <body className="min-h-full font-sans antialiased">
        {/* One tooltip provider for the whole app — this is what makes moving
            between adjacent icons show the next tip instantly. */}
        <TooltipProvider>
          <div className="flex h-screen overflow-hidden print:block print:h-auto print:overflow-visible">
            <div className="contents print:hidden">
              <Sidebar accounts={getAccounts().map((a)=>({id:a.id,name:a.name,archived:a.archived}))} selectedAccountId={selectedAccountId} workspace={workspace} />
            </div>
            {/* `relative` is LOAD-BEARING (STATE row 25, 2026-11-19): it makes <main>
                the containing block of every absolutely positioned descendant
                without a positioned ancestor (the sr-only live regions), so its
                overflow clips them. Static, they escaped to the page, made the
                DOCUMENT scrollable, and a wheel past main's end scrolled the
                whole shell up — blank canvas below the sidebar.
                e2e/z-shell-geometry.spec.ts holds it on every route. */}
            <main className="relative flex-1 overflow-y-auto print:overflow-visible">{children}</main>
          </div>
          {/* KEYED ON THE ACCOUNT. The palette is mounted once for the whole
              app, so its search results and session stack would otherwise
              outlive an account switch (the switcher POSTs, then
              router.refresh() — client state is never torn down) and show one
              book's trades under another's name. The key remounts it; the
              accountId prop also stamps the cache key and the session frames,
              so neither half depends on the other. */}
          <CommandPalette key={`command-palette:${selectedAccountId}`} accountId={selectedAccountId} workspace={workspace} />
          {/* v4.6.0 W4: the keyboard-shortcuts sheet — "?" anywhere, the
              palette's "Keyboard shortcuts" action, the help desk's button. */}
          <ShortcutsSheet />
          {/* The floating search assistant — the SAME engine as the palette,
              on a surface that survives navigation. Keyed and stamped on the
              account for the same reason (invariant 8). The two keys carry a
              prefix: both are direct children of the TooltipProvider, and a
              bare account id on each was React's "two children with the same
              key, `1`" on every page (W5 console audit). */}
          <SearchPanel key={`search-panel:${selectedAccountId}`} accountId={selectedAccountId} />
          {/* Mounted once, so each navigation is recorded exactly once. */}
          <NavHistoryTracker />
          {/* First-run wizard (opens over the dashboard only — it gates on the
              pathname itself) and the durable Telegram-digest failure strip.
              Both live here rather than on a page because both have to survive
              navigation: the wizard so a mid-wizard trip to /import resumes,
              the strip so a failed send is visible from any route. */}
          <OnboardingWizard {...onboarding} />
          <TelegramFailureNote />
          {runners && <SnapshotRunner />}
          {/* v4.7.0 C5. The re-consent strip (TG6): Telegram on, the accepted
              disclosure not the current one — the digest is paused until the
              user re-reads, and this says so on every route. The alert runner
              (TG1/TG2): renders nothing, POSTs /api/telegram/alerts on the
              server's cadence; mounted only when both switches are on, and the
              server gates everything else. */}
          <TelegramReconsentStrip telegramEnabled={telegram.enabled} ackVersion={telegram.ackVersion} />
          {runners && <>{telegram.enabled && telegram.alertsEnabled && <TelegramAlertRunner key={`telegram-alerts:${telegram.alertsKey}`} />}</>}
        </TooltipProvider>
        <Toaster />
      </body>
    </html>
  );
}
