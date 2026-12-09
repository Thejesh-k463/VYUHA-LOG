"use client";

import { createContext, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { WORKSPACE_LABELS, asWorkspace, type Workspace } from "@/lib/domain/workspace";
import { SKINS, SKIN_META, asSkin, type Skin } from "@/lib/domain/skin";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { Settings } from "@/lib/db/schema";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import {
  DEFAULT_CUSTOM_THEME,
  DEFAULT_WALLPAPER_OPACITY,
  appearanceVars,
  asPanelStyle,
  clampIntensity,
  parseCustomTheme,
  type CustomTheme,
  type PanelStyle,
  type Theme,
} from "@/lib/domain/appearance";
import {
  OPENALGO_DISCLOSURE_VERSION,
  isAckCurrent,
  openAlgoGate,
} from "@/lib/domain/openalgo-disclosure";
import { OpenAlgoDialog } from "@/components/system/openalgo-dialog";
import { AtlasRegimeEditor } from "@/components/settings/atlas-regime-editor";
import { LiveFeedCard } from "@/components/settings/live-feed-card";
import { TintControl } from "@/components/settings/appearance/tint-control";
import { PanelStyleSelect } from "@/components/settings/appearance/panel-style-select";
import { CustomThemeBuilder } from "@/components/settings/appearance/custom-theme-builder";
import { WallpaperPicker } from "@/components/settings/appearance/wallpaper-picker";
import { useStoredValue, writeStored } from "@/components/layout/use-stored-value";
import { cleanAmount, groupIndian } from "@/components/settings/indian-digits";
import { REDUCE_MOTION_KEY, parseReduceMotion, serializeReduceMotion } from "@/components/system/reduce-motion";
import { adoptServerVars, applyAppearancePreview } from "@/components/settings/appearance/live-preview";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * THE SETTINGS FORM, SPLIT INTO CARDS (v4.4.0).
 *
 * The form used to be ONE component rendering eight cards over one "Save
 * settings" button. /settings now orders its cards by importance and lets the
 * user move them (components/layout/section-stack.tsx), so each card is its
 * own export that the page places as a `<Section>`, and the shared state lives
 * in `SettingsFormProvider` above the whole stack. Every card that holds form
 * fields carries its own "Save settings" button; each one saves EVERY pending
 * form edit, exactly as the single button did — the contract is unchanged,
 * only the button is no longer out of sight.
 *
 * Appearance is the exception (v4.4.0 ruling): it sits LAST on the page and
 * saves on its own through /api/settings/appearance. The form's save still has
 * to send theme / skin / density (/api/settings requires them), so it sends
 * the LAST SAVED look (`savedLook`), never an unsaved preview — a Preferences
 * save must neither persist a skin the user was only trying on nor revert one
 * they have just saved.
 */

type SavedLook = { theme: string; accentSkin: string; density: string };

type SettingsFormState = ReturnType<typeof useSettingsFormState>;

const SettingsFormContext = createContext<SettingsFormState | null>(null);

function useSettingsForm(): SettingsFormState {
  const ctx = useContext(SettingsFormContext);
  if (!ctx) throw new Error("Settings cards must render inside <SettingsFormProvider>.");
  return ctx;
}

function useSettingsFormState(current: Settings) {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>(asWorkspace(current.workspace));
  const [colorblind, setColorblind] = useState(current.colorblindSafe);
  const [goLiveDate, setGoLive] = useState(current.goLiveDate);
  const [equityCapital, setEquity] = useState(String(current.equityCapital));
  const [activeCapital, setActive] = useState(String(current.activeCapital));
  const [fyStartMonth, setFy] = useState(String(current.fyStartMonth));
  const [defaultBuyOrders, setBuyOrders] = useState(String(current.defaultBuyOrders));
  const [defaultSellOrders, setSellOrders] = useState(String(current.defaultSellOrders));
  const [autoMtm, setAutoMtm] = useState(current.autoMtmEnabled);
  // Auto-pull on launch (v3.6, WS3) — plain opt-in, no disclosure: it reuses
  // credentials the user already saved, pulls once per day, never forces.
  const [autoPull, setAutoPull] = useState(current.autoPullEnabled);
  // ── OpenAlgo integration (opt-in, disclosure-gated) ──
  // Both halves of the gate are held here so the card can tell "off" apart from
  // "on, but accepted against a disclosure that has since changed".
  const [openalgoEnabled, setOpenalgoEnabled] = useState(current.openalgoEnabled);
  const [openalgoAckVersion, setOpenalgoAckVersion] = useState<string | null>(
    current.openalgoAckVersion ?? null,
  );
  const [openalgoDialogOpen, setOpenalgoDialogOpen] = useState(false);
  const [pending, setPending] = useState(false);
  // Separate from `pending`: re-running the first-run wizard is its own request
  // and must not disable (or be disabled by) Save settings.
  const [setupPending, setSetupPending] = useState(false);
  // What /api/settings/appearance last stored — see the header. Updated by the
  // Appearance card's save handler, never by an effect.
  const [savedLook, setSavedLook] = useState<SavedLook>({
    theme: current.theme,
    accentSkin: asSkin(current.accentSkin),
    density: current.density ?? "compact",
  });

  function applyColorblind(next: boolean) {
    setColorblind(next);
    document.documentElement.classList.toggle("cb-safe", next);
  }

  /**
   * The one save path. `over` lets an event handler persist a field IMMEDIATELY
   * with a value React has not re-rendered with yet — the OpenAlgo switch uses
   * it, because an acceptance the user never got round to pressing Save for
   * would be lost and re-prompt forever, and a switch turned off must be off.
   * Everything else in the form still travels on every save, so the two can
   * never disagree.
   */
  async function save(over?: { openalgoEnabled?: boolean; openalgoAckVersion?: string | null }) {
    setPending(true);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "settings",
          goLiveDate, equityCapital, activeCapital, workspace, fyStartMonth,
          // The last SAVED look — required by the route, and never an unsaved
          // preview (Appearance has its own save).
          theme: savedLook.theme, accentSkin: savedLook.accentSkin, density: savedLook.density,
          defaultBuyOrders, defaultSellOrders, colorblindSafe: colorblind,
          autoMtmEnabled: autoMtm,
          autoPullEnabled: autoPull,
          // `undefined` means "not overridden" — null is a real value here.
          openalgoEnabled: over?.openalgoEnabled ?? openalgoEnabled,
          openalgoAckVersion:
            over && over.openalgoAckVersion !== undefined ? over.openalgoAckVersion : openalgoAckVersion,
          // tintIntensity / panelStyle / wallpaperOpacity / customTheme are
          // OMITTED: the route keeps the stored value for an absent field, and
          // they belong to Appearance's own save.
        }),
      });
      const json = await res.json();
      const text = json.message ?? (json.ok ? "Saved." : "Failed.");
      if (json.ok) toast.success(text);
      else toast.error(text);
      // The sidebar and command palette live in the root layout, so a changed
      // workspace only reaches them on a server re-render. Refreshing here
      // (rather than letting a server action do it) is what keeps the page's
      // other in-progress edits intact — see AGENTS.md.
      if (json.ok) router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  /** ON never flips the switch directly — it opens the disclosure. OFF is immediate. */
  function toggleOpenalgo(next: boolean) {
    if (next) {
      setOpenalgoDialogOpen(true);
      return;
    }
    setOpenalgoEnabled(false);
    // The acknowledgement is left on file: they did read that version. Turning
    // it back on shows the disclosure again regardless.
    void save({ openalgoEnabled: false });
  }

  /**
   * Run the first-run wizard again (v3.7 WS3).
   *
   * The ONLY way back to it: the flag is machine state, so "Back to my
   * defaults" deliberately does not clear it and a restored backup does not
   * either. Route handler + fetch + router.refresh(), never a server action —
   * a server action's automatic refresh would remount this form and drop
   * whatever else is half-edited on the page (AGENTS.md).
   */
  async function rerunSetup() {
    setSetupPending(true);
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const json = await res.json();
      if (json.ok) {
        toast.success(json.message ?? "Setup will run again.");
        router.refresh();
      } else toast.error(json.message ?? "Failed.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSetupPending(false);
    }
  }

  /** The only path to enabled=true, and it stamps the version that was read. */
  function acceptOpenalgo() {
    setOpenalgoEnabled(true);
    setOpenalgoAckVersion(OPENALGO_DISCLOSURE_VERSION);
    void save({ openalgoEnabled: true, openalgoAckVersion: OPENALGO_DISCLOSURE_VERSION });
  }

  return {
    current,
    workspace, setWorkspace,
    colorblind, applyColorblind,
    goLiveDate, setGoLive,
    equityCapital, setEquity,
    activeCapital, setActive,
    fyStartMonth, setFy,
    defaultBuyOrders, setBuyOrders,
    defaultSellOrders, setSellOrders,
    autoMtm, setAutoMtm,
    autoPull, setAutoPull,
    openalgoEnabled, openalgoAckVersion,
    openalgoDialogOpen, setOpenalgoDialogOpen,
    pending, setupPending,
    setSavedLook,
    save, toggleOpenalgo, rerunSetup, acceptOpenalgo,
  };
}

