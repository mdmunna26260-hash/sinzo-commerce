import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { requirePerm } from "@/lib/admin-guard";
import { resolveBackup } from "@/lib/backup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/* Download one snapshot. resolveBackup() rejects traversal and only returns files that
   really sit inside BACKUP_DIR with a known extension, so a crafted ?name can never read
   an arbitrary file. SUPER_ADMIN only — a dump is every customer's PII. */
export async function GET(req: Request) {
  const g = await requirePerm(null, req);
  if ("res" in g) return g.res;
  if (g.user.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const name = new URL(req.url).searchParams.get("name") || "";
  const file = resolveBackup(name);
  if (!file) return NextResponse.json({ error: "Backup not found" }, { status: 404 });
  let stat: fs.Stats;
  try { stat = fs.statSync(file); } catch { return NextResponse.json({ error: "Backup not found" }, { status: 404 }); }
  if (!stat.isFile() || stat.size === 0) return NextResponse.json({ error: "Backup is empty" }, { status: 409 });
  /* Node stream → web stream: a Response body must be a web ReadableStream. The file is
     handed over as-is (no buffer in memory), so a 200 MB dump cannot blow up the function. */
  const body = Readable.toWeb(fs.createReadStream(file)) as unknown as ReadableStream;
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(stat.size),
      // no-store: a snapshot must never be cached by a proxy or the browser
      "Content-Disposition": `attachment; filename="${path.basename(file).replace(/"/g, "")}"`,
      "Cache-Control": "no-store",
    },
  });
}
