// v4.9.0 W2 B-TAX (TX-13) — ITR-3 prefill FRAGMENTS (pure; invariant 2).
//
// WHY FRAGMENTS. The ITR-3 root object requires twelve sections a trading
// journal cannot state (personal info, verification, other heads…), so a whole
// document would have to fabricate them. Each fragment is instead one schedule,
// validated against `#/definitions/<name>` of the department's own schema
// (ITR-3_2026_Main_V1.1.json, draft-04, sha256 66f4bd70… — pinned in
// tests/fixtures/itr/ and tests/itr-prefill.test.ts). A fragment with a required
// value the journal cannot derive is OMITTED with its reason, never zero-filled
// (invariant 6). Whether the offline utility imports a partial JSON is UNVERIFIED
// (owner F1 steps) — that blocks shipping, not building.

/** The one schema on disk: AssessmentYear enum ["2026"] = FY 2025-26. */
export const ITR3_SCHEMA = {
  file: "ITR-3_2026_Main_V1.1.json",
  sha256: "66f4bd705e0e0788fdacb37eb297ace56749d791b84f2f170f4da84236c25e8b",
  assessmentYear: "2026",
  fy: "2025-26",
} as const;

export type PrefillGate =
  | { ok: true; assessmentYear: string }
  | { ok: false; reason: string };

/**
 * Only the FY whose assessment-year schema is bundled may be prefilled. Any
 * other FY refuses with the reason — a schema for another AY is a different
 * document, and validating against the wrong one proves nothing.
 */
export function prefillGate(fy: string): PrefillGate {
  if (fy === ITR3_SCHEMA.fy) return { ok: true, assessmentYear: ITR3_SCHEMA.assessmentYear };
  return {
    ok: false,
    reason: `AY schema not published (MANIFEST): the bundled ITR-3 schema is for FY ${ITR3_SCHEMA.fy} (AY 2026-27) only; FY ${fy} cannot be prefilled.`,
  };
}

/** The schedules TX-13 emits (definition names in the schema). */
export const PREFILL_DEFINITIONS = ["Schedule112A", "ScheduleCGFor23", "ITR3ScheduleBP", "ScheduleCFL", "TradingAccount"] as const;
export type PrefillDefinition = (typeof PREFILL_DEFINITIONS)[number];

/** Schedules deliberately not emitted while the set-off choice (F2) is open. */
export const PREFILL_OMITTED_WHILE_F2_OPEN = {
  ScheduleCYLA: "Omitted: the current-year set-off depends on a choice the taxpayer makes (F2 open) — the journal states the alternatives, not one of them.",
  ScheduleBFLA: "Omitted: the brought-forward set-off depends on a choice the taxpayer makes (F2 open) — the journal states the alternatives, not one of them.",
} as const;

/**
 * The schedules whose REQUIRED members are facts a trading journal does not
 * record. Each is omitted with this reason — never emitted with zeros standing
 * in for facts nobody stated (invariant 6). The journal's own figures for them
 * are on the packet's sheets, for the CA to carry across.
 */
export const PREFILL_OMITTED_NOT_IN_JOURNAL: Record<Exclude<PrefillDefinition, "Schedule112A">, string> = {
  ScheduleCGFor23:
    "Omitted: its required members include land/building and slump sales, NRI and DTAA sections, deemed and pass-through gains, and the current-year loss set-off (F2 open) — facts this journal does not record. Its s.111A / s.112A figures are on the packet's Schedules sheet.",
  ITR3ScheduleBP:
    "Omitted: it computes from the whole business's profit and loss account (Part A-P&L), depreciation and s.28–44 adjustments — this journal holds only the trading heads. The speculative and F&O figures are on the packet's ITR heads sheet.",
  ScheduleCFL:
    "Omitted: it carries every head's losses per assessment year (house property, other business losses) — this journal holds only its own capital-gains and trading losses, on the packet's Carry forward sheet.",
  TradingAccount:
    "Omitted: its required totals (operating revenue, gross receipts, direct expenses) are the whole business's — the journal states only intraday and F&O turnover and income, on the packet's ITR heads sheet.",
};

/** One s.112A sale, as the query half hands it over (rupees; prices REAL). */
export interface Prefill112ARow {
  isin: string | null;
  name: string;
  /** Units sold in this row. */
  qty: number;
  sellValue: number;
  buyValue: number;
  netPnl: number;
  /** TOTAL FMV on 31-01-2018 the classifier consumed (`fmvTotalOf`, s.55(2)(ac)); null when the journal has none. */
  fmvTotal: number | null;
  /** null = the journal does not know this sale's STT. */
  sttCtt: number | null;
  /** The engine's own add-backs (classifyGain): STT, and MTF interest + pledge. */
  addedBackStt: number;
  addedBackMtf: number;
  /** Acquired before 01-02-2018 (cg-heads `grandfatherEligible`). */
  grandfatherEligible: boolean;
}

export type FragmentResult<T> = { ok: true; value: T } | { ok: false; reason: string };

const int = (n: number) => Math.round(n);