/**
 * Holds the settings form's state for every card below it. Wraps the page's
 * whole SectionStack, so the cards can sit anywhere — and move — and still
 * share one form. `current` refreshes with the server row on router.refresh();
 * the in-progress edits (useState) do not reset, as before.
 */
export function SettingsFormProvider({ current, children }: { current: Settings; children: React.ReactNode }) {
  const state = useSettingsFormState(current);
  return <SettingsFormContext.Provider value={state}>{children}</SettingsFormContext.Provider>;
}

/** Saves EVERY pending edit in the settings form (not Appearance, which saves on its own). */
function SaveSettingsButton() {
  const { save, pending } = useSettingsForm();
  return (
    <div className="flex items-center gap-3 sm:col-span-full">
      <Button type="button" onClick={() => save()} disabled={pending}>
        {pending ? "Saving…" : "Save settings"}
      </Button>
    </div>
  );
}

export function CapitalGoLiveCard() {
  const f = useSettingsForm();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Capital & Go-Live</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-3">
        <Field label="Go-live date">
          <Input type="date" value={f.goLiveDate} onChange={(e) => f.setGoLive(e.target.value)} />
        </Field>
        <Field label="Equity bucket capital (₹)">
          <Input type="text" inputMode="decimal" value={groupIndian(f.equityCapital)} onChange={(e) => f.setEquity(cleanAmount(e.target.value))} />
        </Field>
        <Field label="Trade F&O bucket capital (₹)">
          <Input type="text" inputMode="decimal" value={groupIndian(f.activeCapital)} onChange={(e) => f.setActive(cleanAmount(e.target.value))} />
        </Field>
        <SaveSettingsButton />
      </CardContent>
    </Card>
  );
}

