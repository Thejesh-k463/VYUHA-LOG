import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { rankParsers, buildContext } from "@/lib/import/detect";
import { detectZerodha } from "@/lib/import/parsers/zerodha";
import { detectGrowwXlsx } from "@/lib/import/parsers/groww-xlsx";
import { detectGrowwOrders } from "@/lib/import/parsers/groww-orders";
import { detectAngelOne, detectUpstox } from "@/lib/import/parsers/angelone-upstox";
import { detectAngelOneTaxPnl } from "@/lib/import/parsers/angelone-taxpnl";
import { detectPaytmTradebook } from "@/lib/import/parsers/paytm-tradebook";
import { detectDhanCsv } from "@/lib/import/parsers/dhan-csv";
import { detectDhanGtr } from "@/lib/import/parsers/dhan-gtr";
import { detectDhanRealisedPnl } from "@/lib/import/parsers/dhan-realised-pnl";
import { detectDhanDividend, detectDhanLedgerFile } from "@/lib/import/parsers/dhan-ledger";
import { detectDhanDpCharges } from "@/lib/import/parsers/dhan-dp-charges";
import { detectDhanHoldings } from "@/lib/import/parsers/dhan-holdings";
import { detectDhanContractNote } from "@/lib/import/parsers/dhan-contract-note";
import { detectPaytmRealisedPnl } from "@/lib/import/parsers/paytm-realised-pnl";
import { detectUpstoxLedger } from "@/lib/import/parsers/upstox-ledger";
import { detectAngelOneLedger } from "@/lib/import/parsers/angelone-ledger";
import { detectAngelOnePnlStatement } from "@/lib/import/parsers/angelone-pnl-statement";
import { detectZerodhaLedger } from "@/lib/import/parsers/zerodha-ledger";
import { detectGrowwLedger } from "@/lib/import/parsers/groww-ledger";
import { detectGrowwContractNote } from "@/lib/import/parsers/groww-contract-note";
import { detectUpstoxContractNote } from "@/lib/import/parsers/upstox-contract-note";
import { detectFyersTradebook, isFyersMirrorRow } from "@/lib/import/parsers/fyers-tradebook";
import { detectFyersRealisedPnl } from "@/lib/import/parsers/fyers-realised-pnl";
import { detectNuvamaPnlReport } from "@/lib/import/parsers/nuvama-pnl-report";
import { deflateSync } from "node:zlib";
import { ownerContext, ownerFiles } from "./helpers/owner-broker-files";

/**
 * THE MISROUTE MATRIX — every real export routes to its own parser, and every
 * broker-named detector scores ZERO on every other broker's file.
 *
 * Why this exists: on 2026-08-12 a Groww order-history export imported as
 * broker "zerodha" — 111 rows, priced at Zerodha's rates, reported as success.
 * `detectZerodha` scored 0.30 on column SHAPE (`symbol` + `isin`), which every
 * Indian broker's export has. The same probe found a SECOND live misroute:
 * Paytm's tradebook, claimed at 0.35 because its filename contains the English
 * word "tradebook". No test had ever asserted a detector REFUSES a foreign
 * file — they only asserted it wins on its own.
 *
 * The fixtures are REDACTED copies of real exports (layout, sheet names,
 * headers and blank-row structure preserved exactly; client codes, PANs and
 * names scrubbed — regenerate with the redaction script against
 * tests/fixtures/private/, then re-run the leak scan). Five of six source
 * files carried no data rows, so this file proves DETECTION and ROUTING —
 * value-level parsing is covered by the synthetic-row tests per parser.
 */

const DIR = path.join(process.cwd(), "tests", "fixtures", "redacted");

