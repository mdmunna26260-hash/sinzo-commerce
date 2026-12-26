import { NextResponse } from "next/server";
import { requirePerm } from "@/lib/admin-guard";
import { rateLimit } from "@/lib/auth";
import { BACKUP_DIR, KEEP_DEFAULT, createBackup, humanSize, isPg, listBackups, pruneBackups, restoreBackup, sqlitePath } from "@/lib/backup";

export const dynamic = "force-dynamic";

/* Backup screen API. Admin → Backup was a dead link: lib/backup.ts (snapshot, prune,
   restore, path-safe download) and scripts/backup.js existed, but nothing was wired to
   them, so the menu item 404'd.
   Every action here is SUPER_ADMIN only: a backup file contains the whole customer
   database and a restore REPLACES the live one. */
async function superAdmin(req: Request) {
  const g = await requirePerm(null, req);
  if ("res" in g) return { res: g.res };
  if (g.user.role !== "SUPER_ADMIN") {
    return { res: NextResponse.json({ error: "Only a Super Admin can back up or restore the database" }, { status: 403 }) };
  }
  return { user: g.user };
}

function state() {
  const backups = listBackups().map((b) => ({ ...b, human: humanSize(b.size) }));
  const live = sqlitePath();
  return {
    backups,
    dir: BACKUP_DIR,
    keep: KEEP_DEFAULT,
    engine: isPg() ? "postgres" : "sqlite",
    // Serverless runtimes have an ephemeral filesystem: no lasting backup directory.
    ephemeral: !!process.env.VERCEL,
    liveFile: !isPg() && live ? live.replace(/^.*[\\/]/, "") : null,
    configured: isPg() ? "pg_dump" : !!live,
  };
}

export async function GET(req: Request) {
  const auth = await superAdmin(req);
  if ("res" in auth) return auth.res;
  return NextResponse.json(state());
}

export async function POST(req: Request) {
  const auth = await superAdmin(req);
  if ("res" in auth) return auth.res;
  const user = auth.user!;
  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || "");
  // snapshot / restore are heavyweight (VACUUM INTO, pg_dump, file copy) — never loop them
  if (!rateLimit(`backup:${user.id}`, 6, 5 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many backup actions — wait a few minutes." }, { status: 429 });
  }
  if (action === "create") {
    const r = await createBackup();
    if (!r.ok) return NextResponse.json({ ...r, ...state() }, { status: 500 });
    const pruned = await pruneBackups(KEEP_DEFAULT);
    return NextResponse.json({ ...r, pruned, ...state() });
  }
  if (action === "restore") {
    const r = await restoreBackup(String(body?.name || ""), String(body?.confirm || ""));
    return NextResponse.json({ ...r, ...state() }, { status: r.ok ? 200 : 400 });
  }
  if (action === "prune") {
    const keepRaw = Number(body?.keep);
    const keep = Number.isFinite(keepRaw) && keepRaw >= 1 && keepRaw <= 365 ? Math.floor(keepRaw) : KEEP_DEFAULT;
    const pruned = await pruneBackups(keep);
    return NextResponse.json({ ok: true, pruned, ...state() });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
