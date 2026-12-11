import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { db, tenantDirs } from "@/lib/db";
import { tradeAttachments, trades } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { recordAudit } from "@/lib/audit";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";

export const runtime = "nodejs";

// P2.4 — trade attachments (chart screenshots). Images only, bytes on disk
// under <data-dir>/attachments/, rows in trade_attachments. The JSON backup
// carries them (lib/backup.ts dumpDatabase(includeAttachments), on by default;
// the Backup screen says so); a snapshot carries the rows only.

const ALLOWED_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};
const MAX_BYTES = 8 * 1024 * 1024; // 8 MB

function filePathFor(storedName: string): string {
  // storedName is generated server-side (hex + fixed extension), but never
  // trust a path from the DB blindly — resolve and confine to attachmentsDir.
  // v4.9.0 FX-DATA (SCA-C23): the prefix compare includes the separator — a
  // bare `startsWith(dir)` let a restored `../attachments.restoring/x` reach
  // the SIBLING `attachments*` folders. The directory itself is no file either.
  // v5.0 W2 (C-DATA, R1 §4 row 4): the tenant's own attachments dir, resolved per call.
  const root = path.resolve(tenantDirs().attachments);
  const p = path.resolve(root, storedName);
  if (!p.startsWith(root + path.sep)) throw new Error("bad path");
  return p;
}

export const GET = tenantRoute(async function GET(req: Request) {
  const url = new URL(req.url);
  const tradeId = url.searchParams.get("tradeId");
  const id = url.searchParams.get("id");

  if (tradeId != null) {
    const rows = db
      .select()
      .from(tradeAttachments)
      .where(eq(tradeAttachments.tradeId, Number(tradeId)))
      .all();
    return NextResponse.json({
      ok: true,
      attachments: rows.map((r) => ({ id: r.id, fileName: r.fileName, mime: r.mime, sizeBytes: r.sizeBytes, createdAt: r.createdAt })),
    });
  }

  if (id != null) {
    const row = db.select().from(tradeAttachments).where(eq(tradeAttachments.id, Number(id))).all()[0];
    if (!row) return NextResponse.json({ ok: false, message: "Not found" }, { status: 404 });
    try {
      // ?thumb=1: serve the browser-generated sidecar when one exists (new
      // uploads write it; P6 2026-08-11). Absent sidecar = fall back to the
      // original byte-for-byte — old attachments keep working unchanged.
      const wantThumb = url.searchParams.get("thumb") === "1";
      const thumbPath = filePathFor(`thumb-${row.storedName}`);
      const useThumb = wantThumb && fs.existsSync(thumbPath);
      const bytes = fs.readFileSync(useThumb ? thumbPath : filePathFor(row.storedName));
      // v4.9.0 W0 SE-02: a RESTORED row's mime is whatever the backup said
      // (restore applies no ALLOWED_MIME rule), so `text/html` or a forged
      // `image/svg+xml` served inline would run script on the app's origin.
      // Inline ONLY for the four upload types (never `image/*`); anything else
      // downloads as octet-stream. nosniff + a sandbox CSP on EVERY attachment
      // response cover a planted `thumb-*` (always served as image/jpeg).
      const mime = useThumb ? "image/jpeg" : row.mime;
      const inline = Object.hasOwn(ALLOWED_MIME, mime);
      return new NextResponse(new Uint8Array(bytes), {
        headers: {
          "Content-Type": inline ? mime : "application/octet-stream",
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${row.fileName.replace(/[^\w.\- ]/g, "_")}"`,
          "Cache-Control": "private, max-age=3600",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox; default-src 'none'",
        },
      });
    } catch {
      return NextResponse.json({ ok: false, message: "File missing on disk" }, { status: 404 });
    }
  }

  return NextResponse.json({ ok: false, message: "tradeId or id required" }, { status: 400 });
});