/** Every redacted fixture, with the broker whose export it really is. */
const FIXTURES: { file: string; broker: string; expect: string; label: string }[] = [
  { file: "groww-order-history.xlsx", broker: "groww", expect: "groww-orders", label: "Groww stocks order history" },
  { file: "zerodha-tradebook.xlsx", broker: "zerodha", expect: "zerodha", label: "Zerodha tradebook" },
  { file: "zerodha-console-pnl.xlsx", broker: "zerodha", expect: "zerodha", label: "Zerodha Console P&L" },
  { file: "paytm-tradebook.xlsx", broker: "paytm", expect: "paytm-tradebook", label: "Paytm Money tradebook" },
  { file: "angelone-tax-pnl.xlsx", broker: "angelone", expect: "angelone-taxpnl", label: "Angel One tax P&L" },
  // 2026-09-04: the Angel One account statement gained a parser — it feeds the
  // Cash & Ledger screen and imports no trades, but it must be NAMED rather
  // than fall to the column mapper.
  { file: "YourStatement_TEST0000.xlsx", broker: "angelone", expect: "angelone-ledger", label: "Angel One ledger" },
  { file: "paytm-pnl.xlsx", broker: "paytm", expect: "generic-or-none", label: "Paytm Money P&L" },
  // ── 2026-08-20 batch: schema-only copies of a SECOND set of real exports
  // (Paytm, Zerodha and Upstox), redacted the same way — the owner's real
  // book is never committed; data rows are three synthetic lines each.
  // Filenames here are NEUTRAL on purpose (the real ones name no broker
  // either: `Tradebook_EQ.xlsx`, `trade_<from>_<to>_<code>.xlsx`, …), so
  // every claim below is carried by in-content fingerprints alone.
  { file: "paytm-tradebook-v2.xlsx", broker: "paytm", expect: "paytm-tradebook", label: "Paytm Money tradebook (Tradebook_EQ export, numeric Script codes)" },
  // 2026-09-04: the Paytm Realized P&L gained a parser. It imports no trades —
  // it stores Paytm's own stated figures for reconciliation — so the claim is
  // carried entirely by its in-content fingerprint under a neutral filename.
  { file: "paytm-equity-pnl.xls", broker: "paytm", expect: "paytm-realised-pnl", label: "Paytm Money Equity P&L (.xls, 3 sheets)" },
  { file: "zerodha-tradebook-console.xlsx", broker: "zerodha", expect: "zerodha", label: "Zerodha tradebook (Console export with preamble)" },
  { file: "zerodha-console-pnl-cola.xlsx", broker: "zerodha", expect: "zerodha", label: "Zerodha Console P&L (column-A variant)" },
  { file: "upstox-trade-report.xlsx", broker: "upstox", expect: "upstox", label: "Upstox trade report" },
  { file: "upstox-realized-pnl.xlsx", broker: "upstox", expect: "upstox", label: "Upstox realised P&L report" },
  // No column header at all — nothing can read it; nothing may claim it.
  // The `upstox-ledger` parser exists as of 2026-09-04, and it still must NOT
  // claim THIS copy: the redacted sample carries no header row, so
  // `findUpstoxLedgerHeader` finds nothing and the detector scores 0. The
  // refusal is by design, not a gap — a populated ledger is pinned by
  // tests/golden-books.test.ts against the owner's real export.
  { file: "upstox-ledger.xlsx", broker: "upstox", expect: "generic-or-none", label: "Upstox ledger" },
  // ── 2026-09-01 batch: Zerodha Console TAX P&L (taxpnl-*.xlsx), redacted
  // from two real multi-sheet exports. The trade table sits on sheet 0 and
  // the "- Z" charge heads on sheet 1 — the exact layout that fell to the
  // column mapper while detection read only the first sheet. Real filenames
  // name no broker (taxpnl-<name>-<fy>-Q1-Q4.xlsx), so both load NEUTRAL:
  // the claim is carried by the in-content "Zerodha's guide" line + the
  // tradewise table + the "- Z" heads.
  { file: "zerodha-taxpnl-fy2425.xlsx", broker: "zerodha", expect: "zerodha", label: "Zerodha Console tax P&L (FY24-25, F&O + empty Currency/Commodity sections)" },
  { file: "zerodha-taxpnl-fy2526.xlsx", broker: "zerodha", expect: "zerodha", label: "Zerodha Console tax P&L (FY25-26, single F&O section)" },
  // ── 2026-09-18, the v4.4.0 parser wave: redacted copies of real owner
  // exports (BROKER-FILES-FOR-TESTING/RECEIVED-2026-09-16.md), each pinned
  // against the broker's own stated figures in tests/golden-books.test.ts.
  // All load NEUTRAL: the Zerodha ledger's real name (`ledger-<id>.xlsx`) and
  // the Upstox report's (`trade_<from>_<to>_<id>.xlsx`) name no broker, so the
  // claim must come from content — the ` - Z` cost centre, Groww's own
  // `GROWW_*` segment types, Upstox's legal name in A1.
  { file: "zerodha-ledger-2025-01-01_2026-08-01.xlsx", broker: "zerodha", expect: "zerodha-ledger", label: "Zerodha Console ledger (Funds statement)" },
  { file: "groww-ledger-2025-01-01_2026-01-30.xlsx", broker: "groww", expect: "groww-ledger", label: "Groww fund ledger (balance statement)" },
  { file: "upstox-trade-2026-08-28_2026-09-04.xlsx", broker: "upstox", expect: "upstox", label: "Upstox trade report with F&O rows (FON/FOB)" },
  // ── 2026-09-25, v4.6.0 W9: one real export each from Fyers (two CSVs) and
  // Nuvama (a five-sheet workbook). The Fyers files never name Fyers in their
  // content, so they load under their OWN names (the name is the claim); the
  // Nuvama workbook states its legal name on every sheet and loads NEUTRAL.
  { file: "fyers-tradebook-2026-07-25_2026-08-25.csv", broker: "fyers", expect: "fyers-tradebook", label: "Fyers tradebook report (CSV, mirror rows)" },
  { file: "fyers-realised-pnl-2026-07-25_2026-08-25.csv", broker: "fyers", expect: "fyers-realised-pnl", label: "Fyers realised P&L report (CSV)" },
  { file: "nuvama-pnl-report-2026-07-01_2026-09-22.xlsx", broker: "nuvama", expect: "nuvama-pnl-report", label: "Nuvama P&L report (XLSX, five sheets)" },
];

/**
 * The REAL files, when this machine has them (gitignored under
 * tests/fixtures/private/). Same assertions as the redacted copies — this is
 * the proof that redaction preserved exactly the cells detection reads. On CI
 * and on any other machine the block is skipped, not failed.
 */
const PRIVATE_DIR = path.join(process.cwd(), "tests", "fixtures", "private");
const PRIVATE: { file: string; expect: string }[] = [
  { file: "Paytm Money - Tradebook (real).xlsx", expect: "paytm-tradebook" },
  { file: "Paytm Money - EquityPnL (real).xls", expect: "paytm-realised-pnl" },
  { file: "Zerodha Tradebook (real).xlsx", expect: "zerodha" },
  { file: "Zerodha Console PnL (real).xlsx", expect: "zerodha" },
  { file: "Upstox trade report (schema-only).xlsx", expect: "upstox" },
  { file: "Upstox realizedPnL (schema-only).xlsx", expect: "upstox" },
  { file: "Upstox ledger (schema-only).xlsx", expect: "generic-or-none" },
  { file: "Zerodha TaxPnL FY2024-25 (real).xlsx", expect: "zerodha" },
  { file: "Zerodha TaxPnL FY2025-26 (real).xlsx", expect: "zerodha" },
  { file: "Zerodha Console PnL Ravi (real).xlsx", expect: "zerodha" },
];
const havePrivate = PRIVATE.every((p) => fs.existsSync(path.join(PRIVATE_DIR, p.file)));
const sha256Of = (file: string): string => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// The schema-only private fixtures' digests (headers, zero data rows); empty when the private folder is absent.
const SCHEMA_ONLY_SHA = new Set(
  PRIVATE.filter((p) => p.expect === "generic-or-none")
    .map((p) => path.join(PRIVATE_DIR, p.file))
    .filter((f) => fs.existsSync(f))
    .map(sha256Of),
);

// The 2026-08-20 batch is loaded under a NEUTRAL filename so that a claim can
// only come from the file's content — the real exports name no broker.
const NEUTRAL = new Set(["paytm-tradebook-v2.xlsx", "paytm-equity-pnl.xls", "zerodha-tradebook-console.xlsx", "zerodha-console-pnl-cola.xlsx", "upstox-trade-report.xlsx", "upstox-realized-pnl.xlsx", "upstox-ledger.xlsx", "zerodha-taxpnl-fy2425.xlsx", "zerodha-taxpnl-fy2526.xlsx", "zerodha-ledger-2025-01-01_2026-08-01.xlsx", "groww-ledger-2025-01-01_2026-01-30.xlsx", "upstox-trade-2026-08-28_2026-09-04.xlsx", "nuvama-pnl-report-2026-07-01_2026-09-22.xlsx"]);
const load = (file: string) =>
  buildContext(NEUTRAL.has(file) ? "export" + path.extname(file) : file, fs.readFileSync(path.join(DIR, file)));

