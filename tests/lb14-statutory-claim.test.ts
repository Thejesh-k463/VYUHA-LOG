import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDhanGtr } from "@/lib/import/parsers/dhan-gtr";
import { classify } from "@/lib/engine/classify";
import { computeCharges } from "@/lib/engine/charges";
import { pricingDate, ratesForTrade, seedRatesMap } from "@/lib/engine/rates";

/**
 * v4.9.0 W0 LB-14 (owner A7) — THE claim test for the public charges-accuracy
 * line. Since W0 the claim is the one this file proves: exchange + SEBI within
 * ₹0.02 of a real 92-row Dhan report, STT and stamp duty reading HIGHER (stated,
 * never flattering). Copy sites: README.md (the "₹0.02" figure and its note),
 * lib/domain/pricing-comparison.ts (the competitor table), lib/domain/pricing.ts
 * (the annual plan's bullet). docs/sales/landing-page.html carries it on the
 * v490-web branch and is NOT scanned here until that merges. ONE claim, measured
 * end to end on a NAMED file — never on engine internals, so an engine change
 * that moves the figure fails here and nowhere else.
 *
 * File: tests/fixtures/dhan-gtr-real.csv — Dhan's Global Transaction Report,
 * 01–29 Jul 2026, 92 bill rows, footer Total Charges ₹32,310.16 incl. Brokerage
 * ₹4,090.02. Base of the claim: the broker's STATUTORY charges, brokerage
 * excluded — STT + exchange txn + SEBI + stamp, plus the GST that is NOT on
 * brokerage (GST − 18 % × brokerage) — against the engine's same heads (IPFT
 * included on the engine side; the file has no IPFT column) over the same parsed
 * trades, priced with the bundled seed rates on each trade's own date.
 *
 * MEASURED 2026-12-10 (79 trades from the 92 rows):
 *   broker  STT 22,035.97 · txn 2,712.55 · SEBI 88.21 · stamp 2,143.03 · GST ex-brokerage 504.20 = 27,483.96
 *   engine  STT 26,857.00 · txn 2,712.57 · SEBI 88.21 · stamp 2,473.00 · IPFT 0.03 · GST ex-brokerage 560.44 = 32,691.25
 *   → +18.9 %. Exchange txn and SEBI agree to the paisa; STT (+21.9 %) and stamp
 *   (+15.4 %) do not — the engine prices several same-day CNC round trips and
 *   bills that mix intraday and delivery quantity as delivery (e.g. AVANTIFEED
 *   15 Jul: engine ₹1,083 STT, broker ₹297.86; PINELABS 28 Jul: ₹1,548 vs ₹464.93).
 *
 * So the old "within 0.69 %" line (a v2.89-era figure, "₹291 on ₹42,006" in
 * CHANGELOG, whose file is named nowhere) is NOT reproduced on this file, and
 * the copy was restated (owner A7) to what IS: the third case below. The STT +
 * stamp over-statement is the OPEN engine defect, pinned by the second case
 * (+18.9 %); when the engine is put right that pin moves, and the copy at the
 * sites above is re-stated IN THE SAME CHANGE with the figure this test prints.
 * The last case fails on any copy site that still says "0.69" (v4.9.0 FX-COPY,
 * X-069: the annual plan's bullet in pricing.ts outlived the W0 restatement).
 */

const FILE = "dhan-gtr-real.csv";
const text = fs.readFileSync(path.join(process.cwd(), "tests", "fixtures", FILE), "utf8");
const GST = 0.18;
/** The published bound since v4.9.0 W0 (README, pricing-comparison.ts, landing-page.html): exchange + SEBI, rupees. */
const CLAIM_EXCH_SEBI_RUPEES = 0.02;

