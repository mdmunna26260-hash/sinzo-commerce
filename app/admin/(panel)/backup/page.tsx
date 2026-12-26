import { requireAdmin } from "@/lib/auth";
import { BACKUP_DIR, KEEP_DEFAULT, humanSize, isPg, listBackups, sqlitePath } from "@/lib/backup";
import BackupClient from "./client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Backup" };

/* Admin → Backup. This menu item pointed at a password-protected screen that was never
   shipped (the sidebar link 404'd), while lib/backup.ts and scripts/backup.js were fully
   written. The screen below is the missing piece: it lists snapshots, takes one, prunes
   old ones, downloads a copy and — with a typed confirmation — restores one. */
export default async function BackupPage(props: { searchParams: Promise<any> }) {
  const searchParams = await props.searchParams;
  const user = await requireAdmin(searchParams, "settings");
  const superAdmin = user.role === "SUPER_ADMIN";
  const live = sqlitePath();
  const state = {
    backups: superAdmin ? listBackups().map((b) => ({ ...b, human: humanSize(b.size) })) : [],
    dir: BACKUP_DIR,
    keep: KEEP_DEFAULT,
    engine: isPg() ? "postgres" : "sqlite",
    ephemeral: !!process.env.VERCEL,
    liveFile: !isPg() && live ? live.replace(/^.*[\\/]/, "") : null,
  };
  return <BackupClient state={state} superAdmin={superAdmin} />;
}