describe("every real export routes to its own parser", () => {
  for (const f of FIXTURES.filter((x) => x.expect !== "generic-or-none")) {
    it(`${f.label} → ${f.expect}`, () => {
      const ranked = rankParsers(load(f.file));
      expect(ranked[0].sourceId).toBe(f.expect);
      expect(ranked[0].confidence).toBeGreaterThanOrEqual(0.7);
    });
  }

  for (const f of FIXTURES.filter((x) => x.expect === "generic-or-none")) {
    it(`${f.label} is never claimed by a broker parser`, () => {
      // These samples carry zero data rows, so even the generic mapper may
      // score 0 (it requires a data row). Either outcome is honest; a broker
      // parser winning is the bug.
      const top = rankParsers(load(f.file)).filter((r) => r.confidence > 0)[0];
      if (top) expect(top.sourceId).toBe("generic-table");
    });
  }
});

describe.skipIf(!havePrivate)("the real exports route exactly like their redacted copies", () => {
  for (const p of PRIVATE) {
    it(`${p.file.replace(/\(.*\)/, "").trim()} → ${p.expect}`, () => {
      // Neutral filename — the real names carry no broker word either.
      const ranked = rankParsers(buildContext("export" + path.extname(p.file), fs.readFileSync(path.join(PRIVATE_DIR, p.file))));
      const top = ranked.filter((r) => r.confidence > 0)[0];
      if (p.expect === "generic-or-none") {
        if (top) expect(top.sourceId).toBe("generic-table");
      } else {
        expect(top?.sourceId).toBe(p.expect);
        expect(top!.confidence).toBeGreaterThanOrEqual(0.7);
      }
    });
  }
});

/**
 * THE CONTAINER RULE — a refusal only counts when the detector can READ the
 * container it is offered.
 *
 * `buildContext` decodes `ctx.text` for `.csv`/`.txt` ONLY (detect.ts). A
 * text-only detector opens `if (!text) return 0`, so it scores 0 on every
 * `.xlsx` by EXTENSION, deciding nothing whatever about the content: the
 * identical Dhan GTR bytes score 0.98 as `export.csv` and 0 as `export.xlsx`.
 * Until 2026-09-04 that made 48 of this matrix's cells vacuous — the three
 * text-only Dhan detectors against sixteen workbook fixtures.
 *
 * Each detector therefore declares its container, and each fixture is offered
 * in both: its own bytes ("binary"), and the same workbook projected to CSV
 * text by SheetJS under a NEUTRAL `.csv` name ("text"). A detector is asserted
 * only in a container it reads, so every cell below is content-decided.
 */
type Container = "text" | "binary" | "both";
const CROSS_DETECTORS: {
  name: string;
  broker: string;
  container: Container;
  fn: (ctx: ReturnType<typeof buildContext>) => number;
}[] = [
  { name: "detectZerodha", broker: "zerodha", container: "both", fn: detectZerodha },
  // `if (!ctx.buffer) return 0` — these three read a workbook or nothing.
  { name: "detectGrowwXlsx", broker: "groww", container: "binary", fn: detectGrowwXlsx },
  { name: "detectGrowwOrders", broker: "groww", container: "binary", fn: detectGrowwOrders },
  { name: "detectAngelOne", broker: "angelone", container: "both", fn: detectAngelOne },
  { name: "detectAngelOneTaxPnl", broker: "angelone", container: "binary", fn: detectAngelOneTaxPnl },
  { name: "detectUpstox", broker: "upstox", container: "both", fn: detectUpstox },
  { name: "detectPaytmTradebook", broker: "paytm", container: "both", fn: detectPaytmTradebook },
  // 2026-09-04: the five Dhan detectors join the refusal matrix.
  { name: "detectDhanGtr", broker: "dhan", container: "text", fn: detectDhanGtr },
  { name: "detectDhanCsv", broker: "dhan", container: "both", fn: detectDhanCsv },
  // `if (ctx.text != null) return 0` — a .xls/.xlsx report, never a CSV.
  { name: "detectDhanRealisedPnl", broker: "dhan", container: "binary", fn: detectDhanRealisedPnl },
  { name: "detectDhanLedgerFile", broker: "dhan", container: "text", fn: detectDhanLedgerFile },
  { name: "detectDhanDividend", broker: "dhan", container: "text", fn: detectDhanDividend },
  // 2026-09-04: the seven v3.9 reference/enrichment sources. All are workbook
  // or PDF readers — each returns 0 without `ctx.buffer` — so all join as
  // "binary" only.
  { name: "detectDhanDpCharges", broker: "dhan", container: "binary", fn: detectDhanDpCharges },
  { name: "detectDhanHoldings", broker: "dhan", container: "binary", fn: detectDhanHoldings },
  { name: "detectDhanContractNote", broker: "dhan", container: "binary", fn: detectDhanContractNote },
  { name: "detectPaytmRealisedPnl", broker: "paytm", container: "binary", fn: detectPaytmRealisedPnl },
  { name: "detectUpstoxLedger", broker: "upstox", container: "binary", fn: detectUpstoxLedger },
  { name: "detectAngelOneLedger", broker: "angelone", container: "binary", fn: detectAngelOneLedger },
  { name: "detectAngelOnePnlStatement", broker: "angelone", container: "binary", fn: detectAngelOnePnlStatement },
  // 2026-09-18, v4.4.0: two workbook ledgers (`if (ctx.text != null ||
  // !ctx.buffer) return 0`) and two PDF contract notes. The note detectors
  // return 0 on any non-`.pdf` name, so against the workbook fixtures above
  // their zero is decided by EXTENSION, not content — their content-decided
  // refusals are the PDF block below and the owner's real PDFs.
  { name: "detectZerodhaLedger", broker: "zerodha", container: "binary", fn: detectZerodhaLedger },
  { name: "detectGrowwLedger", broker: "groww", container: "binary", fn: detectGrowwLedger },
  { name: "detectGrowwContractNote", broker: "groww", container: "binary", fn: detectGrowwContractNote },
  { name: "detectUpstoxContractNote", broker: "upstox", container: "binary", fn: detectUpstoxContractNote },
  // 2026-09-25, v4.6.0 W9. The two Fyers detectors read CSV text only
  // (`if (text == null) return 0`); the Nuvama detector a workbook only.
  { name: "detectFyersTradebook", broker: "fyers", container: "text", fn: detectFyersTradebook },
  { name: "detectFyersRealisedPnl", broker: "fyers", container: "text", fn: detectFyersRealisedPnl },
  { name: "detectNuvamaPnlReport", broker: "nuvama", container: "binary", fn: detectNuvamaPnlReport },
];
const readsText = (c: Container) => c === "text" || c === "both";
const readsBinary = (c: Container) => c === "binary" || c === "both";

