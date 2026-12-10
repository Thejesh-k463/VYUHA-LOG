import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTempDb, tradeRow, type TempDb } from "./helpers/temp-db";

/**
 * v4.9.0 release-audit FX-DATA (SCA-C23): `filePathFor` in
 * app/api/trades/attachments/route.ts confined a stored name with a bare
 * `startsWith(attachmentsDir)`, so a RESTORED row naming
 * `../attachments.restoring/x` resolved to a sibling folder whose name merely
 * begins with "attachments" and was served. The compare now includes the
 * separator. ONE temp database for the file.
 */

let t: TempDb;
let GET: (req: Request) => Promise<Response>;
let tradeId: number;

beforeAll(async () => {
  t = await openTempDb("fx-data-attachment-confine", { seed: true });
  ({ GET } = await import("@/app/api/trades/attachments/route"));
  tradeId = Number(t.db.insert(t.schema.trades).values(tradeRow() as never).run().lastInsertRowid);
  fs.mkdirSync(t.attachmentsDir, { recursive: true });
}, 120_000); // the temp-db open dominates (~1 s locally); CI is >15x slower
afterAll(() => t?.cleanup());

function row(storedName: string): number {
  return Number(
    t.db
      .insert(t.schema.tradeAttachments)
      .values({ tradeId, fileName: "x.png", storedName, mime: "image/png", sizeBytes: 6 } as never)
      .run().lastInsertRowid,
  );
}

const serve = (id: number) => GET(new Request(`http://127.0.0.1:3000/api/trades/attachments?id=${id}`));

describe("attachment path confinement (SCA-C23)", () => {
  it("a stored name escaping into a sibling attachments* folder is refused, not served", async () => {
    const sibling = `${t.attachmentsDir}.restoring`;
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(sibling, "x"), "SECRET");
    const res = await serve(row(`../${path.basename(t.attachmentsDir)}.restoring/x`));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("SECRET");
  });

  it("a plain stored name inside the folder is still served", async () => {
    fs.writeFileSync(path.join(t.attachmentsDir, "ok.png"), "PNGOK!");
    const res = await serve(row("ok.png"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("PNGOK!");
  });
});
