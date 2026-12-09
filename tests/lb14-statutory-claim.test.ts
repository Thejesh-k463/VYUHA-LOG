import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseDhanGtr } from "@/lib/import/parsers/dhan-gtr";
import { classify } from "@/lib/engine/classify";
import { computeCharges } from "@/lib/engine/charges";
import { pricingDate, ratesForTrade, seedRatesMap } from "@/lib/engine/rates";

/**
 * v4.9.0 W0 LB-14 (owner A7) — THE claim test for the public "within 0.69 % of a
 * real broker report across 92 verified rows" line (README.md:789,797,
 * lib/domain/pricing-comparison.ts:166, docs/sales/landing-page.html:299,506,
 * STATE §0:75). ONE claim, measured end to end on a NAMED file — never on engine
 * internals, so an engine change that moves the figure fails here and nowhere else.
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
 * So the published 0.69 % is NOT reproduced on this file. It is a v2.89-era
 * figure ("₹291 on ₹42,006", CHANGELOG) whose file is not named anywhere. The
 * case below is a RECORDED defect (`it.fails`): when the engine (or the claim)
 * is put right, it turns green — flip it to `it` and update the copy at the five
 * sites above IN THE SAME CHANGE, with the figure this test then prints.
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
});