/**
 * The same bytes in a TEXT container: EVERY sheet flattened to CSV by the
 * repo's SheetJS and offered under a neutral `.csv` name, so `buildContext`
 * decodes `ctx.text` and a text-only detector actually runs its content
 * fingerprints. A `.csv` fixture is passed through unchanged.
 */
function loadAsText(dir: string, file: string): ReturnType<typeof buildContext> {
  const bytes = fs.readFileSync(path.join(dir, file));
  if (/\.(csv|txt)$/i.test(file)) return buildContext("export.csv", bytes);
  const wb = XLSX.read(bytes, { type: "buffer" });
  const csv = wb.SheetNames.map((n) => XLSX.utils.sheet_to_csv(wb.Sheets[n]!)).join("\n");
  return buildContext("export.csv", Buffer.from(csv, "utf8"));
}

describe("no detector claims another BROKER's file", () => {
  // Strict zero applies CROSS-broker. A detector may recognise its own
  // broker's name on a sibling format (detectAngelOne returns its named-file
  // floor on the Angel tax P&L) — that is not a misroute as long as the real
  // owner outranks it, which the routing block above pins.
  for (const d of CROSS_DETECTORS) {
    for (const f of FIXTURES) {
      if (f.broker === d.broker) continue;
      // DEFECT FIXED 2026-09-04 — kept as a named regression, not a pin.
      // `detectDhanCsv`'s TEXT branch used to score 0.4 on Angel One's tax P&L
      // content with no broker named anywhere: `/Scrip Name,.*Realised P&L/i`
      // had no word boundary and no column anchoring, so Angel One's
      // "…,Scrip Name,…,Short term Unrealised P&L" header line matched — a
      // claim on SHAPE alone, the class AGENTS.md forbids, and 0.4 beat the
      // generic mapper's 0.05. It could not bite only because Angel One ships
      // this report as .xlsx (no `ctx.text`); a `.csv` export in the same
      // layout would have imported as Dhan. The parser now gates every score
      // above the filename bonus on a Dhan/Raise/Moneylicious content
      // fingerprint or Dhan's own `PnL report` title, and reads the header as
      // COLUMNS. Expected here — as for every other foreign file — is 0.
      if (readsBinary(d.container)) {
        it(`${d.name} scores 0 on ${f.label} [binary container]`, () => {
          expect(d.fn(load(f.file))).toBe(0);
        });
      }
      if (readsText(d.container)) {
        it(`${d.name} scores 0 on ${f.label} [text container]`, () => {
          expect(d.fn(loadAsText(DIR, f.file))).toBe(0);
        });
      }
    }
  }
});

/**
 * The committed Dhan CSVs (redacted real exports) close the other half of the
 * container rule: real broker text that every FOREIGN detector must refuse,
 * on CI, without the owner's folder. `tests/fixtures/zerodha-tradebook.csv` is
 * the reverse direction — a non-Dhan CSV no Dhan detector may claim.
 */
const CSV_FIXTURES: { dir: string; file: string; broker: string; label: string }[] = [
  { dir: DIR, file: "dhan-gtr-2026-04-01_2026-09-04-a1.csv", broker: "dhan", label: "Dhan Global Transaction Report" },
  { dir: DIR, file: "dhan-ledger-2026-04-01_2026-09-03-a1.csv", broker: "dhan", label: "Dhan ledger" },
  { dir: DIR, file: "dhan-dividend-2025-04-01_2026-03-31.csv", broker: "dhan", label: "Dhan dividend payout" },
  { dir: path.join(process.cwd(), "tests", "fixtures"), file: "zerodha-tradebook.csv", broker: "zerodha", label: "Zerodha tradebook (CSV)" },
  { dir: DIR, file: "fyers-tradebook-2026-07-25_2026-08-25.csv", broker: "fyers", label: "Fyers tradebook report" },
  { dir: DIR, file: "fyers-realised-pnl-2026-07-25_2026-08-25.csv", broker: "fyers", label: "Fyers realised P&L report" },
];

/**
 * v4.6.0 W9 — THE NAME RULE for the two new brokers. Fyers writes its name
 * nowhere inside either CSV, so the FILENAME carries the identity and the same
 * bytes under a neutral name must fall to the generic mapper. Nuvama writes its
 * legal name on every sheet, so the workbook claims under any name — and the
 * same five sheets with the name removed claim nothing.
 */
