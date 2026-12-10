import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, sqlite } from "@/lib/db";
import { accounts, chargeConfig, riskConfig, settings, capitalSnapshots } from "@/lib/db/schema";
import { repriceCapTrades } from "@/lib/queries/risk-cap";
import { parseRiskFreeEdit, riskFreeOf } from "@/lib/domain/risk-free";
import { todayIstIso } from "@/lib/domain/trading-day";
import { and, eq, sql } from "drizzle-orm";
import { recordAudit } from "@/lib/audit";
import { getSelectedAccountId } from "@/lib/queries/accounts";
import { WORKSPACES } from "@/lib/domain/workspace";
import { PANEL_STYLES, parseCustomTheme, serializeCustomTheme } from "@/lib/domain/appearance";
import { DEFAULT_REGIME_THRESHOLDS } from "@/lib/atlas/regime";
import {
  parseRegimeThresholds,
  serializeRegimeThresholds,
  thresholdsFromObject,
  validateRegimeThresholds,
} from "@/lib/atlas/regime-thresholds";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";

const numOrNull = (v: unknown): number | null => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const intOrNull = (v: unknown): number | null => {
  const n = numOrNull(v);
  return n == null ? null : Math.round(n);
};

/**
 * Move one bucket's opening-capital checkpoint for ONE account.
 *
 * The account id is a PARAMETER, deliberately: this used to call
 * `getWriteAccountId()` itself, whose no-selection fallback WAS "the lowest
 * account id" (removed in v3.8 — it now throws). Saving Settings from the
 * All-accounts view therefore rewrote
 * account #1's capital_snapshots rows — equity 13,00,000 → 7,77,777 in the
 * probe — and still answered "Settings saved." `lib/queries/capital.ts` reads
 * snapshots account-scoped, so account #1 then showed an opening capital that
 * came from the GLOBAL settings row. 0 is a view, not a place (invariant 9);
 * the resolver is no longer reachable from this file at all.
 */
function syncOpeningSnapshot(accountId: number, bucket: "equity" | "active", asOfDate: string, opening: number) {
  const existing = db
    .select()
    .from(capitalSnapshots)
    .where(and(eq(capitalSnapshots.accountId, accountId), eq(capitalSnapshots.bucket, bucket)))
    .orderBy(capitalSnapshots.asOfDate)
    .all()[0];
  if (existing) {
    db.update(capitalSnapshots)
      .set({ asOfDate, openingCapital: opening, available: opening - existing.deployed })
      .where(eq(capitalSnapshots.id, existing.id))
      .run();
  } else {
    db.insert(capitalSnapshots)
      .values({ accountId, bucket, asOfDate, openingCapital: opening, deployed: 0, available: opening, realisedPnlToDate: 0 })
      .run();
  }
}

