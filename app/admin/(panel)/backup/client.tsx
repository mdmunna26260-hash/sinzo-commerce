"use client";
import { useState } from "react";
import { FmtDate } from "@/components/dates";
import { afetch, withToken } from "@/lib/afetch";

type Backup = { name: string; size: number; human: string; at: string; engine: string };
type State = { backups: Backup[]; dir: string; keep: number; engine: string; ephemeral: boolean; liveFile: string | null };

export default function BackupClient({ state: initial, superAdmin }: { state: State; superAdmin: boolean }) {
  const [state, setState] = useState<State>(initial);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [restoreTarget, setRestoreTarget] = useState("");
  const [typed, setTyped] = useState("");

  const post = async (body: any, busyKey: string, okText: string) => {
    setBusy(busyKey); setMsg(null);
    try {
      const r = await afetch("/api/admin/backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (j.backups) setState(j);
      setMsg(r.ok ? { text: okText + (j.pruned ? ` (${j.pruned} old snapshot(s) pruned)` : ""), ok: true } : { text: j.error || "Failed", ok: false });
      if (r.ok) { setConfirmName(""); setRestoreTarget(""); setTyped(""); }
    } catch { setMsg({ text: "Network error", ok: false }); }
    setBusy("");
  };

  if (!superAdmin) {
    return (
      <div className="acard">
        <div className="acard-h"><h3>Backup</h3></div>
        <div className="acard-b" style={{ fontSize: 13.5 }}>
          Database snapshots can contain every customer record and a restore replaces the live
          database, so this screen is limited to <b>Super Admin</b>. Ask a Super Admin to run it,
          or use <code>npm run backup</code> from the server.
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="admin-top"><h1>Backup</h1></div>
      {msg && <div className={"noti " + (msg.ok ? "ok" : "err")}>{msg.text}</div>}

      <div className="acard" style={{ marginBottom: 16 }}>
        <div className="acard-h"><h3>Snapshots</h3>
          <button className="abtn primary" disabled={!!busy} onClick={() => post({ action: "create" }, "create", "Snapshot created ✓")} aria-busy={busy === "create" || undefined}>
            {busy === "create" ? "Creating…" : "Back up now"}
          </button>
        </div>
        <div className="acard-b" style={{ fontSize: 13, lineHeight: 1.6 }}>
          <div style={{ marginBottom: 8 }}>
            Engine: <b>{state.engine}</b> · folder <code>{state.dir}</code> · keeping the newest <b>{state.keep}</b>
            {state.liveFile ? <> · live file <code>{state.liveFile}</code></> : null}
          </div>
          {state.engine === "sqlite" && <div style={{ color: "var(--muted)", marginBottom: 8 }}>SQLite snapshots are taken with <code>VACUUM INTO</code>, so the shop can keep selling while the copy is written.</div>}
          {state.engine === "postgres" && <div style={{ color: "var(--muted)", marginBottom: 8 }}>Postgres snapshots use <code>pg_dump --format=custom</code>. Restore is not offered here — run <code>pg_restore</code> on the server (the button below explains the exact command).</div>}
          {state.ephemeral && (
            <div className="noti" style={{ margin: "8px 0", fontSize: 12.5 }}>
              This deployment runs on Vercel: its filesystem is ephemeral, so snapshots written here
              disappear with the instance. Run backups on the VPS (cron: <code>npm run backup</code>) and
              use this screen from the server, or copy the dump off-box.
            </div>
          )}
          {state.backups.length === 0 ? (
            <div className="empty" style={{ padding: "28px 10px" }}>
              <p>No snapshots yet.</p>
              <p style={{ color: "var(--muted)", fontSize: 12.5 }}>Take one now, or schedule <code>npm run backup</code> on the server.</p>
            </div>
          ) : (
            <div className="tbl-scroll">
              <table className="tbl">
                <thead><tr><th>File</th><th>Size</th><th>Created</th><th>Engine</th><th></th></tr></thead>
                <tbody>
                  {state.backups.map((b) => (
                    <tr key={b.name}>
                      <td style={{ wordBreak: "break-all" }}>{b.name}</td>
                      <td>{b.human}</td>
                      <td style={{ fontSize: 12 }}><FmtDate iso={b.at} mode="datetime" /></td>
                      <td style={{ fontSize: 12 }}>{b.engine}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <a className="abtn" href={withToken("/api/admin/backup/download?name=" + encodeURIComponent(b.name))}>Download</a>{" "}
                        <button className="abtn" onClick={() => { setRestoreTarget(b.name); setTyped(""); setConfirmName(""); }}>Restore</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {state.backups.length > 0 && (
        <div className="acard" style={{ marginBottom: 16 }}>
          <div className="acard-h"><h3>Prune old snapshots</h3></div>
          <div className="acard-b" style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
            <div className="af"><label htmlFor="keep">Keep newest</label>
              <input id="keep" type="number" min={1} max={365} value={confirmName || state.keep}
                onChange={(e) => setConfirmName(e.target.value)} style={{ maxWidth: 120 }} />
            </div>
            <button className="abtn" disabled={!!busy} onClick={() => post({ action: "prune", keep: Number(confirmName || state.keep) }, "prune", "Pruned ✓")}>Prune</button>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Safety copies (<code>.pre-restore-*</code>) are never pruned.</span>
          </div>
        </div>
      )}

      {restoreTarget && (
        <div className="acard" style={{ borderColor: "#b3392f" }}>
          <div className="acard-h"><h3>Restore {restoreTarget}</h3></div>
          <div className="acard-b" style={{ fontSize: 13, lineHeight: 1.6 }}>
            <p style={{ marginTop: 0 }}>
              This <b>replaces the live database</b> with the snapshot. The current file is parked first as
              <code> .pre-restore-&lt;timestamp&gt;</code>, so it stays reversible, but anything written after the
              snapshot is gone. Type <b>RESTORE</b> to confirm.
            </p>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="RESTORE" aria-label="Type RESTORE to confirm" style={{ maxWidth: 180 }} />
              <button className="abtn primary" disabled={!!busy || typed.trim().toUpperCase() !== "RESTORE"}
                onClick={() => post({ action: "restore", name: restoreTarget, confirm: typed }, "restore", "Database restored ✓ — reload the panel")}>
                {busy === "restore" ? "Restoring…" : "Restore database"}
              </button>
              <button className="abtn" onClick={() => { setRestoreTarget(""); setTyped(""); }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      <div className="acard">
        <div className="acard-h"><h3>Schedule it (recommended)</h3></div>
        <div className="acard-b" style={{ fontSize: 13, lineHeight: 1.65 }}>
          A backup nobody schedules is a backup that does not exist. On the VPS:
          <pre style={{ background: "var(--line)", padding: 10, borderRadius: 6, overflowX: "auto", fontSize: 12 }}>{`0 3 * * *  cd /var/www/sinzo && /usr/bin/npm run backup >> /var/log/sinzo-backup.log 2>&1`}</pre>
          Then copy <code>{state.dir}</code> off the box (object storage / another host). Every run and failure
          also lands in Admin → Logs (<code>BACKUP</code>).
        </div>
      </div>
    </>
  );
}