describe("v4.6.0 W9: Fyers needs its name in the filename; Nuvama its name in the content", () => {
  const bytes = (f: string) => fs.readFileSync(path.join(DIR, f));
  const TB = "fyers-tradebook-2026-07-25_2026-08-25.csv";
  const PNL = "fyers-realised-pnl-2026-07-25_2026-08-25.csv";
  const NUV = "nuvama-pnl-report-2026-07-01_2026-09-22.xlsx";

  it("the Fyers tradebook under a neutral name is claimed by no broker parser", () => {
    const ctx = buildContext("tradebook.csv", bytes(TB));
    expect(detectFyersTradebook(ctx)).toBe(0);
    const top = rankParsers(ctx).filter((r) => r.confidence > 0)[0];
    if (top) expect(top.sourceId).toBe("generic-table");
  });

  it("the Fyers realised P&L under a neutral name is claimed by no broker parser", () => {
    const ctx = buildContext("realised_pnl.csv", bytes(PNL));
    expect(detectFyersRealisedPnl(ctx)).toBe(0);
    const top = rankParsers(ctx).filter((r) => r.confidence > 0)[0];
    if (top) expect(top.sourceId).toBe("generic-table");
  });

  it("each Fyers detector refuses the OTHER Fyers report even under a Fyers name", () => {
    expect(detectFyersTradebook(buildContext("FYERS_realised_p&l.csv", bytes(PNL)))).toBe(0);
    expect(detectFyersRealisedPnl(buildContext("FYERS_tradebook.csv", bytes(TB)))).toBe(0);
  });

  it("a mirror row needs ALL THREE signs — product '-', a non-numeric exchange id, 12:00:00 AM", () => {
    const MIRROR = ["-", "NDIR4248023", "25 Aug 2026, 12:00:00 AM"] as const;
    expect(isFyersMirrorRow(...MIRROR)).toBe(true);
    // Flip each condition alone: the row is a real fill.
    expect(isFyersMirrorRow("Overnight", MIRROR[1], MIRROR[2])).toBe(false);
    expect(isFyersMirrorRow(MIRROR[0], "2.5E+15", MIRROR[2])).toBe(false);
    expect(isFyersMirrorRow(MIRROR[0], MIRROR[1], "25 Aug 2026, 09:58:39 AM")).toBe(false);
  });

  it("other brokers' CSVs renamed FYERS_tradebook_x.csv score 0 on both Fyers detectors (content, not name)", () => {
    const foreign = [
      fs.readFileSync(path.join(DIR, "dhan-gtr-2026-04-01_2026-09-04-a1.csv")),
      fs.readFileSync(path.join(DIR, "dhan-ledger-2026-04-01_2026-09-03-a1.csv")),
      fs.readFileSync(path.join(process.cwd(), "tests", "fixtures", "zerodha-tradebook.csv")),
    ];
    for (const b of foreign) {
      const ctx = buildContext("FYERS_tradebook_x.csv", b);
      expect(detectFyersTradebook(ctx)).toBe(0);
      expect(detectFyersRealisedPnl(ctx)).toBe(0);
    }
  });

  it("the Fyers tradebook header without the title line is refused, named or not", () => {
    const text = bytes(TB).toString("utf8").split(/\r?\n/).slice(7).join("\n"); // header + rows only
    expect(detectFyersTradebook(buildContext("FYERS_tradebook.csv", Buffer.from(text)))).toBe(0);
  });

  it("the Nuvama workbook claims under any name; with its legal name removed it claims nothing", () => {
    expect(detectNuvamaPnlReport(buildContext("export.xlsx", bytes(NUV)))).toBe(0.95);
    const wb = XLSX.read(bytes(NUV), { type: "buffer" });
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name]!;
      for (const addr of Object.keys(ws)) {
        if (addr[0] !== "!" && /nuvama|edelweiss/i.test(String(ws[addr].v ?? ""))) ws[addr] = { t: "s", v: "A Broker Limited" };
      }
    }
    const nameless = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const ctx = buildContext("NUVAMA_PnL_Report.xlsx", nameless);
    expect(detectNuvamaPnlReport(ctx)).toBe(0);
    const top = rankParsers(ctx).filter((r) => r.confidence > 0)[0];
    if (top) expect(top.sourceId).toBe("generic-table");
  });
});

describe("no detector claims another BROKER's CSV", () => {
  for (const d of CROSS_DETECTORS.filter((x) => readsText(x.container))) {
    for (const f of CSV_FIXTURES) {
      if (f.broker === d.broker) continue;
      it(`${d.name} scores 0 on ${f.label} [text container]`, () => {
        expect(d.fn(loadAsText(f.dir, f.file))).toBe(0);
      });
    }
  }
});

describe("a populated Paytm P&L reaches the generic mapper", () => {
  it("label/value preamble and section titles do not stop the mapper from asking", () => {
    // The redacted sample has ZERO data rows, so nothing claims it — an
    // artefact of the sample, not the layout. With rows present the file must
    // land on the generic mapper (a question), never on a broker parser and
    // never nowhere. Rows synthesized under the VERIFIED section header.
    const matrix = [
      ["UCC"], ["Name"], ["PAN number"], ["Period"], [],
      ["Unrealized P/L Summary (As on 11 Aug 2026)"],
      ["Scrip Name", "ISIN", "Quantity", "Buy Average", "Buy Value", "Closing Price", "Present Value", "Unrealized P&L", "P&L%"],
      ["ACME", "INE000000001", "10", "100", "1000", "110", "1100", "100", "10"],
      ["ZETA", "INE000000002", "5", "200", "1000", "190", "950", "-50", "-5"],
    ];
    const ws = XLSX.utils.aoa_to_sheet(matrix);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const ranked = rankParsers(buildContext("Paytm Money - P&L.xlsx", buf));
    expect(ranked.filter((r) => r.confidence > 0)[0]?.sourceId).toBe("generic-table");
  });
});

describe("a content mention of 'zerodha' is not a claim (v3.5.1 audit fix)", () => {
  it("a user's multi-broker log with Zerodha in a DATA column goes to the mapper, not to parseZerodha", () => {
    // The 2026-08-12 misclaim class, nearly reintroduced by the taxpnl
    // in-content name check: a wide row's data cell saying "Zerodha" is not
    // the broker naming its own export. Verified live by the v3.5.0 audit.
    const csv = [
      "Date,Broker,Symbol,Type,Qty,Price",
      "2026-08-01,Zerodha,TCS,BUY,10,4100",
      "2026-08-02,Groww,TCS,SELL,10,4180",
    ].join("\n");
    const ctx = buildContext("MyTrades.csv", Buffer.from(csv));
    expect(detectZerodha(ctx)).toBe(0);
    expect(rankParsers(ctx).filter((r) => r.confidence > 0)[0]?.sourceId).toBe("generic-table");
  });

  it("a preamble-shaped mention WITHOUT any Zerodha fingerprint still claims nothing", () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ["Exported with help from Zerodha's guide"],
      ["Symbol", "Qty", "Price", "Amount"],
      ["TCS", "10", "4100", "41000"],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    expect(detectZerodha(buildContext("export.xlsx", buf))).toBe(0);
  });
});