const SettingsSchema = z.object({
  goLiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  equityCapital: z.coerce.number().min(0),
  activeCapital: z.coerce.number().min(0),
  theme: z.enum(["dark", "light"]),
  // The Tape/Ice accent skins were retired in v3 (see app/globals.css). The
  // enum still ACCEPTS them on purpose: settings rows written before v3 hold
  // "tape"/"ice", and a restored backup replays them through this route — a
  // narrowed enum would turn those into a 400 on an otherwise valid save.
  // Nothing renders them any more, and the default quietly normalises the row
  // to "terminal" now that the form no longer sends the field.
  // v4 restored skins as coordinated triples. "terminal" is still ACCEPTED
  // — it is the pre-v4 column default on every install and arrives in any
  // restored backup — and asSkin() maps it to Luxe, which is what it has
  // rendered as since v3. The new flat skin is "mono" precisely so that
  // old string never has to change meaning.
  // "ice" and "royal" were retired in v2.99.96 (near-duplicates of Sapphire /
  // Luxe+Aurora) but stay ACCEPTED for the same restored-backup reason;
  // asSkin() maps both to Sapphire. Lime / Rose / Ember replaced them.
  // "custom" (v2.99.97) renders the user's own hexes from `customTheme`.
  accentSkin: z
    .enum(["luxe", "mono", "tape", "sapphire", "aurora", "lime", "rose", "ember", "custom", "ice", "royal", "terminal"])
    .default("terminal"),
  density: z.enum(["compact", "comfortable"]).default("compact"),
  // ── Appearance (lib/domain/appearance.ts) ──
  // Each is OPTIONAL: a body that omits a field keeps the stored value (a form
  // that only knows the older fields must not reset someone's tint or wipe
  // their custom theme). A fresh row takes the column defaults (50 / luxe /
  // NULL / 35).
  tintIntensity: z.coerce.number().int().min(0).max(100).optional(),
  panelStyle: z.enum(PANEL_STYLES).optional(),
  // Stored as JSON text; the object or its string are both accepted, and each
  // of the 14 hexes must be a strict #rrggbb — anything else is a 400, never a
  // half-parsed theme in the column. Explicit null / "" clears it; absent keeps.
  customTheme: z
    .unknown()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      if (v === null || v === "") return null;
      const t = parseCustomTheme(v);
      if (!t) {
        ctx.addIssue({ code: "custom", message: "Custom theme needs a #rrggbb for every colour in both themes." });
        return z.NEVER;
      }
      return serializeCustomTheme(t);
    }),
  wallpaperOpacity: z.coerce.number().int().min(0).max(100).optional(),
  // wallpaperStoredName is deliberately NOT accepted here — the wallpaper
  // upload route owns that column.
  workspace: z.enum(WORKSPACES).default("both"),
  fyStartMonth: z.coerce.number().int().min(1).max(12),
  defaultBuyOrders: z.coerce.number().int().min(1).max(50),
  defaultSellOrders: z.coerce.number().int().min(1).max(50),
  colorblindSafe: z.coerce.boolean(),
  autoMtmEnabled: z.coerce.boolean(),
  // Auto-pull on launch (v3.6). OPTIONAL like the OpenAlgo pair below — an
  // older form that omits it must not silently switch it off — and a real
  // z.boolean() for the same string-"false" reason.
  autoPullEnabled: z.boolean().optional(),
  // ── OpenAlgo integration (v2.99.99) ──
  // Both are OPTIONAL, like the appearance fields above: a body that omits them
  // keeps the stored value. Every settings form that predates this feature
  // sends neither, and an absent field must not silently revoke a consent the
  // user gave (nor grant one they did not).
  //
  // z.boolean(), NOT z.coerce.boolean(), deliberately: coercion is truthiness,
  // so the STRING "false" would arrive as `true` — and this is the one boolean
  // where that re-opens a gate the user closed. The consent dialog sends a real
  // JSON boolean, so nothing legitimate is rejected by the stricter type.
  openalgoEnabled: z.boolean().optional(),
  // Which disclosure version was accepted. Explicit null clears the acceptance
  // (which closes the gate — see openAlgoGate); absent keeps what is stored.
  openalgoAckVersion: z.string().nullable().optional(),
});

/**
 * Settings editors save via fetch() (not server actions) so the Settings route is
 * NOT auto-refreshed — keeping each editor's in-progress selection/edits intact.
 * Consumer routes are revalidated here so dashboards reflect the change on navigation.
 */
