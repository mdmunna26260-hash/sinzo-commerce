"use client";
import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { afetch, copyText } from "@/lib/afetch";
import { refreshAbandonedCount } from "@/components/admin/abandoned-count";

const money = (n: number) => "৳" + Math.round(n).toLocaleString("en-IN");
const STATUS_PILL: Record<string, string> = { OPEN: "PENDING", RECOVERED: "SHIPPED", CONVERTED: "DELIVERED" };

export default function MarketingClient({ abandoned, totalAbandoned, page, pageSize, sources, recCouponInit, recSettings }: any) {
  const router = useRouter();
  const [items, setItems] = useState(abandoned);
  useEffect(() => { setItems(abandoned); }, [abandoned]);
  // Refresh the displayed queue as well as the navigation badge while this page is open.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== "hidden") router.refresh(); };
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(interval); window.removeEventListener("focus", refresh); };
  }, [router]);
  const refreshQueue = () => { refreshAbandonedCount(); router.refresh(); };
  const goPage = (next: number) => {
    const params = new URLSearchParams(window.location.search);
    if (next === 1) params.delete("page"); else params.set("page", String(next));
    router.push("/admin/marketing" + (params.size ? "?" + params.toString() : ""));
  };
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);

  // ---- abandoned recovery ----
  const [recCoupon, setRecCoupon] = useState(recCouponInit || "");
  const [recAuto, setRecAuto] = useState(recSettings?.recoveryAutoEnabled === true);
  const [recBusy, setRecBusy] = useState(false);
  const [recMsg, setRecMsg] = useState("");
  const saveRecCoupon = async () => {
    setRecBusy(true);
    try {
      const r = await afetch("/api/admin/abandoned-recover/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: { recoveryCoupon: recCoupon.trim(), recoveryAutoEnabled: recAuto } }) });
      const result = await r.json(); setRecMsg(r.ok ? "Recovery settings saved ✓" : result.error || "Failed");
    } catch { setRecMsg("Network error — try again"); } finally { setRecBusy(false); }
  };
  const runRecovery = async () => {
    if (!confirm("Run recovery now? 45-minute inactive, valid-email carts only. One automatic send attempt; check provider logs before retrying failures.")) return;
    setRecBusy(true); setRecMsg("Running…");
    try {
      const r = await afetch("/api/admin/abandoned-recover", { method: "POST" });
      const result = await r.json();
      setRecMsg(r.ok ? `Sent: ${result.sent} · skipped: ${result.skipped} · failed: ${result.failed}` : result.error || "Failed");
      if (r.ok) router.refresh();
    } catch { setRecMsg("Network error. Check reminder status/provider logs before retrying."); } finally { setRecBusy(false); }
  };


  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 2600); };

  const copyPhone = async (e: React.MouseEvent, phone?: string | null) => {
    e.stopPropagation();
    if (!phone) { flash("Ei checkout-e phone nai"); return; }
    const ok = await copyText(phone);
    flash(ok ? "📋 " + phone + " copied ✓" : "Copy failed");
  };

  const markRecovered = async (a: any, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm("Mark this checkout as recovered and remove it from the follow-up list? This does not create an order.")) return;
    setBusy(true);
    try {
      const r = await afetch("/api/admin/abandoned/" + a.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "RECOVERED" }) });
      if (r.ok) {
        setItems((xs: any[]) => xs.filter((x) => x.id !== a.id));
        refreshQueue();
        flash("✓ Marked as RECOVERED" + (a.phone ? " — phone: " + a.phone : ""));
      } else flash("Could not update checkout. Please refresh and try again.");
    } catch { flash("Network error — please try again."); } finally { setBusy(false); }
  };

  const copyRecovery = async (a: any, e: React.MouseEvent) => {
    e.stopPropagation(); setBusy(true);
    try {
      const r = await afetch(`/api/admin/abandoned/${a.id}/link`, { method: "POST" });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || "Could not create recovery link");
      flash(await copyText(result.url) ? "Private recovery link copied — share only with this customer" : "Could not copy link");
    } catch (e: any) { flash(e.message || "Failed"); } finally { setBusy(false); }
  };
  const retryReminder = async (a: any, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm("Check SMTP/provider logs first. Confirm NO reminder was delivered. Retrying an uncertain delivery can send a duplicate.")) return;
    setBusy(true);
    try {
      const r = await afetch(`/api/admin/abandoned/${a.id}/retry`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmedProviderNotDelivered: true }) });
      const result = await r.json(); if (!r.ok) throw new Error(result.error || "Failed");
      setItems((rows: any[]) => rows.map(row => row.id === a.id ? { ...row, recoveryAttemptedAt: null, recoveryError: null } : row));
      flash("Reminder reset. Run a recovery pass after checking SMTP configuration."); router.refresh();
    } catch (e: any) { flash(e.message || "Failed"); } finally { setBusy(false); }
  };
  const takeToOrder = async (a: any, e: React.MouseEvent) => {
    e.stopPropagation(); setBusy(true);
    try {
      const preview = await afetch(`/api/admin/abandoned/${a.id}/convert?preview=1`, { method: "POST" });
      const quote = await preview.json(); if (!preview.ok) throw new Error(quote.error || "Cannot convert checkout");
      if (!confirm(`Create a real COD order using CURRENT product prices/stock? Total: ${money(quote.total)} · ${quote.area === "INSIDE_DHAKA" ? "Inside Dhaka" : "Outside Dhaka"}. Stock is deducted only at delivery.`)) return;
      const r = await afetch(`/api/admin/abandoned/${a.id}/convert`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedTotal: quote.total }) });
      const result = await r.json(); if (!r.ok) throw new Error(result.error || "Could not create order");
      setItems((rows: any[]) => rows.filter(row => row.id !== a.id));
      flash(`Order ${result.code} created · ${money(result.total)}`); refreshQueue();
    } catch (e: any) { flash(e.message || "Failed"); } finally { setBusy(false); }
  };

  const deleteRow = async (a: any, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm("Delete this abandoned checkout?")) return;
    setBusy(true);
    const r = await afetch("/api/admin/abandoned/" + a.id, { method: "DELETE" });
    if (r.ok) { setItems((xs: any[]) => xs.filter((x) => x.id !== a.id)); flash("Deleted"); refreshQueue(); }
    setBusy(false);
  };

  const deleteOld2wk = async () => {
    if (!confirm("2 week+ purano OPEN checkouts delete hobe. Confirm?")) return;
    setBusy(true);
    const r = await afetch("/api/admin/abandoned?olderThanDays=14", { method: "DELETE" });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      setItems((xs: any[]) => xs.filter((x) => {
        const age = Date.now() - new Date(x.updatedAt).getTime();
        return !(x.status === "OPEN" && age > 14 * 86400000);
      }));
      flash("✓ " + (j.deleted || 0) + " old checkouts deleted");
      refreshQueue();
    } else flash("Failed");
    setBusy(false);
  };

  return (
    <>
      <div className="admin-top">
        <div>
          <h1>Marketing &amp; Recovery</h1>
          <div className="who">Abandoned carts, order sources and recovery passes</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <a className="abtn" href="/admin/campaigns">Newsletter &amp; Push →</a>
        </div>
      </div>
      {msg && <div className="noti ok">{msg}</div>}
      <div className="kpis" style={{ gridTemplateColumns: "1fr" }}>
        <div className="kpi"><div className="k-label">Abandoned Checkouts</div><div className="k-val">{totalAbandoned}</div><div className="k-sub">Open checkouts with no saved activity for 45 minutes · count is per checkout, not per customer</div></div>
      </div>
      <div className="adm-cols" style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 16, alignItems: "start"  }}>
        <div className="acard">
          <div className="acard-h">
            <h3>Abandoned Checkouts</h3>
            <button className="abtn sm danger" onClick={deleteOld2wk} disabled={busy}>🗑 Delete 2wk+ old</button>
          </div>
          <p className="abandoned-explainer">No saved checkout activity for 45+ minutes. A customer may still be browsing or return; check for an order before contacting or converting.</p>
          <div className="tbl-scroll abandoned-table-wrap">
            <table className="tbl abandoned-table">
              <thead><tr><th>Last activity</th><th>Items</th><th>Value</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {items.length === 0 && <tr><td colSpan={5} style={{ color: "var(--muted)", padding: 30 }}>{page > 1 ? "No checkouts on this page. Go back to see the current list." : "No inactive open checkouts to follow up."}</td></tr>}
                {items.map((a: any) => (
                  <Fragment key={a.id}>
                  <tr key={a.id} className="abandoned-row" style={{ cursor: "pointer" }} onClick={() => setExpanded(expanded === a.id ? null : a.id)} title="Tap for details">
                    <td data-label="Last activity" style={{ fontSize: 12.5 }}>{new Date(a.updatedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}{a.recoveryEmailedAt ? <div style={{ color: "var(--ok)", fontSize: 10.5 }}>✉ SMTP accepted</div> : a.recoveryAttemptedAt ? <div style={{ color: "var(--danger)", fontSize: 10.5 }}>{a.recoveryError ? "⚠ reminder needs review" : "Sending / delivery uncertain"}</div> : null}</td>
                    <td data-label="Items" style={{ fontSize: 12.5 }}><button type="button" className="abandoned-expand" aria-expanded={expanded === a.id} onClick={(e) => { e.stopPropagation(); setExpanded(expanded === a.id ? null : a.id); }}>{a.cart.map((i: any) => i.title + " ×" + i.qty).join(", ").slice(0, 80) || "View checkout"} <span aria-hidden="true">{expanded === a.id ? "−" : "+"}</span></button></td>
                    <td data-label="Value"><b>{money(a.total)}</b></td>
                    <td data-label="Status"><span className={"pill " + (STATUS_PILL[a.status] || "PENDING")}>ABANDONED</span></td>
                    <td data-label="Actions" className="abandoned-actions">
                      {a.phone && <button className="abtn sm" title="Copy phone" onClick={(e) => copyPhone(e, a.phone)}>📋</button>}{" "}
                      {a.status === "OPEN" && (
                        <>
                          {!a.legacy && <button className="abtn sm" disabled={busy} onClick={(e) => copyRecovery(a, e)}>Copy recovery link</button>}
                          {(a.recoveryError || (a.recoveryAttemptedAt && !a.recoveryEmailedAt && Date.now() - new Date(a.recoveryAttemptedAt).getTime() > 300000)) && <button className="abtn sm" disabled={busy} onClick={(e) => retryReminder(a, e)}>Review / retry reminder</button>}
                          <button className="abtn sm primary" disabled={busy} onClick={(e) => markRecovered(a, e)}>Mark Recovered</button>
                          {a.phone && a.address && (
                            <button className="abtn sm" style={{ color: "var(--accent)", borderColor: "#d9c49a", fontWeight: 600 }} disabled={busy || a.legacy}
                              title="Validate current products, prices and delivery zone before conversion" onClick={(e) => takeToOrder(a, e)}>🛒 Take to Order</button>
                          )}
                        </>
                      )}{" "}
                      <button className="abtn sm danger" disabled={busy} onClick={(e) => deleteRow(a, e)}>✕</button>
                    </td>
                  </tr>
                  {expanded === a.id && (
                    <tr key={a.id + "-detail"} className="abandoned-details">
                      <td colSpan={5} className="ad-row" style={{ padding: 16 }}>
                        <div className="adm-grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18  }}>
                          <div>
                            <div style={{ fontSize: 10.5, letterSpacing: ".16em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 8 }}>🛒 Cart Items</div>
                            {a.legacy && <p style={{ color: "var(--danger)", fontSize: 12 }}>Older capture has no trusted SKU references. Ask the customer to rebuild checkout; it will not be auto-emailed.</p>}
                            {a.recoveryError && <p style={{ color: "var(--danger)", fontSize: 12 }}>{a.recoveryError}</p>}
                            {a.cart.map((i: any, k: number) => (
                              <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: "1px solid #f0f2f5", fontSize: 13 }}>
                                <span>{i.title} × {i.qty}</span>
                                <b>{money((i.price || 0) * (i.qty || 1))}</b>
                              </div>
                            ))}
                            <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0 0", fontWeight: 700 }}>
                              <span>Total</span><span>{money(a.total)}</span>
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: 10.5, letterSpacing: ".16em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 8 }}>👤 Customer</div>
                            {a.name || a.phone || a.address ? (
                              <div style={{ fontSize: 13.5, display: "grid", gap: 8 }}>
                                {a.name && <div><b>{a.name}</b></div>}
                                {a.email && <div style={{ fontSize: 12.5 }}>✉ {a.email}</div>}
                                {a.phone && (
                                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                    📞 <b>{a.phone}</b>
                                    <button className="abtn sm" onClick={(e) => copyPhone(e, a.phone)}>📋 Copy</button>
                                  </div>
                                )}
                                {a.address && (
                                  <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
                                    📍 <span>{a.address}</span>
                                    <button className="abtn sm" onClick={(e) => { e.stopPropagation(); copyText(a.address).then(() => flash("📍 Address copied ✓")); }}>📋 Copy</button>
                                  </div>
                                )}
                                {!a.phone && <div style={{ color: "var(--danger)", fontSize: 12.5 }}>⚠ Phone nai — call kora jabe na</div>}
                              </div>
                            ) : (
                              <div style={{ color: "var(--muted)", fontSize: 13 }}>Checkout form fill kore nai — shudhu cart items ase.</div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <div className="abandoned-pagination" aria-label="Abandoned checkout pages">
            <span>Page {page} · {totalAbandoned} checkout{totalAbandoned === 1 ? "" : "s"}</span>
            <div><button className="abtn sm" disabled={page <= 1} onClick={() => goPage(page - 1)}>Previous</button>{" "}
            <button className="abtn sm" disabled={page * pageSize >= totalAbandoned} onClick={() => goPage(page + 1)}>Next</button></div>
          </div>
        </div>
        <div>
          <div className="acard" style={{ marginBottom: 16 }}>
            <div className="acard-h"><h3>Order Sources</h3></div>
            <div className="tbl-scroll">
            <table className="tbl">
              <thead><tr><th>Source</th><th>Orders</th><th>Revenue</th></tr></thead>
              <tbody>
                {sources.sort((a: any, b: any) => b.revenue - a.revenue).map((s: any) => (
                  <tr key={s.source || "Direct"}><td>{s.source || "Direct"}</td><td>{s.orders}</td><td><b>{money(s.revenue)}</b></td></tr>
                ))}
                {sources.length === 0 && <tr><td colSpan={3} style={{ color: "var(--muted)", padding: 20 }}>No orders yet.</td></tr>}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      </div>

      {/* ---- Abandoned Cart Recovery ---- */}
      <div className="acard" style={{ marginTop: 16 }}>
        <div className="acard-h">
          <h3>Abandoned Cart Recovery (Email)</h3>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>45min+ purano · OPEN · email thakle 1ta recovery email</span>
        </div>
        <div className="adm-grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18, alignItems: "start"  }}>
          <div>
            <div className="field" style={{ marginBottom: 10 }}>
              <label>Recovery coupon code (optional — email e dekhabe, checkout e apply hobe)</label>
              <input value={recCoupon} onChange={(e) => setRecCoupon(e.target.value.toUpperCase())} placeholder="e.g. COMEBACK10" style={{ textTransform: "uppercase" }} />
            </div>
            <label style={{ display: "flex", gap: 8, fontSize: 13, margin: "12px 0" }}><input type="checkbox" checked={recAuto} onChange={(e) => setRecAuto(e.target.checked)} /> Enable automatic recovery (requires scheduler + SMTP)</label>
            <button className="abtn primary" onClick={saveRecCoupon} disabled={recBusy}>Save recovery settings</button>
            <p style={{ color: "var(--muted)", fontSize: 12, marginTop: 8 }}>Automation is off by default. Start the recovery worker or an authenticated cron job; never put CRON_SECRET in a URL.</p>
          </div>
          <div style={{ borderLeft: "1px solid #eee", paddingLeft: 18 }}>
            <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>
              Kivabe kaj kore: checkout form e customer name/phone/address fill kore chole gele abandoned hishebe save hoy.
              Recovery pass chalale 45min+ purano OPEN checkout gulo te ekta kore reminder email jay (cart items + total + coupon + resume link).
              Prottekta draft e 1ta automatic send attempt; recipient e 24h cooldown. Delivery uncertain hole provider logs check kore manual retry approval lagbe.
            </div>
            <button className="abtn primary" onClick={runRecovery} disabled={recBusy} aria-busy={recBusy || undefined}>
              {recBusy && <span className="spinner" aria-hidden="true" />}Run recovery pass now
            </button>
            {recMsg && <div style={{ marginTop: 10, fontSize: 13, color: recMsg.includes("✓") || recMsg.includes("Sent") ? "var(--ok)" : "var(--danger)" }}>{recMsg}</div>}
          </div>
        </div>
      </div>

      <div style={{ height: 40 }} />
    </>
  );
}