export function WorkspaceCard() {
  const { workspace, setWorkspace } = useSettingsForm();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workspace</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="What do you trade?">
            <Select value={workspace} onChange={(e) => setWorkspace(asWorkspace(e.target.value))}>
              <option value="both">{WORKSPACE_LABELS.both} — show everything</option>
              <option value="equity">{WORKSPACE_LABELS.equity}</option>
              <option value="fno">{WORKSPACE_LABELS.fno}</option>
            </Select>
          </Field>
          <div className="self-end text-xs text-muted-foreground">
            {workspace === "both"
              ? "Every screen is shown. Pick a single book to quieten the sidebar."
              : workspace === "equity"
                ? "Hides Trade F&O Tracker, Option Strategies, Options Seller Journal, F&O targets and Expiry Analytics."
                : "Hides Equity Tracker, equity targets, IPOs, Corporate Actions and Tax Harvest."}
          </div>
        </div>
        <p className="rounded-md border border-border bg-card-hover/40 px-3 py-2 text-xs text-muted-foreground">
          This tidies the <span className="text-foreground">sidebar and command palette</span> and sets the
          bucket filter on Trades and the Dashboard. It is <span className="text-foreground">not a lock</span>:
          nothing is deleted, hidden screens still open from a direct link or a saved bookmark, and every
          total keeps counting <span className="text-foreground">both</span> books. Switch back to{" "}
          {WORKSPACE_LABELS.both} here at any time.
        </p>
        <SaveSettingsButton />
      </CardContent>
    </Card>
  );
}

