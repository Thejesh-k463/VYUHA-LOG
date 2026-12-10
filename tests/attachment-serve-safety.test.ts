import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 W0 SE-02 (41-AUDIT-SECURITY F1): a forged backup can plant a
 * `trade_attachments` row with any mime — restore applies no ALLOWED_MIME rule —
 * and the serve path used to answer `Content-Type: <row.mime>` inline. A
 * `text/html` or `image/svg+xml` payload then ran script on the app's origin.
 * Now: inline only for png/jpeg/webp/gif, octet-stream + attachment otherwise,
 * and every attachment response carries nosniff + a sandbox CSP.
 * ONE temp database for the file.
 */

let t: TempDb;
let GET: (req: Request) => Promise<Response>;
let tradeId: number;

beforeAll(async () => {
  t = await openTempDb("attachment-serve-safety", { seed: true });
  ({ GET } = await import("@/app/api/trades/attachments/route"));
  tradeId = Number(t.db.insert(t.schema.trades).values(tradeRow() as never).run().lastInsertRowid);
  fs.mkdirSync(t.attachmentsDir, { recursive: true });
}, 120_000); // measured 1.1 s locally 2026-12-10 (one sequential run of the 13 files, other builders' vitest runs on the machine); CI is >15x slower
afterAll(() => t?.cleanup());

function plant(mime: string, storedName: string): number {
  fs.writeFileSync(path.join(t.attachmentsDir, storedName), "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
  return Number(
    t.db
      .insert(t.schema.tradeAttachments)
      .values({ tradeId, fileName: "x.svg", storedName, mime, sizeBytes: 10 } as never)
      .run().lastInsertRowid,
  );
}

const serve = (id: number, thumb = false) =>
  GET(new Request(`http://127.0.0.1:3000/api/trades/attachments?id=${id}${thumb ? "&thumb=1" : ""}`));

describe("next.config.ts headers()", () => {
  it("sends nosniff on every path, and no CSP (that is SE-07, v5.0.0)", async () => {
    const cfg = (await import("../next.config")).default;
    const rules = await cfg.headers!();
    expect(rules).toEqual([{ source: "/:path*", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }] }]);
  });
});

describe("attachment serve path", () => {
  it.each(["text/html", "image/svg+xml", "application/javascript", "image/x-icon"])(
    "a restored %s row downloads as octet-stream, never inline",
    async (mime) => {
      const res = await serve(plant(mime, `f-${mime.replace(/\W/g, "")}.bin`));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/octet-stream");
      expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    },
  );

  it.each(["image/png", "image/jpeg", "image/webp", "image/gif"])("an uploaded %s stays inline, with nosniff + sandbox", async (mime) => {
    const res = await serve(plant(mime, `ok-${mime.replace(/\W/g, "")}.img`));
    expect(res.headers.get("content-type")).toBe(mime);
    expect(res.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
  });

  it("a planted thumb-* is served as image/jpeg under the same nosniff + sandbox headers", async () => {
    const id = plant("text/html", "thumbed.bin");
    fs.writeFileSync(path.join(t.attachmentsDir, "thumb-thumbed.bin"), "<html><script>alert(1)</script></html>");
    const res = await serve(id, true);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
  });
});
