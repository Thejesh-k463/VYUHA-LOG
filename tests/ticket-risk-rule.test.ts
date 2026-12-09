import { describe, expect, it } from "vitest";
import { RULE, scanSource, scanTree } from "./helpers/field-rules";

/**
 * v4.9.0 W2 B-TICKET — the `ticket-risk-null` field rule (trade_tickets.risk_amount_paise:
 * null = no budget typed, never ₹0). The scanner must SEE the class in a ticket file,
 * pass the correct shapes, and find none in the tree.
 */
describe("ticket-risk-null", () => {
  it("sees `?? 0`, `> 0` and `&&` on a ticket's riskAmount", () => {
    const bad = [
      'import type { TradeTicketRow } from "@/lib/db/schema";',
      "export function a(k: TradeTicketRow) { return k.riskAmount ?? 0; }",
      "export function b(k: TradeTicketRow) { return k.riskAmount > 0 ? 'set' : 'none'; }",
      "export function c(k: TradeTicketRow) { return k.riskAmount && k.riskAmount * 2; }",
    ].join("\n");
    const hits = scanSource("fixture-ticket.ts", bad, ["ticket-risk-null"]);
    expect(hits.filter((h) => h.rule === "ticket-risk-null").length).toBeGreaterThanOrEqual(3);
  });

  it("passes `== null` and passing it on", () => {
    const good = [
      'import type { TradeTicketRow } from "@/lib/db/schema";',
      "export function a(k: TradeTicketRow) { return k.riskAmount == null ? '—' : String(k.riskAmount); }",
      "export function b(k: TradeTicketRow) { return { risk: k.riskAmount }; }",
    ].join("\n");
    expect(scanSource("fixture-ticket-ok.ts", good, ["ticket-risk-null"])).toEqual([]);
  });

  it("the tree reads it by its writer's rule", () => {
    expect(scanTree(["ticket-risk-null"]).violations, RULE["ticket-risk-null"].forbidden).toEqual([]);
  });
});
