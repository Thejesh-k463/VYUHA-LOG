import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import Ajv from "ajv";
import { ITR3_SCHEMA, PREFILL_DEFINITIONS, buildItrPrefill, prefillGate, schedule112A, type Prefill112ARow } from "@/lib/analytics/itr-prefill";
import { grandfatheredCost } from "@/lib/analytics/capital-gains";

/**
 * v4.9.0 W2 B-TAX (TX-13) — the prefill harness: the department's own ITR-3
 * schema (draft-04) is a pinned fixture, and every fragment validates against
 * `#/definitions/<name>` with ajv 6 (devDependency, tests only).
 */

const FIXTURE = path.join(process.cwd(), "tests/fixtures/itr", ITR3_SCHEMA.file);
let ajv: Ajv.Ajv;

// ajv compiles the 1 MB schema once (~0.9 s measured locally, W2-A review);
// raised for the Windows runner (AGENTS.md Testing).
beforeAll(() => {
  const schema = JSON.parse(readFileSync(FIXTURE, "utf8"));
  ajv = new Ajv({ schemaId: "id", meta: false, allErrors: true });
  ajv.addMetaSchema(JSON.parse(readFileSync(path.join(process.cwd(), "node_modules/ajv/lib/refs/json-schema-draft-04.json"), "utf8")));
  ajv.addSchema(schema, "itr3");
  // Compile every fragment validator HERE, not lazily inside the first it.
  for (const name of PREFILL_DEFINITIONS) ajv.getSchema(`itr3#/definitions/${name}`);
}, 60_000);

describe("the ITR-3 schema fixture", () => {
  // The official file is pure CRLF (24,599 CRLF, no bare LF). core.autocrlf stores
  // it LF in git, so a Linux checkout differs byte-wise: the pin hashes the bytes
  // with line endings normalised BACK to CRLF, which is the official file exactly.
  it("is the downloaded official file (sha256 pinned, CRLF-normalised)", () => {
    const crlf = readFileSync(FIXTURE, "utf8").replace(/\r?\n/g, "\r\n");
    expect(createHash("sha256").update(crlf, "utf8").digest("hex")).toBe(ITR3_SCHEMA.sha256);
  });
  it("names the assessment year the gate admits", () => {
    const schema = JSON.parse(readFileSync(FIXTURE, "utf8"));
    expect(schema.definitions.Form_ITR3.properties.AssessmentYear.enum).toEqual([ITR3_SCHEMA.assessmentYear]);
  });
  it.each(PREFILL_DEFINITIONS)("%s is a definition ajv can compile", (name) => {
    expect(typeof ajv.getSchema(`itr3#/definitions/${name}`)).toBe("function");
  });
  it("an empty Schedule112A is REFUSED (8 required totals) — a blank is never a valid zero-less fragment", () => {
    const v = ajv.getSchema("itr3#/definitions/Schedule112A")!;
    expect(v({})).toBe(false);
  });
});

describe("prefillGate", () => {
  it("FY 2025-26 is admitted as AY 2026", () => {
    expect(prefillGate("2025-26")).toEqual({ ok: true, assessmentYear: "2026" });
  });
  it("FY 2026-27 refuses: AY schema not published", () => {
    const g = prefillGate("2026-27");
    expect(g.ok).toBe(false);
    expect(g.ok ? "" : g.reason).toMatch(/AY schema not published \(MANIFEST\)/);
  });
});

// ── TX-13 fragments ─────────────────────────────────────────────────────────

const row = (over: Partial<Prefill112ARow> = {}): Prefill112ARow => ({
  isin: "INE002A01018", name: "RELIANCE", qty: 10, sellValue: 30000, buyValue: 20000, netPnl: 9930,
  fmvTotal: null, sttCtt: 30, addedBackStt: 30, addedBackMtf: 0, grandfatherEligible: false, ...over,
});
// A pre-2018 lot: cost 5,000, FMV 800 x 10 = 8,000, sale 12,000 -> cost of acquisition 8,000.
const be = row({ isin: "INE009A01021", name: "INFY", qty: 10, sellValue: 12000, buyValue: 5000, netPnl: 6970, fmvTotal: 8000, sttCtt: 12, addedBackStt: 12, grandfatherEligible: true });

/** The engine's own taxable s.112A gain for the same rows (classifyGain's formula). */
const engineGain = (rs: Prefill112ARow[]) =>
  rs.reduce((s, r) => {
    const cost = r.grandfatherEligible ? grandfatheredCost(r.buyValue, r.fmvTotal, r.sellValue) : r.buyValue;
    return s + (r.netPnl - (cost - r.buyValue) + r.addedBackStt + r.addedBackMtf);
  }, 0);

