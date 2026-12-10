import { expect, test, type Page } from "@playwright/test";
import { signTenantHeader, TENANT_HEADER, type TenantId } from "../lib/platform/storage/tenant-context";
import { PROBE_HEADER_KEY, PROBE_SPEC_FLAG, TENANT_A, TENANT_B } from "./tenant-probe-env";

/**
 * v5.0 W1 (B-SPIKE) — the build-level tenancy spike, design R1 §3.4(c) (review R1 open point 7).
 * Runs ONLY under playwright.tenant.config.ts (standalone server, web on 3011 + desktop on 3012,
 * tenants provisioned by scripts/tenant-probe-setup.mjs); the default e2e config skips it.
 *
 * Proves, against a real `next build`: a page + its ASYNC child, a route handler and a server action
 * each see the header's tenant and read that tenant's OWN file (path + a marker row written into the
 * book), A and B never cross, no header / a bad HMAC → TENANT_MISSING and never a book, and the
 * desktop edition → "default". The CONTROL page's outcome (does ALS reach a child component?) is
 * RECORDED as an annotation, never asserted either way.
 *
 * Headers are signed inside each test: the HMAC is minute-bucketed (±1).
 */

test.skip(process.env[PROBE_SPEC_FLAG] !== "1", "runs only under playwright.tenant.config.ts");

type Reading = { edition: string; tenant: string; file: string; marker: string | null };

const sign = (t: string) => signTenantHeader(t as TenantId, PROBE_HEADER_KEY);
const fileOf = (t: string) => `t/${t.slice(0, 2)}/${t}/vyuha.sqlite`;
const expectTenant = (r: Reading, t: string) => expect(r).toEqual({ edition: "web", tenant: t, file: fileOf(t), marker: t });

/** A header that looks right but was signed with another key; and A's MAC on B's id. */
function badHeaders(): string[] {
  const forged = signTenantHeader(TENANT_A as TenantId, "not-the-key");
  const aMac = sign(TENANT_A).split(".")[1];
  return [forged, `${TENANT_B}.${aMac}`, `${TENANT_A}.`, TENANT_A];
}

async function readPre(page: Page, probe: string): Promise<Reading> {
  return JSON.parse((await page.locator(`[data-probe="${probe}"]`).textContent()) ?? "null") as Reading;
}

async function runAction(page: Page): Promise<Record<string, unknown>> {
  const out = page.locator('[data-probe="action"]');
  await expect(page.locator('[data-probe="action-run"]')).toBeVisible();
  const before = Number((await out.getAttribute("data-run")) ?? "0");
  // dispatchEvent, not click(): nothing that overlays the page (a first-run dialog) can swallow it
  await page.locator('[data-probe="action-run"]').dispatchEvent("click");
  await expect(out).toHaveAttribute("data-run", String(before + 1));
  return JSON.parse((await out.textContent()) ?? "null") as Record<string, unknown>;
}