describe("the incident files, replayed", () => {
  it("a Groww order history with a NEUTRAL filename is still claimed by content", () => {
    // The word "Groww" appears nowhere in the file; the Unique Client Code
    // metadata label is the fingerprint. Renaming must not break routing.
    const buf = fs.readFileSync(path.join(DIR, "groww-order-history.xlsx"));
    const ranked = rankParsers(buildContext("export.xlsx", buf));
    expect(ranked[0].sourceId).toBe("groww-orders");
  });

  it("a Paytm tradebook is not claimed by Zerodha despite 'tradebook' in its filename", () => {
    // The exact second misroute: filename word-match + symbol/isin shape.
    const buf = fs.readFileSync(path.join(DIR, "paytm-tradebook.xlsx"));
    expect(detectZerodha(buildContext("Paytm Money - Tradebook.xlsx", buf))).toBe(0);
  });

  it("Zerodha's own Console P&L wins on its fingerprint, not by filename accident", () => {
    // Data starts at column B and the trade table sits past row 25 — the old
    // header scan missed it and the file won only via a filename clamp.
    const buf = fs.readFileSync(path.join(DIR, "zerodha-console-pnl.xlsx"));
    const score = detectZerodha(buildContext("statement.xlsx", buf)); // name withheld
    expect(score).toBeGreaterThanOrEqual(0.4); // "- Z" charge heads carry it alone
  });
});

/**
 * 2026-09-04 batch: the owner's REAL Dhan exports (ledger ×2, dividend
 * payout, P&L .xlsx ×2, Realised P&L .xls ×2) and Angel One's Trades_History,
 * read IN PLACE from the owner's folder — never copied into the repo. Each
 * routes to its own source under a neutral filename, and every broker-named
 * detector scores 0 on the files that are not its broker's. Skipped, not
 * failed, anywhere the folder is absent.
 */
/**
 * PRESENCE IS ASSERTED PER PATTERN, never in bulk. A single `OWNER.length >= 8`
 * threshold meant renaming ONE of the owner's eight files silently skipped all
 * 67 tests below — a green run proving nothing. Each pattern now either finds
 * its files and runs, or produces an `it.skip` NAMED with the pattern that
 * found nothing, so an absent folder reads as "skipped" and a renamed file
 * reads as "this pattern found nothing".
 */
const OWNER_PATTERNS: { pattern: RegExp; broker: string; expect: string }[] = [
  { pattern: /^Dhan_Ledger_.*\.csv$/, broker: "dhan", expect: "dhan-ledger" },
  { pattern: /^Dhan_Dividend_.*\.csv$/, broker: "dhan", expect: "dhan-dividend" },
  { pattern: /^Dhan_P&L_.*\.xlsx$/, broker: "dhan", expect: "dhan-csv" },
  { pattern: /^realized_pnl-report.*\.xls$/, broker: "dhan", expect: "dhan-realised-pnl" },
  { pattern: /^Trades_History_.*\.xlsx$/, broker: "angelone", expect: "angelone" },
  // ── 2026-09-04: the v3.9 reference sources, by the broker's own filename
  // shape. Nothing here reads a path — `ownerFiles` matches in place.
  { pattern: /^dp-charges.*\.xls$/, broker: "dhan", expect: "dhan-dp-charges" },
  { pattern: /^Dhan_Demat_Holding.*\.xlsx$/, broker: "dhan", expect: "dhan-holdings" },
  { pattern: /_Contract_Note_.*\.pdf$/, broker: "dhan", expect: "dhan-contract-note" },
  { pattern: /^ledger_.*\.xlsx$/, broker: "upstox", expect: "upstox-ledger" },
  { pattern: /^YourStatement_.*\.xlsx$/, broker: "angelone", expect: "angelone-ledger" },
  { pattern: /^ProfitLoss_Statement_.*\.xlsx$/, broker: "angelone", expect: "angelone-pnl-statement" },
  // The owner's two Paytm files share a stem and differ only by extension:
  // the `.xls` is the Realized P&L, the `.xlsx` is the tradebook. The pattern
  // is anchored on `\.xls$` for exactly that reason — an unanchored
  // `.*\.xls` would have swallowed the tradebook too and pinned the wrong
  // source for it. The tradebook keeps its own mapping, in the redacted
  // routing block above (`paytm-tradebook-v2.xlsx`, loaded NEUTRAL); it is
  // deliberately not listed here because under a neutral name it scores 0.75
  // on content alone, below this block's 0.9 floor for a named real export.
  { pattern: /^ACCOUNT 2=3-PAYTM MONEY-LARGE DATA\.xls$/, broker: "paytm", expect: "paytm-realised-pnl" },
  // ── 2026-09-18, v4.4.0: the four new formats' REAL files, by the broker's
  // own filename shape. Anchored so none can swallow a sibling: the Dhan note
  // is `<code>_Contract_Note_…` (a leading underscore the Groww note lacks),
  // the Upstox ledger is `ledger_…` (underscore; Zerodha's is `ledger-<id>`).
  { pattern: /^ledger-[A-Z0-9]+\.xlsx$/, broker: "zerodha", expect: "zerodha-ledger" },
  { pattern: /^Groww_Balance_Statement_.*\.xlsx$/, broker: "groww", expect: "groww-ledger" },
  { pattern: /^Contract_Note_\d+_\d{2}-[A-Za-z]{3}-\d{4}\.pdf$/, broker: "groww", expect: "groww-contract-note" },
  { pattern: /^CW_T_.*\.pdf$/, broker: "upstox", expect: "upstox-contract-note" },
  // v4.6.0 W9: the Nuvama workbook routes on content under a neutral name.
  // The two Fyers CSVs are deliberately NOT here: their content never names
  // Fyers, so under this block's neutral filename they SHOULD score 0 — their
  // routing is pinned under their own names by the redacted rows above.
  { pattern: /^NUVAMA_PnL_Report_.*\.xlsx$/, broker: "nuvama", expect: "nuvama-pnl-report" },
];
describe("the owner's real Dhan and Angel One exports route to their own source", () => {
  for (const p of OWNER_PATTERNS) {
    const found = ownerFiles(p.pattern);
    if (found.length === 0) {
      it.skip(`no owner file matches ${p.pattern} — expected ${p.expect}`, () => {});
      continue;
    }
    for (const file of found) {
      // A byte-for-byte copy of a SCHEMA-ONLY private fixture (headers, zero data rows) is not a real export,
      // whatever its filename: it gets that fixture's honest check (no broker parser claims it). Measured
      // 2026-12-11: `ledger_20250719_To_20260820_…xlsx` was copied into the owner folder on 2026-12-10 23:17 and
      // is identical (sha256 b0771c62…) to `Upstox ledger (schema-only).xlsx`; every detector scores it 0.
      if (SCHEMA_ONLY_SHA.has(sha256Of(file))) {
        it(`${path.basename(file).slice(0, 22)}… is a schema-only copy: no broker parser claims it`, () => {
          const { filename, bytes } = ownerContext(file);
          const top = rankParsers(buildContext(filename, bytes)).filter((r) => r.confidence > 0)[0];
          if (top) expect(top.sourceId).toBe("generic-table");
        });
        continue;
      }
      it(`${path.basename(file).slice(0, 22)}… → ${p.expect}`, () => {
        const { filename, bytes } = ownerContext(file);
        const ranked = rankParsers(buildContext(filename, bytes));
        expect(ranked[0].sourceId).toBe(p.expect);
        expect(ranked[0].confidence).toBeGreaterThanOrEqual(0.9);
      // Ranking opens the workbook once per fingerprinting detector, and the
      // owner's real files are the big ones (the DP charges .xls carries ~350
      // merged ranges over 173 rows). Two of these crossed the 5 s default the
      // moment the v3.9 detectors joined — slow by size, not by defect.
      }, 60_000);
    }
  }
});