/**
 * `catchup` (v4.6.0 W5, Q51 A1 / #8): the freshness catch-up's cadence, restated
 * beside the auto-MTM toggle whose consent it runs under. The two numbers are
 * the job's own constants, handed down by the server page — `BACKFILL_RATE_LIMIT_MS`
 * lives in a server-only module a client card cannot import.
 */
export function PreferencesCard({ catchup }: { catchup: { perOpen: number; rateLimitMs: number } }) {
  const f = useSettingsForm();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Preferences</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label="Financial year starts">
          <Select value={f.fyStartMonth} onChange={(e) => f.setFy(e.target.value)}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>{m}</option>
            ))}
          </Select>
        </Field>
        <Field label="Default BUY orders / closed trade">
          <Input type="number" min={1} value={f.defaultBuyOrders} onChange={(e) => f.setBuyOrders(e.target.value)} />
        </Field>
        <Field label="Default SELL orders / closed trade">
          <Input type="number" min={1} value={f.defaultSellOrders} onChange={(e) => f.setSellOrders(e.target.value)} />
        </Field>
        <div className="flex items-center justify-between rounded-md border border-border bg-card-hover/40 px-3 py-2 sm:col-span-2">
          <div>
            <div className="text-sm font-medium">Colorblind-safe P&L colours</div>
            <div className="text-xs text-muted-foreground">Swap red/green for orange/blue across the app.</div>
          </div>
          <Switch checked={f.colorblind} onCheckedChange={(v) => f.applyColorblind(Boolean(v))} />
        </div>
        <div className="flex items-center justify-between rounded-md border border-border bg-card-hover/40 px-3 py-2 sm:col-span-2">
          <div>
            <div className="text-sm font-medium">Auto-MTM from NSE bhavcopy (EOD)</div>
            <div className="text-xs text-muted-foreground">
              Once per trading day (after ~7pm IST), fetch the NSE EOD file and mark open equity
              positions to close. <span className="text-warning">Overwrites the MTM price for symbols
              found in the file</span> — manual marks for anything else stay untouched. Needs internet;
              skips silently offline. Every run is recorded in the Audit Log.{" "}
              <span data-testid="atlas-catchup-cadence">
                With this on, each app open also fetches up to {catchup.perOpen} missing past sessions,{" "}
                {catchup.rateLimitMs / 1000} s apart — same public archive, nothing uploaded.
              </span>
            </div>
          </div>
          <Switch checked={f.autoMtm} onCheckedChange={(v) => f.setAutoMtm(Boolean(v))} />
        </div>
        <AtlasRegimeEditor stored={f.current.atlasRegimeThresholds ?? null} />
        <SaveSettingsButton />
      </CardContent>
    </Card>
  );
}

/** Mounted UNKEYED, as it always was — router.refresh() hands it the fresh row. */
export function SettingsLiveFeedCard() {
  const { current } = useSettingsForm();
  return <LiveFeedCard current={current} />;
}