export const POST = tenantRoute(async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, message: "Bad request" }, { status: 400 });
  }
  const now = sql`(datetime('now'))`;

  if (body.type === "charge") {
    const id = Number(body.id);
    if (!Number.isFinite(id)) return NextResponse.json({ ok: false, message: "No row selected" }, { status: 400 });
    // The row as it stands, read BEFORE the write — an audit entry with no
    // `before` at all is not a diff, it is a claim that every rate was set
    // from nothing.
    const prior = db.select().from(chargeConfig).where(eq(chargeConfig.id, id)).get();
    // Every written rate computed ONCE and used by both the UPDATE and the
    // snapshot (the lib/queries/review.ts rule). The old audit re-derived three
    // of these from `body` WITHOUT the coalesce, so clearing the STT box —
    // which really moves stt_pct to 0 and reprices every trade in the segment —
    // stored `"sttPct": null` next to a row holding 0, while reporting
    // `brokeragePct` and `gstPct` as changes that never happened.
    const rates = {
      brokerageFlat: numOrNull(body.brokerageFlat),
      brokeragePct: numOrNull(body.brokeragePct) ?? 0,
      brokerageCap: numOrNull(body.brokerageCap),
      brokerageFloor: numOrNull(body.brokerageFloor) ?? 0,
      sttPct: numOrNull(body.sttPct) ?? 0,
      exchangeTxnPct: numOrNull(body.exchangeTxnPct) ?? 0,
      sebiPct: numOrNull(body.sebiPct) ?? 0,
      stampPct: numOrNull(body.stampPct) ?? 0,
      ipftPct: numOrNull(body.ipftPct) ?? 0,
      gstPct: numOrNull(body.gstPct) ?? 0.18,
      dpCharge: numOrNull(body.dpCharge) ?? 0,
      mtfInterestAnnual: numOrNull(body.mtfInterestAnnual) ?? 0,
    };
    db.update(chargeConfig)
      .set({
        ...rates,
        // Pins the row against the seed refresh — see chargeConfig.userEdited.
        userEdited: true,
        updatedAt: now,
      })
      .where(eq(chargeConfig.id, id))
      .run();
    // Key-identical sides over all twelve priced columns — a rate that moved
    // can no longer be the one the log leaves out. `userEdited` and
    // `updatedAt` are deliberately on NEITHER side: the first is a constant
    // `true` on this path and the second is SQLite's datetime('now'), a SQL
    // expression rather than a value this code holds. Symmetry is the rule.
    recordAudit({
      entity: "charge_config",
      entityId: id,
      action: "update",
      summary: `charge rate #${id} edited`,
      before: prior ? (Object.fromEntries(Object.keys(rates).map((k) => [k, prior[k as keyof typeof rates]])) as Record<string, unknown>) : null,
      after: rates,
    });
    return NextResponse.json({ ok: true, message: "Charge rate saved." });
  }

  if (body.type === "risk") {
    const rows = Array.isArray(body.rows) ? body.rows : [];
    let updated = 0;
    let repriced = 0;
    // D1 (v4.4.0) — ONE transaction: the rows, their `capScheme`, and the cap-R
    // of every trade that follows the cap. A cap is a UNIT (owner ruling OQ1),
    // so a save that moved it without re-pricing would leave two units averaged
    // into one Avg R; a failure part-way leaves both exactly as they were.
    //
    // `capScheme: 1` on every posted row: the editor posts every row on each
    // save, so from here on a 9500 in any row is a value the user saw and kept
    // (a legacy seed literal renders BLANK in the editor and arrives as null =
    // inherit — lib/risk/limits.ts `isLegacySeedCap`).
    db.transaction((tx) => {
      for (const row of rows) {
        const id = Number(row.id);
        if (!Number.isFinite(id)) continue;
        tx.update(riskConfig)
          .set({
            perTradeMaxLoss: numOrNull(row.perTradeMaxLoss),
            maxOpen: intOrNull(row.maxOpen),
            maxTradesDay: intOrNull(row.maxTradesDay),
            dailyLossStop: numOrNull(row.dailyLossStop),
            concentrationPct: numOrNull(row.concentrationPct),
            monthlyTargetBase: numOrNull(row.monthlyTargetBase),
            monthlyTargetStretch: numOrNull(row.monthlyTargetStretch),
            capScheme: 1,
            updatedAt: now,
          })
          .where(eq(riskConfig.id, id))
          .run();
        updated++;
      }
      repriced = repriceCapTrades(sqlite);
    });
    for (const p of ["/", "/trades", "/targets/equity", "/targets/active", "/reports/edge-clinic", "/risk"]) revalidatePath(p);
    recordAudit({
      entity: "risk_config",
      action: "update",
      summary: `${updated} risk rule${updated === 1 ? "" : "s"} edited${repriced ? `; ${repriced} cap-R trade${repriced === 1 ? "" : "s"} re-priced` : ""}`,
    });
    return NextResponse.json({
      ok: true,
      repriced,
      message: `Saved ${updated} risk rule${updated === 1 ? "" : "s"}.${repriced ? ` ${repriced} trade${repriced === 1 ? "" : "s"} measured in your per-trade cap now read in the new cap.` : ""}`,
    });
  }

  // D5 (v4.4.0) — the risk-free rate: ONE dated setting. A percentage in, ppm
  // stored; the date is required (a rate is a statement about a day) and may
  // not be in the future. Its own type, so the main settings form — which
  // never sends it — cannot reset it.
  if (body.type === "riskFree") {
    const parsed = parseRiskFreeEdit({ ratePct: body.ratePct, asOf: body.asOf }, todayIstIso());
    if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });
    const existing = db.select().from(settings).limit(1).all()[0];
    if (!existing) return NextResponse.json({ ok: false, message: "No settings row to save onto." }, { status: 400 });
    const before = { riskFreeRatePpm: existing.riskFreeRatePpm, riskFreeAsOf: existing.riskFreeAsOf };
    const after = { riskFreeRatePpm: parsed.ppm, riskFreeAsOf: parsed.asOf };
    db.update(settings).set({ ...after, updatedAt: now }).where(eq(settings.id, existing.id)).run();
    recordAudit({ entity: "settings", action: "update", summary: `risk-free rate → ${riskFreeOf(parsed.ppm, parsed.asOf).label}`, before, after });
    for (const p of ["/reports/performance", "/reports/monthly", "/risk"]) revalidatePath(p);
    return NextResponse.json({ ok: true, message: `Risk-free rate saved — ${riskFreeOf(parsed.ppm, parsed.asOf).label}.` });
  }

  if (body.type === "atlas-regime") {
    // v4.6.0 W5 (owner ruling AQ13): the four printed regime thresholds become a
    // setting. Route handler + client fetch + router.refresh(), never a server
    // action (AGENTS.md). `{ reset: true }` returns the column to NULL, i.e. the
    // shipped defaults; otherwise the four numbers are validated by the pure
    // helper (0 ≤ ppm ≤ 1,000,000; each contraction bound strictly below its
    // expansion bound) and stored as the versioned envelope. No label is stored
    // and nothing is recomputed: the read re-derives the label (design review A3).
    const existing = db.select().from(settings).limit(1).all()[0];
    if (!existing) return NextResponse.json({ ok: false, message: "No settings row to save onto." }, { status: 400 });
    const before = parseRegimeThresholds(existing.atlasRegimeThresholds) ?? DEFAULT_REGIME_THRESHOLDS;
    if (body.reset === true) {
      db.update(settings).set({ atlasRegimeThresholds: null, updatedAt: now }).where(eq(settings.id, existing.id)).run();
      recordAudit({ entity: "settings", action: "update", summary: "Atlas regime thresholds reset to defaults", before: { ...before }, after: { ...DEFAULT_REGIME_THRESHOLDS } });
      for (const p of ["/atlas", "/settings"]) revalidatePath(p);
      return NextResponse.json({ ok: true, message: "Regime thresholds reset to the defaults.", thresholds: DEFAULT_REGIME_THRESHOLDS, isDefault: true });
    }
    const t = thresholdsFromObject(body.thresholds ?? body);
    if (!t) return NextResponse.json({ ok: false, message: "All four thresholds are required, as numbers." }, { status: 400 });
    const problem = validateRegimeThresholds(t);
    if (problem) return NextResponse.json({ ok: false, message: problem }, { status: 400 });
    db.update(settings).set({ atlasRegimeThresholds: serializeRegimeThresholds(t), updatedAt: now }).where(eq(settings.id, existing.id)).run();
    recordAudit({ entity: "settings", action: "update", summary: "Atlas regime thresholds edited", before: { ...before }, after: { ...t } });
    for (const p of ["/atlas", "/settings"]) revalidatePath(p);
    return NextResponse.json({ ok: true, message: "Regime thresholds saved. The label is re-read against them on the next Atlas view.", thresholds: t, isDefault: false });
  }

  if (body.type === "settings") {
    const parsed = SettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const v = parsed.data;
    const existing = db.select().from(settings).limit(1).all()[0];

    // Capital is read account-first (lib/queries/capital.ts:35), so it must be
    // WRITTEN account-first too: with an account selected, saving here used to
    // update the global settings row that nothing was reading — "Settings
    // saved." while the number on screen never moved. The remaining fields
    // stay global; only capital is per-account.
    const selectedForCapital = getSelectedAccountId();
    if (selectedForCapital > 0) {
      db.update(accounts)
        .set({ equityCapital: v.equityCapital, activeCapital: v.activeCapital, updatedAt: now })
        .where(eq(accounts.id, selectedForCapital))
        .run();
    }

    const values = {
      goLiveDate: v.goLiveDate,
      equityCapital: v.equityCapital,
      activeCapital: v.activeCapital,
      theme: v.theme,
      accentSkin: v.accentSkin,
      density: v.density,
      ...(v.tintIntensity !== undefined && { tintIntensity: v.tintIntensity }),
      ...(v.panelStyle !== undefined && { panelStyle: v.panelStyle }),
      ...(v.customTheme !== undefined && { customTheme: v.customTheme }),
      ...(v.wallpaperOpacity !== undefined && { wallpaperOpacity: v.wallpaperOpacity }),
      workspace: v.workspace,
      fyStartMonth: v.fyStartMonth,
      defaultBuyOrders: v.defaultBuyOrders,
      defaultSellOrders: v.defaultSellOrders,
      colorblindSafe: v.colorblindSafe,
      autoMtmEnabled: v.autoMtmEnabled,
      ...(v.autoPullEnabled !== undefined && { autoPullEnabled: v.autoPullEnabled }),
      ...(v.openalgoEnabled !== undefined && { openalgoEnabled: v.openalgoEnabled }),
      ...(v.openalgoAckVersion !== undefined && { openalgoAckVersion: v.openalgoAckVersion }),
    };

    // OpenAlgo consent is a DATED RECORD, not just a dialog. The dialog is what
    // the user sees; this is what survives — so the Audit Log gets its own
    // entry whenever the stored value actually changes, carrying the
    // before/after of these two fields ONLY (never the whole settings row).
    const openalgoBefore = {
      openalgoEnabled: existing?.openalgoEnabled ?? false,
      openalgoAckVersion: existing?.openalgoAckVersion ?? null,
    };
    const openalgoAfter = {
      openalgoEnabled: v.openalgoEnabled ?? openalgoBefore.openalgoEnabled,
      openalgoAckVersion: v.openalgoAckVersion !== undefined ? v.openalgoAckVersion : openalgoBefore.openalgoAckVersion,
    };
    const openalgoChanged =
      openalgoBefore.openalgoEnabled !== openalgoAfter.openalgoEnabled ||
      openalgoBefore.openalgoAckVersion !== openalgoAfter.openalgoAckVersion;

    if (existing) {
      db.update(settings).set({ ...values, updatedAt: now }).where(eq(settings.id, existing.id)).run();
    } else {
      db.insert(settings).values(values).run();
    }
    // The SAME guard as the accounts write above, for the same reason. A
    // capital snapshot is one account's dated checkpoint; the All-accounts view
    // has no account to file one against, and guessing the lowest id moved a
    // stranger's opening capital. Settings is not a per-account screen, so
    // refusing the WHOLE save here would be user-hostile — the global row
    // (including its capital columns, which are exactly what the aggregate view
    // reads back via getBucketCapital) saves normally, and only the per-account
    // half is withheld. The response says so rather than claiming a checkpoint
    // that was never written.
    if (selectedForCapital > 0) {
      syncOpeningSnapshot(selectedForCapital, "equity", v.goLiveDate, v.equityCapital);
      syncOpeningSnapshot(selectedForCapital, "active", v.goLiveDate, v.activeCapital);
    }
    const capitalChanged = !existing || existing.equityCapital !== v.equityCapital || existing.activeCapital !== v.activeCapital;
    // Only worth saying when the skipped write would have persisted something:
    // syncOpeningSnapshot stores the go-live date and the opening capital.
    const snapshotSkipped = selectedForCapital === 0 && (capitalChanged || existing?.goLiveDate !== v.goLiveDate);
    recordAudit({
      entity: capitalChanged ? "capital" : "settings",
      action: "update",
      summary: capitalChanged ? `capital → equity ${v.equityCapital} / active ${v.activeCapital}` : "settings updated",
      before: existing ? { equityCapital: existing.equityCapital, activeCapital: existing.activeCapital, goLiveDate: existing.goLiveDate, theme: existing.theme } : null,
      after: { equityCapital: v.equityCapital, activeCapital: v.activeCapital, goLiveDate: v.goLiveDate, theme: v.theme },
    });
    if (openalgoChanged) {
      recordAudit({
        entity: "settings",
        action: "update",
        summary: openalgoAfter.openalgoEnabled
          ? openalgoAfter.openalgoAckVersion
            ? `OpenAlgo integration enabled (disclosure v${openalgoAfter.openalgoAckVersion} accepted)`
            : // Never fabricate the version that was accepted — say plainly
              // that none was recorded. The gate stays closed in this state.
              "OpenAlgo integration enabled, but no disclosure acceptance was recorded"
          : "OpenAlgo integration disabled",
        before: openalgoBefore,
        after: openalgoAfter,
      });
    }
    for (const p of ["/", "/equity", "/active", "/targets/equity", "/targets/active", "/risk", "/trades"]) revalidatePath(p);
    return NextResponse.json({
      ok: true,
      capitalSnapshotSkipped: snapshotSkipped,
      message: snapshotSkipped
        ? "Settings saved — but no capital checkpoint was recorded. “All accounts” is a view, not an account: pick one in the sidebar to set its opening capital."
        : "Settings saved.",
    });
  }

  return NextResponse.json({ ok: false, message: "Unknown type" }, { status: 400 });
});