describe("no detector claims another broker's REAL file (owner's folder)", () => {
  // The container rule applies here too: an owner `.xlsx` is offered to a
  // text-only detector as its CSV projection, never as bytes it cannot open.
  for (const d of CROSS_DETECTORS) {
    for (const p of OWNER_PATTERNS) {
      if (p.broker === d.broker) continue;
      const found = ownerFiles(p.pattern);
      if (found.length === 0) {
        it.skip(`${d.name}: no owner file matches ${p.pattern}`, () => {});
        continue;
      }
      for (const file of found) {
        const label = `${path.basename(file).slice(0, 22)}…`;
        if (readsBinary(d.container)) {
          it(`${d.name} scores 0 on ${label} [binary container]`, () => {
            const { filename, bytes } = ownerContext(file);
            expect(d.fn(buildContext(filename, bytes))).toBe(0);
          }, 60_000);
        }
        if (readsText(d.container)) {
          it(`${d.name} scores 0 on ${label} [text container]`, () => {
            expect(d.fn(loadAsText(path.dirname(file), path.basename(file)))).toBe(0);
          }, 60_000);
        }
      }
    }
  }
});

/**
 * CONTRACT-NOTE PDFs ON CI (2026-09-18, v4.4.0).
 *
 * A real note is identity from end to end, so no PDF is committed — the
 * golden pins read its redacted TEXT, and the owner-folder block above reads
 * the real bytes where they exist. Detection, though, reads BYTES, and three
 * PDF detectors now compete for every `.pdf`. So each broker's VERIFIED
 * fingerprint (docs/BROKER_FORMATS.md) is carried by a minimal synthetic PDF
 * exactly where the real one carries it:
 *   - Groww: the legal name in the uncompressed signature dictionary;
 *   - Upstox: the legal name as `Tj` page text inside a FlateDecode stream
 *     (its metadata says only `Contract Note`, the same as Dhan's);
 *   - Dhan: the legal entity in the uncompressed document metadata;
 * and a fourth note names nobody at all. Each detector claims its own and
 * scores 0 on the other two; nobody claims the nameless one, which falls to
 * the generic PDF reader (text plus a question).
 */