function measure() {
  const parsed = parseDhanGtr({ filename: FILE, text });
  const rates = seedRatesMap();
  let engine = 0;
  let broker = 0;
  let brokerTotal = 0;
  let engineExchSebi = 0;
  let brokerExchSebi = 0;
  let engineSttStamp = 0;
  let brokerSttStamp = 0;
  for (const t of parsed.trades) {
    const cls = classify({ tradingsymbol: t.tradingsymbol, broker: t.broker, isin: t.isin, productHint: t.productHint, exchangeHint: t.exchangeHint });
    const on = pricingDate(t, "2026-07-29");
    const r = ratesForTrade(rates, { broker: t.broker, segment: cls.segment, exchange: cls.exchange, isin: t.isin, symbol: cls.symbol }, on);
    const c = computeCharges({ segment: cls.segment, buyValue: t.buyValue, sellValue: t.sellValue, buyQty: t.buyQty, sellQty: t.sellQty }, r);
    engine += c.sttCtt + c.exchangeTxn + c.sebi + c.stampDuty + c.ipft + (c.gst - GST * c.brokerage);
    const b = t.reportedCharges!;
    const bBrokerage = b.brokerage ?? 0;
    broker += (b.sttCtt ?? 0) + (b.exchangeTxn ?? 0) + (b.sebi ?? 0) + (b.stampDuty ?? 0) + ((b.gst ?? 0) - GST * bBrokerage);
    brokerTotal += b.total ?? 0;
    engineExchSebi += c.exchangeTxn + c.sebi;
    brokerExchSebi += (b.exchangeTxn ?? 0) + (b.sebi ?? 0);
    engineSttStamp += c.sttCtt + c.stampDuty;
    brokerSttStamp += (b.sttCtt ?? 0) + (b.stampDuty ?? 0);
  }
  return { trades: parsed.trades.length, engine, broker, brokerTotal, deviationPct: ((engine - broker) / broker) * 100, engineExchSebi, brokerExchSebi, engineSttStamp, brokerSttStamp };
}

const m = measure();

describe("LB-14 — the published charges-accuracy claim, on dhan-gtr-real.csv", () => {
  it("reads the broker side whole: the parsed trades carry the footer's ₹32,310.16 Total Charges", () => {
    expect(m.trades).toBe(79);
    expect(Math.round(m.brokerTotal * 100) / 100).toBe(32310.16);
    expect(Math.round(m.broker * 100) / 100).toBe(27483.96);
  });

  it("pins TODAY's measured deviation, so a silent engine change is seen (+18.9 %)", () => {
    expect(Math.round(m.engine * 100) / 100).toBe(32691.25);
    expect(Math.round(m.deviationPct * 10) / 10).toBe(18.9);
  });

  // The old "within 0.69 %" claim was not reproduced (+18.9 %); the copy was restated to what this file proves.
  it(`the published claim: exchange + SEBI within ₹${CLAIM_EXCH_SEBI_RUPEES} of the broker's, and STT + stamp read HIGHER (never flattering)`, () => {
    expect(Math.abs(m.engineExchSebi - m.brokerExchSebi)).toBeLessThanOrEqual(CLAIM_EXCH_SEBI_RUPEES + 1e-9);
    expect(m.engineSttStamp).toBeGreaterThan(m.brokerSttStamp);
  });

  // X-069 (v4.9.0 FX-COPY): every in-repo copy site states the restated claim, none the unreproduced 0.69 %.
  // docs/sales/landing-page.html is restated on v490-web and joins this list when that branch merges.
  const COPY_SITES = ["lib/domain/pricing.ts", "lib/domain/pricing-comparison.ts", "README.md"] as const;
  it.each(COPY_SITES)("%s never states the unreproduced 0.69 % figure, and states the ₹0.02 one", (rel) => {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    const stale = src.split(/\r?\n/).map((l, i) => `${rel}:${i + 1}: ${l.trim()}`).filter((l) => /0\.69\s*%/.test(l));
    expect(stale).toEqual([]);
    expect(src).toMatch(/₹\s?0\.02/);
  });
});