export function IntegrationsCard() {
  const f = useSettingsForm();
  // The acceptance on file no longer covers the disclosure as it reads today —
  // the gate is closed, so the card must say so instead of showing a switch
  // that looks live. Derived at render; never synced into state by an effect.
  const openalgoAckStale = f.openalgoEnabled && !isAckCurrent(f.openalgoAckVersion);
  const openalgoGateReason = openAlgoGate({
    enabled: f.openalgoEnabled,
    ackVersion: f.openalgoAckVersion,
  }).reason;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Integrations (advanced)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3" data-testid="integrations-section">
          <div className="flex items-center justify-between rounded-md border border-border bg-card-hover/40 px-3 py-2">
            <div>
              <div className="text-sm font-medium">OpenAlgo API pulls (third-party server you run)</div>
              <div className="text-xs text-muted-foreground">
                Adds a same-day API pull for Groww, Upstox, Paytm Money and Kotak through an OpenAlgo
                instance on your own machine.{" "}
                <span className="text-warning">Your broker credentials go into OpenAlgo, not Vyuha.</span>{" "}
                Turning it on opens the full disclosure first — you accept it there, not here. Saved
                immediately, both ways: no need to press Save settings.
              </div>
            </div>
            <Switch
              checked={f.openalgoEnabled}
              onCheckedChange={(v) => f.toggleOpenalgo(Boolean(v))}
              data-testid="openalgo-switch"
            />
          </div>

          {/* Sits ADJACENT to the OpenAlgo row above and names it — this used
              to trail the auto-pull toggle, where it read as describing that
              instead. There are FOUR direct API pulls (Zerodha, Dhan, Angel
              One, Upstox), not three. */}
          <p className="text-xs text-muted-foreground">
            OpenAlgo is off by default, and everything else in Vyuha works without it — every broker
            still imports by file, and the four direct API pulls (Zerodha, Dhan, Angel One and Upstox)
            are unaffected.
          </p>

          {openalgoAckStale && (
            <div className="rounded-md border border-warning/40 bg-warning/5 px-3 py-2">
              {/* Verbatim from the gate itself (lib/domain/openalgo-disclosure.ts),
                  so the reason the pull refuses and the reason shown here are one
                  string. The switch reads on because it IS on in the database —
                  what has lapsed is the acceptance, and that is said out loud. */}
              <p className="text-xs text-warning">{openalgoGateReason}</p>
              <div className="mt-2">
                <Button type="button" size="sm" variant="outline" onClick={() => f.setOpenalgoDialogOpen(true)}>
                  Read it again
                </Button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between rounded-md border border-border bg-card-hover/40 px-3 py-2">
            <div>
              <div className="text-sm font-medium">Auto-pull saved brokers on launch (once per day)</div>
              <div className="text-xs text-muted-foreground">
                On the first open of the day, pulls today&apos;s trades from connections that work
                unattended — Angel One, Upstox, and Dhan with PIN + TOTP saved. Zerodha and OpenAlgo are
                never auto-pulled. <span className="text-warning">Anything the manual flow would stop and
                ask about (duplicates, collisions) is skipped, never force-committed</span> — it waits in
                Import. Save settings to apply.
              </div>
            </div>
            <Switch checked={f.autoPull} onCheckedChange={(v) => f.setAutoPull(Boolean(v))} data-testid="auto-pull-switch" />
          </div>

          <SaveSettingsButton />
        </CardContent>
      </Card>

      <OpenAlgoDialog
        open={f.openalgoDialogOpen}
        onOpenChange={f.setOpenalgoDialogOpen}
        onAccept={f.acceptOpenalgo}
      />
    </>
  );
}

export function FirstRunCard() {
  const { rerunSetup, setupPending } = useSettingsForm();
  return (
    <Card>
      <CardHeader>
        <CardTitle>First-run setup</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-xs text-muted-foreground">
          The four-step wizard that names this account, points at the three ways to get trades in,
          and mentions the optional Telegram digest. It opens over the dashboard the next time you
          open Vyuha, and skipping it again is one click. Nothing in your journal changes either way.
        </p>
        <Button type="button" variant="outline" onClick={() => void rerunSetup()} disabled={setupPending} data-testid="rerun-setup">
          {setupPending ? "Working…" : "Run setup again"}
        </Button>
      </CardContent>
    </Card>
  );
}

export function AppUpdatesCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>App updates</CardTitle>
      </CardHeader>
      <CardContent className="text-xs text-muted-foreground">
        The desktop app checks for a new signed release once at launch. Nothing ever installs on its
        own: you get a dialog with <span className="text-foreground">Update now</span> /{" "}
        <span className="text-foreground">Later</span>, and your journal database is backed up
        automatically before any migration. Offline launches skip the check silently.
      </CardContent>
    </Card>
  );
}

/**
 * Appearance — previews live on <html>, persists through its OWN route
 * (/api/settings/appearance), and sits last on the page (owner, 2026-09-16).
 */