export const POST = tenantRoute(async function POST(req: Request) {
  const contentType = req.headers.get("content-type") ?? "";

  // delete action arrives as JSON
  if (contentType.includes("application/json")) {
    const body = await req.json().catch(() => null);
    if (body?.action === "delete") {
      const id = Number(body.id);
      const row = db.select().from(tradeAttachments).where(eq(tradeAttachments.id, id)).all()[0];
      if (!row) return NextResponse.json({ ok: false, message: "Not found" }, { status: 404 });
      db.delete(tradeAttachments).where(eq(tradeAttachments.id, id)).run();
      try {
        fs.unlinkSync(filePathFor(row.storedName));
      } catch {
        /* row removed; a missing file is fine */
      }
      try {
        fs.unlinkSync(filePathFor(`thumb-${row.storedName}`));
      } catch {
        /* older uploads have no sidecar */
      }
      recordAudit({
        entity: "trade",
        entityId: row.tradeId,
        action: "update",
        summary: `Attachment removed: ${row.fileName}`,
        before: { attachmentId: row.id, fileName: row.fileName },
        after: null,
      });
      return NextResponse.json({ ok: true, message: "Attachment deleted." });
    }
    return NextResponse.json({ ok: false, message: "Unknown action" }, { status: 400 });
  }

  // upload arrives as multipart form-data
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ ok: false, message: "Bad form data" }, { status: 400 });
  const tradeId = Number(form.get("tradeId"));
  const file = form.get("file");
  if (!Number.isFinite(tradeId) || !(file instanceof File)) {
    return NextResponse.json({ ok: false, message: "tradeId and file are required" }, { status: 400 });
  }
  const trade = db.select({ id: trades.id }).from(trades).where(eq(trades.id, tradeId)).all()[0];
  if (!trade) return NextResponse.json({ ok: false, message: "No such trade" }, { status: 404 });

  const ext = ALLOWED_MIME[file.type];
  if (!ext) return NextResponse.json({ ok: false, message: "Images only (PNG/JPG/WebP/GIF)." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ ok: false, message: "Max 8 MB per image." }, { status: 400 });

  const storedName = `${crypto.randomBytes(16).toString("hex")}${ext}`;
  fs.mkdirSync(tenantDirs().attachments, { recursive: true });
  fs.writeFileSync(filePathFor(storedName), Buffer.from(await file.arrayBuffer()));

  // Optional strip thumbnail, generated client-side (canvas). A sidecar by
  // NAMING CONVENTION — no schema change: `thumb-<storedName>`. An orphaned
  // sidecar is invisible and reclaimable (invariant 10). Capped well under the
  // original limit — a "thumbnail" larger than that is not one, and gets
  // dropped.
  //
  // ⚠ Because it has no row, anything that walks `trade_attachments` will miss
  // it. This comment used to claim "Backup copies the directory wholesale, so
  // sidecars ride along" — it does not, and did not: dumpDatabase is row-driven
  // and restore rebuilds the directory from the envelope, so every thumbnail
  // was destroyed by any attachment-carrying restore. lib/backup.ts now
  // envelopes `thumb-<storedName>` explicitly, and
  // tests/load/a4-backup-attachments.load.ts fails if that stops happening.
  // Add a second sidecar convention and you must teach both places about it.
  const thumb = form.get("thumb");
  if (thumb instanceof File && thumb.type === "image/jpeg" && thumb.size > 0 && thumb.size < 512 * 1024) {
    fs.writeFileSync(filePathFor(`thumb-${storedName}`), Buffer.from(await thumb.arrayBuffer()));
  }

  const inserted = db
    .insert(tradeAttachments)
    .values({ tradeId, fileName: file.name || `chart${ext}`, storedName, mime: file.type, sizeBytes: file.size })
    .run();
  recordAudit({
    entity: "trade",
    entityId: tradeId,
    action: "update",
    summary: `Attachment added: ${file.name}`,
    before: null,
    after: { fileName: file.name, sizeBytes: file.size },
  });
  return NextResponse.json({ ok: true, message: "Attached.", id: Number(inserted.lastInsertRowid) });
});