describe("contract-note PDFs: each detector claims only its own broker's note", () => {
  const pdf = (header: string, pageText: string | null): Buffer => {
    const parts: Buffer[] = [Buffer.from(`%PDF-1.7\n1 0 obj\n<< ${header} >>\nendobj\n`, "latin1")];
    if (pageText != null) {
      const body = deflateSync(Buffer.from(`BT /F1 9 Tf 20 800 Td ${pageText} ET`, "latin1"));
      parts.push(Buffer.from(`2 0 obj\n<< /Length ${body.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), body, Buffer.from("\nendstream\nendobj\n", "latin1"));
    }
    parts.push(Buffer.from("%%EOF\n", "latin1"));
    return Buffer.concat(parts);
  };
  const NOTES: { broker: string; expect: string; bytes: Buffer }[] = [
    {
      broker: "groww", expect: "groww-contract-note",
      bytes: pdf("/Type /Sig /Name (DS GROWW INVEST TECH PRIVATE LIMITED 1) /Reason (Contract-note-verification)", "(Trade Date 05-01-2026) Tj"),
    },
    {
      broker: "upstox", expect: "upstox-contract-note",
      bytes: pdf("/Title (Contract Note) /Producer (iText)", "(CONTRACT NOTE CUM TAX INVOICE) Tj (UPSTOX SECURITIES PRIVATE LIMITED) Tj"),
    },
    {
      broker: "dhan", expect: "dhan-contract-note",
      bytes: pdf("/Title (Contract Note) /Author (Raise Securities Private Limited)", "(CONTRACT NOTE) Tj"),
    },
  ];
  const PDF_DETECTORS = [
    { broker: "groww", fn: detectGrowwContractNote },
    { broker: "upstox", fn: detectUpstoxContractNote },
    { broker: "dhan", fn: detectDhanContractNote },
  ];

  for (const n of NOTES) {
    it(`${n.broker}'s note routes to ${n.expect} under a neutral name, and every other note detector scores 0`, () => {
      const ctx = buildContext("export.pdf", n.bytes);
      const ranked = rankParsers(ctx);
      expect(ranked[0].sourceId).toBe(n.expect);
      expect(ranked[0].confidence).toBeGreaterThanOrEqual(0.95);
      for (const d of PDF_DETECTORS.filter((x) => x.broker !== n.broker)) expect(d.fn(ctx)).toBe(0);
    });
  }

  it("a note that names no broker is claimed by nobody — the generic PDF reader asks", () => {
    const ctx = buildContext("Contract_Note_05-Jan-2026.pdf", pdf("/Title (Contract Note) /Producer (iText)", "(CONTRACT NOTE CUM TAX INVOICE) Tj (Net Amount Receivable) Tj"));
    for (const d of PDF_DETECTORS) expect(d.fn(ctx)).toBe(0);
    expect(rankParsers(ctx).filter((r) => r.confidence > 0)[0]?.sourceId).toBe("pdf");
  });

  it("a broker's name WITHOUT a contract-note marker is not a note either", () => {
    // A Groww-signed or Upstox-drawn PDF of some other kind must not be read
    // as a note: both halves of the fingerprint are required.
    const growwOther = buildContext("export.pdf", pdf("/Type /Sig /Name (DS GROWW INVEST TECH PRIVATE LIMITED 1) /Reason (Statement-verification)", "(Holdings) Tj"));
    const upstoxOther = buildContext("export.pdf", pdf("/Title (Statement) /Producer (iText)", "(UPSTOX SECURITIES PRIVATE LIMITED) Tj (Holdings statement) Tj"));
    expect(detectGrowwContractNote(growwOther)).toBe(0);
    expect(detectUpstoxContractNote(upstoxOther)).toBe(0);
  });
});

/**
 * THE LEDGERS' NAME RULE (2026-09-18, v4.4.0). A ledger's header — date,
 * narration, debit, credit, balance — is every broker's, so the header alone
 * claims nothing: the Zerodha ledger needs its ` - Z` cost centre (or the
 * name in the filename), the Groww ledger its own `GROWW_*` segment types (or
 * the name in the filename). Same header, name removed → 0; name restored → a
 * claim. Rows are synthetic; the header cells are the verified ones.
 */
describe("a ledger's header shape alone is never a claim", () => {
  const book = (rows: (string | number)[][]) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  };
  const Z_HEAD = ["Particulars", "Posting Date", "Cost Center", "Voucher Type", "Debit", "Credit", "Net Balance"];
  const zRows = (cost: string) => book([Z_HEAD, ["Opening Balance", "", "", "", "", "", 0], ["DP Charges", "2025-06-23", cost, "Journal Entry", 15.045, 0, -15.045]]);
  const G_HEAD = ["Transaction Date", "Settlement Date", "Clearing Corporation/Clearing Member", "Segment Type", "Settlement No.", "Bill/Chq No.", "Transaction Type", "Particulars / Narration", "Voucher No.", "Debit (Rs.)", "Credit (Rs.)", "Balance (Rs.)"];
  const gRows = (seg: string) => book([G_HEAD, ["02-01-2025", "02-01-2025", "N/A", seg, "N/A", "N/A", "JV", "N/A", "DEP1", 0, 11000, 11081.52]]);

  it("Zerodha: no ` - Z` cost centre and no name → 0; the cost centre alone → a claim", () => {
    expect(detectZerodhaLedger(buildContext("export.xlsx", zRows("NSE-EQ")))).toBe(0);
    expect(detectZerodhaLedger(buildContext("export.xlsx", zRows("NSE-EQ - Z")))).toBeGreaterThanOrEqual(0.9);
    expect(detectZerodhaLedger(buildContext("zerodha-ledger.xlsx", zRows("NSE-EQ")))).toBe(1);
  });

  it("Groww: no GROWW_* segment and no name → 0; the segment alone → a claim", () => {
    expect(detectGrowwLedger(buildContext("export.xlsx", gRows("UPI")))).toBe(0);
    expect(detectGrowwLedger(buildContext("export.xlsx", gRows("GROWW_UPI")))).toBeGreaterThanOrEqual(0.9);
    expect(detectGrowwLedger(buildContext("Groww_Balance_Statement.xlsx", gRows("UPI")))).toBeGreaterThanOrEqual(0.9);
  });

  it("the nameless copies fall to nothing broker-named", () => {
    for (const ctx of [buildContext("export.xlsx", zRows("NSE-EQ")), buildContext("export.xlsx", gRows("UPI"))]) {
      const top = rankParsers(ctx).filter((r) => r.confidence > 0)[0];
      if (top) expect(top.sourceId).toBe("generic-table");
    }
  });
});

/**
 * THE VETO — the two format-only claims, and the rival that could steal them.
 *
 * `dhan-dp-charges` and `angelone-pnl-statement` are the two named exceptions
 * to "a broker-named parser must SEE the broker's name": their files name
 * nobody, so the FORMAT is the whole fingerprint. That makes them hijackable
 * in exactly the way `detectZerodha` was on 2026-08-12 — a rival shipping the
 * same headers would be imported under the wrong broker and priced at the
 * wrong rates, reported as success. The filename cannot VOUCH for a broker
 * here; it can only VETO one, and so can any cell.
 */
describe("a format-only claim is vetoed by another broker's name", () => {
  const bytesOf = (f: string) => fs.readFileSync(path.join(DIR, f));

  const CASES: { name: string; fixture: string; fn: (c: ReturnType<typeof buildContext>) => number; rivals: string[]; own: string }[] = [
    {
      name: "dhan-dp-charges",
      fixture: "dhan-dp-charges-2026-04-01_2026-09-03.xls",
      fn: detectDhanDpCharges,
      rivals: ["zerodha-dp-charges.xls", "GROWW_dp_charges.xls", "upstox_dp.xls", "paytm-dp.xls", "angelone-dp-charges.xls"],
      own: "dhan-dp-charges.xls",
    },
    {
      name: "angelone-pnl-statement",
      fixture: "angelone-profitloss-2026-08-01_2026-08-31.xlsx",
      fn: detectAngelOnePnlStatement,
      rivals: ["zerodha-pnl.xlsx", "groww_ProfitLoss_Statement.xlsx", "upstox-pnl.xlsx", "paytm_pnl.xlsx", "Dhan_P&L.xlsx"],
      own: "AngelOne_ProfitLoss_Statement.xlsx",
    },
  ];

  for (const c of CASES) {
    for (const rival of c.rivals) {
      it(`${c.name} scores 0 on its own format under the name ${rival}`, () => {
        expect(c.fn(buildContext(rival, bytesOf(c.fixture)))).toBe(0);
      }, 60_000);
    }
    it(`${c.name} still claims its own file, named or neutral`, () => {
      expect(c.fn(buildContext("export" + path.extname(c.fixture), bytesOf(c.fixture)))).toBeGreaterThanOrEqual(0.9);
      expect(c.fn(buildContext(c.own, bytesOf(c.fixture)))).toBe(1);
    }, 60_000);
    it(`${c.name} refuses a vetoed file rather than letting it route anywhere else broker-named`, () => {
      // The file falls to the generic column mapper, which ASKS whose it is —
      // a question beats a confident wrong answer.
      const ranked = rankParsers(buildContext(c.rivals[0]!, bytesOf(c.fixture)));
      expect(ranked.find((r) => r.sourceId === c.name)?.confidence ?? 0).toBe(0);
      expect(ranked.filter((r) => r.confidence >= 0.9)).toEqual([]);
    }, 60_000);
  }
});