test.describe("web edition", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "web", "web project only"));

  test("route handler: A and B each see their own tenant and file, interleaved and concurrent", async ({ request }) => {
    const order = [TENANT_A, TENANT_B, TENANT_A, TENANT_B, TENANT_B, TENANT_A];
    for (const t of order) {
      const r = await request.get("/api/tenant-probe", { headers: { [TENANT_HEADER]: sign(t) } });
      expect(r.status()).toBe(200);
      expectTenant((await r.json()) as Reading, t);
    }
    const burst = Array.from({ length: 20 }, (_, i) => (i % 3 === 0 ? TENANT_A : TENANT_B));
    const answers = await Promise.all(burst.map((t) => request.get("/api/tenant-probe", { headers: { [TENANT_HEADER]: sign(t) } })));
    for (const [i, r] of answers.entries()) {
      expect(r.status()).toBe(200);
      expectTenant((await r.json()) as Reading, burst[i]);
    }
  });

  test("route handler: no header and every bad header → 500 TENANT_MISSING, never a book", async ({ request }) => {
    const none = await request.get("/api/tenant-probe");
    expect(none.status()).toBe(500);
    expect(await none.json()).toEqual({ error: "TENANT_MISSING" });
    for (const h of badHeaders()) {
      const r = await request.get("/api/tenant-probe", { headers: { [TENANT_HEADER]: h } });
      expect(r.status(), `header ${h.slice(0, 30)}…`).toBe(500);
      expect(await r.json()).toEqual({ error: "TENANT_MISSING" });
    }
  });

  for (const t of [TENANT_A, TENANT_B]) {
    test(`page + async child see tenant ${t.slice(0, 2)} and its own file`, async ({ page }) => {
      await page.setExtraHTTPHeaders({ [TENANT_HEADER]: sign(t) });
      const res = await page.goto("/tenant-probe");
      expect(res?.status()).toBe(200);
      expectTenant(await readPre(page, "page"), t);
      expectTenant(await readPre(page, "child"), t);
    });
  }

  test("server action: sees the tenant of ITS OWN request header (A, then B, then none / bad)", async ({ page }) => {
    await page.setExtraHTTPHeaders({ [TENANT_HEADER]: sign(TENANT_A) });
    expect((await page.goto("/tenant-probe"))?.status()).toBe(200);
    expectTenant((await runAction(page)) as Reading, TENANT_A);

    // Same page, the next POST carries B's header: the action must follow the request, not the page.
    await page.setExtraHTTPHeaders({ [TENANT_HEADER]: sign(TENANT_B) });
    expectTenant((await runAction(page)) as Reading, TENANT_B);

    await page.setExtraHTTPHeaders({});
    expect(await runAction(page)).toEqual({ error: "TENANT_MISSING" });

    await page.setExtraHTTPHeaders({ [TENANT_HEADER]: badHeaders()[0] });
    expect(await runAction(page)).toEqual({ error: "TENANT_MISSING" });
  });

  test("page: no header and a bad HMAC → 500, and no tenant's book in the body", async ({ page }) => {
    for (const h of [null, ...badHeaders()]) {
      await page.setExtraHTTPHeaders(h ? { [TENANT_HEADER]: h } : {});
      const res = await page.goto("/tenant-probe");
      expect(res?.status(), `header ${h ? h.slice(0, 30) : "none"}`).toBe(500);
      // production redacts the message, so assert what must NOT be there: either tenant's id or file
      const body = (await res?.text()) ?? "";
      expect(body).not.toContain(TENANT_A);
      expect(body).not.toContain(TENANT_B);
      expect(body).not.toContain("vyuha.sqlite");
      await expect(page.locator('[data-probe="page"]')).toHaveCount(0);
    }
  });

  test("CONTROL (recorded, not asserted): does runWithTenant around a page body reach its children?", async ({ page }, info) => {
    await page.setExtraHTTPHeaders({ [TENANT_HEADER]: sign(TENANT_A) });
    const res = await page.goto("/tenant-probe/control");
    const status = res?.status() ?? 0;
    if (status === 200) await page.locator('[data-probe="control-async-child"]').waitFor({ state: "attached" }).catch(() => undefined);
    const read = async (p: string) => ((await page.locator(`[data-probe="${p}"]`).count()) ? await page.locator(`[data-probe="${p}"]`).textContent() : "absent");
    const outcome = {
      status,
      parent: await read("control-parent"),
      syncChild: await read("control-sync-child"),
      asyncChild: await read("control-async-child"),
    };
    // The design's question: does `als` (raw store) hold A inside the CHILDREN? "als":null there means no.
    const line = `CONTROL ${JSON.stringify(outcome)}`;
    console.log(line);
    info.annotations.push({ type: "control-outcome", description: line });
  });
});

test.describe("desktop edition", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "desktop project only"));

  const desktop: Reading = { edition: "desktop", tenant: "default", file: "vyuha.sqlite", marker: null };

  test("route, page + async child, action → default (a tenant header is ignored)", async ({ page, request }) => {
    const variants: Record<string, string>[] = [{}, { [TENANT_HEADER]: sign(TENANT_A) }];
    for (const headers of variants) {
      const r = await request.get("/api/tenant-probe", { headers });
      expect(r.status()).toBe(200);
      expect(await r.json()).toEqual(desktop);

      await page.setExtraHTTPHeaders(headers);
      expect((await page.goto("/tenant-probe"))?.status()).toBe(200);
      expect(await readPre(page, "page")).toEqual(desktop);
      expect(await readPre(page, "child")).toEqual(desktop);
      expect(await runAction(page)).toEqual(desktop);
    }
  });
});