export function AppearanceCard() {
  const router = useRouter();
  const { current, setSavedLook } = useSettingsForm();
  const [theme, setTheme] = useState(current.theme);
  const [skin, setSkin] = useState<Skin>(asSkin(current.accentSkin));
  const [density, setDensity] = useState(current.density ?? "compact");
  const reduceMotion = parseReduceMotion(useStoredValue(REDUCE_MOTION_KEY));
  const [tintIntensity, setTint] = useState(clampIntensity(current.tintIntensity));
  const [panelStyle, setPanelStyle] = useState<PanelStyle>(asPanelStyle(current.panelStyle));
  const [customTheme, setCustomTheme] = useState<CustomTheme>(
    parseCustomTheme(current.customTheme) ?? DEFAULT_CUSTOM_THEME,
  );
  const [wallpaperStoredName, setWallpaperName] = useState<string | null>(current.wallpaperStoredName ?? null);
  const [wallpaperOpacity, setWallpaperOpacity] = useState(
    clampIntensity(current.wallpaperOpacity ?? DEFAULT_WALLPAPER_OPACITY),
  );
  // The last built-in skin picked — the seed for the custom builder's "Start from …".
  const [sourceSkin, setSourceSkin] = useState<Skin>(() => {
    const s = asSkin(current.accentSkin);
    return s === "custom" ? "luxe" : s;
  });
  const [pending, setPending] = useState(false);

  const themeSide: Theme = theme === "light" ? "light" : "dark";

  /**
   * One live-preview path for everything that lands on <html>: the inline
   * --color-* / --wallpaper vars (the same appearanceVars() app/layout.tsx
   * server-renders) plus the skin / panel / wallpaper classes. Every appearance
   * handler funnels through here with its own field overridden, so a skin
   * change re-applies the chrome at the current intensity, a theme change
   * re-derives the custom side, and switching to Terminal REMOVES the tint.
   */
  function preview(next: {
    skin?: Skin;
    theme?: Theme;
    intensity?: number;
    panelStyle?: PanelStyle;
    customTheme?: CustomTheme;
    wallpaper?: { storedName: string | null; opacity: number };
  } = {}) {
    adoptServerVars();
    const s = next.skin ?? skin;
    const wp = next.wallpaper ?? { storedName: wallpaperStoredName, opacity: wallpaperOpacity };
    applyAppearancePreview(
      appearanceVars({
        skin: s,
        theme: next.theme ?? themeSide,
        intensity: next.intensity ?? tintIntensity,
        customTheme: next.customTheme ?? customTheme,
        wallpaper: wp,
      }),
      { skin: s, panel: next.panelStyle ?? panelStyle, wallpaper: Boolean(wp.storedName) },
    );
  }

  // Apply theme to <html> instantly for live preview.
  function applyTheme(next: string) {
    setTheme(next);
    document.documentElement.classList.toggle("theme-light", next === "light");
    // The chrome tint and the custom theme are per-side: re-derive them.
    preview({ theme: next === "light" ? "light" : "dark" });
  }
  /** Live preview — same mechanism as applyTheme, so the picker shows the real
   *  thing rather than a swatch approximation. The skin class AND the skin's
   *  chrome tint at the current intensity go on together, so two skins never
   *  share a canvas by hex in the picker either. */
  function applySkin(next: Skin) {
    setSkin(next);
    if (next !== "custom") setSourceSkin(next);
    preview({ skin: next });
  }
  function applyTint(next: number) {
    setTint(next);
    preview({ intensity: next });
  }
  function applyPanelStyle(next: PanelStyle) {
    setPanelStyle(next);
    preview({ panelStyle: next });
  }
  function applyCustomTheme(next: CustomTheme) {
    setCustomTheme(next);
    preview({ customTheme: next });
  }
  function applyWallpaperOpacity(next: number) {
    setWallpaperOpacity(next);
    preview({ wallpaper: { storedName: wallpaperStoredName, opacity: next } });
  }
  function onWallpaperUploaded(storedName: string) {
    setWallpaperName(storedName);
    preview({ wallpaper: { storedName, opacity: wallpaperOpacity } });
    // The upload route wrote the column itself; the layout must learn the new
    // file so a hard reload after "Save" (or without it) shows the same thing.
    router.refresh();
  }
  function onWallpaperRemoved() {
    setWallpaperName(null);
    preview({ wallpaper: { storedName: null, opacity: wallpaperOpacity } });
    router.refresh();
  }
  function applyDensity(next: string) {
    setDensity(next);
    document.documentElement.classList.toggle("density-comfortable", next === "comfortable");
  }

  const tintDisabledReason =
    skin === "mono"
      ? "Terminal is deliberately flat — it takes no tint."
      : skin === "custom"
        ? "Custom theme sets its own chrome; the tint curve does not apply."
        : null;

  /** Appearance's own save — route handler + fetch + router.refresh(), never a server action. */
  async function saveAppearance() {
    setPending(true);
    try {
      const res = await fetch("/api/settings/appearance", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          theme, accentSkin: skin, density,
          // customTheme goes only while the Custom skin is selected ("Save as
          // my theme" is explicit); otherwise it is omitted and the stored
          // theme is kept. wallpaperStoredName is NOT sent — the upload route
          // owns that column.
          tintIntensity, panelStyle, wallpaperOpacity,
          ...(skin === "custom" && { customTheme }),
        }),
      });
      const json = await res.json();
      const text = json.message ?? (json.ok ? "Saved." : "Failed.");
      if (json.ok) {
        toast.success(text);
        setSavedLook({ theme, accentSkin: skin, density });
        // The vars/classes on <html> are server-rendered by the root layout.
        router.refresh();
      } else toast.error(text);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2" data-testid="appearance-section">
        <div className="sm:col-span-2 space-y-2">
          <Label>Accent skin</Label>
          <div className="flex flex-wrap gap-2">
            {SKINS.map((id) => {
              const m = SKIN_META[id];
              const active = skin === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => applySkin(id)}
                  title={m.hint}
                  aria-pressed={active}
                  className={cn(
                    "flex items-center gap-2 rounded-[var(--radius-pill)] border px-3 py-1.5 text-xs transition-colors",
                    active
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  )}
                >
                  {/* The three roles, in order: interactive / money / analytics. */}
                  <span className="flex shrink-0 overflow-hidden rounded-full" aria-hidden>
                    <span className="size-3" style={{ background: m.swatch.primary }} />
                    <span className="size-3" style={{ background: m.swatch.money }} />
                    <span className="size-3" style={{ background: m.swatch.analytics }} />
                  </span>
                  {m.label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            {SKIN_META[skin].hint}{" "}
            <span className="text-foreground">
              Money reads {SKIN_META[skin].moneyLabel} in this skin.
            </span>{" "}
            Profit and loss colours never change — those belong to the
            colourblind-safe setting in Preferences.
          </p>
        </div>

        <Field label="Theme">
          <Select value={theme} onChange={(e) => applyTheme(e.target.value)}>
            <option value="dark">Dark (terminal)</option>
            <option value="light">Light</option>
          </Select>
        </Field>
        <Field label="Display density">
          <Select value={density} onChange={(e) => applyDensity(e.target.value)}>
            <option value="compact">Compact (terminal default)</option>
            <option value="comfortable">Comfortable (larger type)</option>
          </Select>
        </Field>
        {/* v4.9.0 C8: per device, applied at once (no Save) — localStorage via
            use-stored-value; ReduceMotionSync in the sidebar sets html.motion-reduce. */}
        <Field label="Motion">
          <Select
            value={reduceMotion ? "reduced" : "full"}
            onChange={(e) => writeStored(REDUCE_MOTION_KEY, serializeReduceMotion(e.target.value === "reduced"))}
          >
            <option value="full">Full (follows your system setting)</option>
            <option value="reduced">Reduce motion (on this device)</option>
          </Select>
        </Field>

        <TintControl value={tintIntensity} onChange={applyTint} disabledReason={tintDisabledReason} />
        <PanelStyleSelect value={panelStyle} onChange={applyPanelStyle} />

        {skin === "custom" && (
          <div className="sm:col-span-2">
            <CustomThemeBuilder
              value={customTheme}
              onChange={applyCustomTheme}
              activeTheme={themeSide}
              sourceSkin={sourceSkin}
              intensity={tintIntensity}
            />
          </div>
        )}

        <div className="sm:col-span-2">
          <WallpaperPicker
            storedName={wallpaperStoredName}
            opacity={wallpaperOpacity}
            onOpacityChange={applyWallpaperOpacity}
            onUploaded={onWallpaperUploaded}
            onRemoved={onWallpaperRemoved}
          />
        </div>

        <p className="text-xs text-muted-foreground sm:col-span-2">
          Everything above previews at once and is kept by{" "}
          <span className="text-foreground">Save appearance</span> below — it saves on its own, apart
          from the rest of Settings. Leave without saving and the app reverts to what was stored.
        </p>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="button" onClick={() => void saveAppearance()} disabled={pending} data-testid="save-appearance">
            {pending ? "Saving…" : "Save appearance"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