describe("Schedule 112A fragment", () => {
  it("validates against #/definitions/Schedule112A and Σ col 14 is the engine's taxable gain", () => {
    const res = schedule112A([row(), be]);
    expect(res.ok).toBe(true);
    const v = ajv.getSchema("itr3#/definitions/Schedule112A")!;
    const value = res.ok ? res.value : {};
    expect(v(value), JSON.stringify(v.errors)).toBe(true);
    expect(value.Balance112A).toBe(Math.round(engineGain([row(), be])));
  });

  it("follows rules 485-492 column by column (BE row) and leaves 4/5 out and 9/10/11 at 0 for AE (rule 492)", () => {
    const res = schedule112A([row(), be]);
    const [ae, b] = (res.ok ? res.value.Schedule112ADtls : []) as Record<string, number | string>[];
    expect(b).toMatchObject({ ShareOnOrBefore: "BE", TotSaleValue: 12000, AcquisitionCost: 5000, TotFairMktValueCapAst: 8000, LTCGBeforelower6and11: 8000, CostAcqWithoutIndx: 8000 });
    expect(b.TotalDeductions).toBe((b.CostAcqWithoutIndx as number) + (b.ExpExclCnctTransfer as number));
    expect(b.Balance).toBe((b.TotSaleValue as number) - (b.TotalDeductions as number));
    expect(ae).toMatchObject({ ShareOnOrBefore: "AE", TotFairMktValueCapAst: 0, LTCGBeforelower6and11: 0, FairMktValuePerShareunit: 0 });
    expect("NumSharesUnits" in ae || "SalePricePerShareUnit" in ae).toBe(false);
  });

  it.each([
    ["no s.112A sale", [], /no s\.112A sale/],
    ["a sale with no ISIN", [row({ isin: null })], /carry no ISIN/],
    ["a pre-2018 lot with no FMV", [row({ grandfatherEligible: true, fmvTotal: null })], /no 31-01-2018 FMV/],
    ["a sale with no quantity", [row({ qty: 0 })], /state no quantity/],
    ["a sale whose STT is unknown", [row({ sttCtt: null, addedBackStt: 0 })], /STT of 1 sale\(s\) is unknown/],
  ] as const)("is OMITTED with its reason, never zero-filled: %s", (_n, rows, reason) => {
    const res = schedule112A(rows as unknown as Prefill112ARow[]);
    expect(res.ok).toBe(false);
    expect(res.ok ? "" : res.reason).toMatch(reason);
  });
});

describe("buildItrPrefill", () => {
  it("FY 2025-26: every emitted fragment validates; every other schedule is omitted WITH a reason", () => {
    const p = buildItrPrefill("2025-26", [row(), be]);
    expect(p.fragments.map((f) => f.definition)).toEqual(["Schedule112A"]);
    for (const f of p.fragments) {
      const v = ajv.getSchema(`itr3#/definitions/${f.definition}`)!;
      expect(v(f.value), JSON.stringify(v.errors)).toBe(true);
    }
    expect(p.omitted.map((o) => o.definition).sort()).toEqual(
      ["ITR3ScheduleBP", "ScheduleBFLA", "ScheduleCFL", "ScheduleCGFor23", "ScheduleCYLA", "TradingAccount"],
    );
    for (const o of p.omitted) expect(o.reason).toMatch(/^Omitted: /);
  });

  it("each omitted definition really has a required member (the omission is the schema's, not a shortcut)", () => {
    const schema = JSON.parse(readFileSync(FIXTURE, "utf8"));
    const defs = schema.definitions;
    const sub = (d: string, p: string) => defs[d].properties[p].$ref ? defs[defs[d].properties[p].$ref.split("/").pop()] : defs[d].properties[p];
    // Each reason names a fact the journal does not hold — and the schema REQUIRES it.
    expect(defs.ScheduleCGFor23.required).toEqual(expect.arrayContaining(["CurrYrLosses"]));
    expect(sub("ShortTermCapGainFor23", "SlumpSaleInStcg")).toBeTruthy();
    expect(defs.ShortTermCapGainFor23.required).toEqual(expect.arrayContaining(["SlumpSaleInStcg", "NRISecur115AD"]));
    expect(sub("ITR3ScheduleBP", "BusinessIncOthThanSpec").required).toEqual(expect.arrayContaining(["ProfBfrTaxPL"]));
    const cfl = sub("ScheduleCFL", "TotalLossCFSummary");
    const detail = cfl.properties.LossSummaryDetail.$ref ? defs[cfl.properties.LossSummaryDetail.$ref.split("/").pop()] : cfl.properties.LossSummaryDetail;
    expect(detail.required).toEqual(expect.arrayContaining(["TotalHPPTILossCF", "OthSrcLossRaceHorseCF"]));
    expect(defs.TradingAccount.required).toEqual(expect.arrayContaining(["OperatingRevenueTotal", "DirectExpenses"]));
  });

  it("FY 2026-27 refuses outright — no fragment, no omission list", () => {
    const p = buildItrPrefill("2026-27", [row()]);
    expect(p.gate.ok).toBe(false);
    expect(p.fragments).toEqual([]);
  });
});