/**
 * Schedule 112A, column by column, per the department's validation rules
 * 485–492 (ITR-3 AY 2026-27 V1.0, p.29):
 *   6 = sale value; 8 = cost without indexation; 11 = 4 × 10 (FMV); 9 = lower of 6 and 11
 *   (acquired before 01-02-2018 only); 7 = higher of 8 and 9; 12 = transfer expenditure;
 *   13 = 7 + 12; 14 = 6 − 13. Rule 492: for "AE" (after 31-01-2018) columns 4, 5,
 *   10 and 11 cannot be greater than zero — so 4/5 are left out and 9/10/11 are 0
 *   by the FORM's rule, not by a guess.
 * Column 12 is the expenditure the engine deducts: sale − cost − net P&L, less the
 * STT and financing costs it adds back (proviso to s.48), so Σ col 14 equals the
 * engine's taxable s.112A gain within the per-row integer rounding (≤ ₹0.5 × 4 per row).
 * Column 11 is the FMV TOTAL the engine consumed; column 10 is that total ÷ units sold.
 * Refuses (with the reason) when a row lacks an ISIN, a pre-2018 lot lacks its FMV,
 * a sale's STT is unknown, or there is no s.112A sale at all.
 */
export function schedule112A(rows: readonly Prefill112ARow[]): FragmentResult<Record<string, unknown>> {
  if (rows.length === 0) return { ok: false, reason: "Omitted: no s.112A sale in this FY." };
  const noIsin = rows.filter((r) => !r.isin);
  if (noIsin.length) return { ok: false, reason: `Omitted: ${noIsin.length} s.112A sale(s) carry no ISIN (${noIsin.map((r) => r.name).join(", ")}); column 2 is required.` };
  const noQty = rows.filter((r) => !(r.qty > 0));
  if (noQty.length) return { ok: false, reason: `Omitted: ${noQty.length} s.112A sale(s) state no quantity (${noQty.map((r) => r.name).join(", ")}); columns 4–5 cannot be stated.` };
  const noFmv = rows.filter((r) => r.grandfatherEligible && r.fmvTotal == null);
  if (noFmv.length) return { ok: false, reason: `Omitted: ${noFmv.length} lot(s) acquired before 01-02-2018 have no 31-01-2018 FMV (${noFmv.map((r) => r.name).join(", ")}); columns 10–11 are required.` };
  const noStt = rows.filter((r) => r.sttCtt == null);
  if (noStt.length) return { ok: false, reason: `Omitted: the STT of ${noStt.length} sale(s) is unknown (${noStt.map((r) => r.name).join(", ")}), so column 12 (transfer expenditure, STT excluded) cannot be stated.` };

  const dtls = rows.map((r) => {
    const col6 = int(r.sellValue);
    const col8 = int(r.buyValue);
    const be = r.grandfatherEligible;
    const col11 = be ? int(r.fmvTotal as number) : 0;
    const col9 = be ? Math.min(col6, col11) : 0;
    const col7 = Math.max(col8, col9);
    const col12 = int(r.sellValue - r.buyValue - r.netPnl - r.addedBackStt - r.addedBackMtf);
    const col13 = col7 + col12;
    return {
      ShareOnOrBefore: be ? "BE" : "AE",
      ISINCode: r.isin as string,
      ShareUnitName: r.name,
      ...(be ? { NumSharesUnits: r.qty, SalePricePerShareUnit: r.sellValue / r.qty } : {}),
      // Required by the schema; rule 492 holds it at 0 for an AE row.
      FairMktValuePerShareunit: be ? (r.fmvTotal as number) / r.qty : 0,
      TotSaleValue: col6,
      CostAcqWithoutIndx: col7,
      AcquisitionCost: col8,
      LTCGBeforelower6and11: col9,
      TotFairMktValueCapAst: col11,
      ExpExclCnctTransfer: col12,
      TotalDeductions: col13,
      Balance: col6 - col13,
    };
  });
  const neg = dtls.filter((d) => d.ExpExclCnctTransfer < 0);
  if (neg.length) return { ok: false, reason: `Omitted: ${neg.length} sale(s) state charges below the STT added back — column 12 would be negative.` };
  const sum = (k: keyof (typeof dtls)[number]) => dtls.reduce((s, d) => s + (d[k] as number), 0);
  return {
    ok: true,
    value: {
      Schedule112ADtls: dtls,
      SaleValue112A: sum("TotSaleValue"),
      CostAcqWithoutIndx112A: sum("CostAcqWithoutIndx"),
      AcquisitionCost112A: sum("AcquisitionCost"),
      LTCGBeforelowerB1B2112A: sum("LTCGBeforelower6and11"),
      FairMktValueCapAst112A: sum("TotFairMktValueCapAst"),
      ExpExclCnctTransfer112A: sum("ExpExclCnctTransfer"),
      Deductions112A: sum("TotalDeductions"),
      Balance112A: sum("Balance"),
    },
  };
}

export interface ItrPrefill {
  fy: string;
  /** Refused for an FY whose schema is not bundled. */
  gate: PrefillGate;
  fragments: { definition: PrefillDefinition; value: Record<string, unknown> }[];
  omitted: { definition: string; reason: string }[];
}

/** The whole prefill for one FY: the fragments the journal can state, every other one with its reason. */
export function buildItrPrefill(fy: string, rows112A: readonly Prefill112ARow[]): ItrPrefill {
  const gate = prefillGate(fy);
  if (!gate.ok) return { fy, gate, fragments: [], omitted: [] };
  const fragments: ItrPrefill["fragments"] = [];
  const omitted: ItrPrefill["omitted"] = [];
  const s112a = schedule112A(rows112A);
  if (s112a.ok) fragments.push({ definition: "Schedule112A", value: s112a.value });
  else omitted.push({ definition: "Schedule112A", reason: s112a.reason });
  for (const [definition, reason] of Object.entries(PREFILL_OMITTED_NOT_IN_JOURNAL)) omitted.push({ definition, reason });
  for (const [definition, reason] of Object.entries(PREFILL_OMITTED_WHILE_F2_OPEN)) omitted.push({ definition, reason });
  return { fy, gate, fragments, omitted };
}
