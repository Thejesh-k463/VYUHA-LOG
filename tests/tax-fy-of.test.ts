import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fyOf } from "@/lib/domain/trading-day";
import { taxByFy } from "@/lib/analytics/tax";
import { itrPackByFy } from "@/lib/analytics/itr";
import { itrScheduleByFy } from "@/lib/analytics/itr-schedule";
import { fyOfDate } from "@/lib/analytics/ais";

/**
 * v4.9.0 W0 D3 (TX-06, audit M7a) — ONE FY bucketer, `fyOf` in
 * lib/domain/trading-day.ts. A legacy day-first row ("20-02-2026") filed under
 * "NaN-NaN" in taxByFy / the ITR pack / the ITR schedule (executed in the audit).
 */
const legacy = {
  segment: "eq_delivery", assetClass: "share", instrumentType: "equity",
  buyDate: "10-01-2026", sellDate: "20-02-2026", fyDate: "20-02-2026",
  grossPnl: 2000, netPnl: 2000, buyValue: 10000, sellValue: 12000, chargesTotal: 0, isOpen: false,
  symbol: "X", qty: 10, buyQty: 10, sellQty: 10,
};

describe("fyOf — the one FY bucketer (D3)", () => {
  it("reads ISO, DD-MM-YYYY and DD/MM/YYYY alike; unreadable → fallback", () => {
    expect(fyOf("2026-02-20", 4, "x")).toBe("2025-26");
    expect(fyOf("20-02-2026", 4, "x")).toBe("2025-26");
    expect(fyOf("20/02/2026", 4, "x")).toBe("2025-26");
    expect(fyOf("2026-04-01", 4, "x")).toBe("2026-27");
    expect(fyOf("2026-02-20", 1, "x")).toBe("2026-27");
    expect(fyOf("garbage", 4, "x")).toBe("x");
    expect(fyOf(null, 4, null)).toBeNull();
  });

  it("taxByFy, the ITR pack and the ITR schedule file a day-first row in its REAL FY", () => {
    expect(taxByFy([legacy as never], 4, "2026-27").map((r) => r.fy)).toEqual(["2025-26"]);
    expect(itrPackByFy([legacy as never], 4, "2026-27").map((r) => r.fy)).toEqual(["2025-26"]);
    expect(itrScheduleByFy([legacy as never], 4, "2026-27").map((r) => r.fy)).toEqual(["2025-26"]);
  });

  it("the AIS bucketer reads DD/MM/YYYY too", () => {
    expect(fyOfDate("20/02/2026")).toBe("2025-26");
    expect(fyOfDate("20-02-2026")).toBe("2025-26");
    expect(fyOfDate("nonsense")).toBeNull();
  });

  it("no private FY bucketer survives in the tax modules", () => {
    for (const f of [
      "lib/analytics/tax.ts", "lib/analytics/itr.ts", "lib/analytics/itr-schedule.ts", "lib/analytics/capital-gains.ts",
      "lib/corporate-actions-apply.ts", "lib/queries/bf-losses.ts", "lib/queries/reference.ts", "app/(app)/reports/tax/page.tsx",
    ]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/function fyOf(Date)?\(/);
    }
    // ais.ts keeps its exported name (app/api/ais/route.ts reads it) and delegates.
    expect(readFileSync("lib/analytics/ais.ts", "utf8")).toContain("return fyOf(dateStr, fyStartMonth, null);");
  });
});
