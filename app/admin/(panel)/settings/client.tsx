"use client";
import { afetch, withToken } from "@/lib/afetch";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { mergeHomeSections } from "@/lib/home-sections";
import { SETTINGS_SECTIONS, SETTINGS_GROUP_LABELS, changedSettingsGroups } from "@/lib/settings-workflow";
import { maskAdminSettings } from "@/lib/settings-values";
import { MAX_HERO_SLIDES } from "@/lib/home-hero";
import type { CourierAccount } from "@/lib/courier-account";

const TABS = ["Store", "Theme", "Homepage Layout", "Shipping", "Policies", "Courier", "Checkout & Fraud", "Notifications", "SEO & Maintenance"];


function CourierTestBadge({ account = "primary" }: { account?: CourierAccount }) {
  const [state, setState] = useState<{ busy: boolean; msg: string; ok: boolean }>({ busy: false, msg: "", ok: false });
  const testLock = useRef(false);
  const test = async () => {
    if (testLock.current) return;
    setState({ busy: true, msg: "Steadfast API call…" , ok: false });
    testLock.current = true;
    try {
      const r = await afetch("/api/admin/courier/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account }) });
      const j = await r.json();
      if (r.ok && j.ok) setState({ busy: false, msg: "✓ " + (j.detail || "Connected"), ok: true });
      else if (j.configured === false) setState({ busy: false, msg: "⚠ " + (j.error || "Not configured"), ok: false });
      else setState({ busy: false, msg: "✗ " + (j.detail || j.error || "API unreachable"), ok: false });
    } catch { setState({ busy: false, msg: "Network error. Test was not confirmed; check the provider before retrying.", ok: false }); }
    finally { testLock.current = false; }
  };
  return (
    <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <button className="abtn" onClick={test} disabled={state.busy}>{state.busy ? "Testing…" : "Test Connection"}</button>
      {state.msg && <span style={{ fontSize: 12.5, color: state.ok ? "var(--ok)" : "var(--danger)" }}>{state.msg}</span>}
    </span>
  );
}

function TestNotifBtn() {
  const [state, setState] = useState<{ busy: boolean; msg: string; ok: boolean }>({ busy: false, msg: "", ok: false });
  const testLock = useRef(false);
  const test = async () => {
    if (testLock.current) return;
    setState({ busy: true, msg: "Sending…", ok: false });
    testLock.current = true;
    try {
      const r = await afetch("/api/admin/notifications/test", { method: "POST" });
      const j = await r.json();
      if (r.ok && j.ok) setState({ busy: false, msg: "✓ Telegram-e test pathano hoyeche — check korun!", ok: true });
      else if (j.configured === false) setState({ busy: false, msg: "⚠ " + (j.error || "Not configured"), ok: false });
      else setState({ busy: false, msg: "✗ Telegram rejected: " + (j.error || "unknown"), ok: false });
    } catch { setState({ busy: false, msg: "Network error. Test was not confirmed; check the provider before retrying.", ok: false }); }
    finally { testLock.current = false; }
  };
  return (
    <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>
      <button className="abtn" onClick={test} disabled={state.busy}>{state.busy ? "Sending…" : "Send Test"}</button>
      {state.msg && <span style={{ fontSize: 12.5, color: state.ok ? "var(--ok)" : "var(--danger)" }}>{state.msg}</span>}
    </span>
  );
}

/* SMTP test: sends ONE real email through the SAVED settings (verify → send) and says which
   stage failed. Without this the only way to know whether Gmail works was to place a test
   order and wait for a mail that might never come. */
function TestEmailBtn({ fallback }: { fallback: string }) {
  const [to, setTo] = useState("");
  const [state, setState] = useState<{ busy: boolean; msg: string; ok: boolean }>({ busy: false, msg: "", ok: false });
  const lock = useRef(false);
  const test = async () => {
    if (lock.current) return;
    const address = (to.trim() || fallback || "").trim();
    if (!address) { setState({ busy: false, msg: "Kothay pathabo? Email address din.", ok: false }); return; }
    setState({ busy: true, msg: "SMTP login verify hocche…", ok: false });
    lock.current = true;
    try {
      const r = await afetch("/api/admin/notifications/test-mail", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: address }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.ok) setState({ busy: false, msg: "✓ Sent to " + (j.to || address) + " — inbox ar spam duitai check korun", ok: true });
      else if (j.transport === false || j.configured === false) setState({ busy: false, msg: "⚠ " + (j.error || "SMTP configure kora nei"), ok: false });
      else if (j.stage === "verify") setState({ busy: false, msg: "✗ SMTP login fail (host/port/app password): " + (j.error || ""), ok: false });
      else setState({ busy: false, msg: "✗ Send fail: " + (j.error || "unknown"), ok: false });
    } catch { setState({ busy: false, msg: "Network error — test confirm hoy ni.", ok: false }); }
    finally { lock.current = false; }
  };
  return (
    <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <input value={to} onChange={(e) => setTo(e.target.value)} placeholder={fallback || "you@gmail.com"}
        autoCapitalize="none" style={{ maxWidth: 240 }} aria-label="Test email recipient" />
      <button type="button" className="abtn" onClick={test} disabled={state.busy}>{state.busy ? "Sending…" : "Send test email"}</button>
      {state.msg && <span style={{ fontSize: 12.5, color: state.ok ? "var(--ok)" : "var(--danger)" }}>{state.msg}</span>}
    </span>
  );
}

function TestSmsBtn() {
  const [state, setState] = useState<{ busy: boolean; msg: string; ok: boolean }>({ busy: false, msg: "", ok: false });
  const [phone, setPhone] = useState("");
  const testLock = useRef(false);
  const test = async () => {
    if (testLock.current) return;
    const to = phone.trim() || prompt("Test SMS kothay pathabo? Number din (01XXXXXXXXX):") || "";
    if (!to || !confirm("Send a test SMS to " + to + " using saved settings? SMS charges may apply.")) return;
    setState({ busy: true, msg: "Sending…", ok: false });
    testLock.current = true;
    try {
      const r = await afetch("/api/admin/sms", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: to, message: "Sinzo test SMS — gateway thik moto kaj korche ✓" }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.ok) setState({ busy: false, msg: "✓ Sent to " + j.to, ok: true });
      else setState({ busy: false, msg: "✗ " + (j.error || "Send failed"), ok: false });
    } catch { setState({ busy: false, msg: "Network error. Test was not confirmed; check the provider before retrying.", ok: false }); }
    finally { testLock.current = false; }
  };
  return (
    <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01XXXXXXXXX (test number)" style={{ width: 190, padding: "8px 10px", border: "1px solid #d0d5dd", borderRadius: 5 }} autoCapitalize="none" inputMode="tel" />
      <button className="abtn" onClick={test} disabled={state.busy}>{state.busy ? "Sending…" : "Send test SMS"}</button>
      {state.msg && <span style={{ fontSize: 12.5, color: state.ok ? "var(--ok)" : "var(--danger)" }}>{state.msg}</span>}
    </span>
  );
}

const SECTION_LABELS: Record<string, string> = {
  hero: "Hero Carousel", values: "Value Props (COD / delivery / returns)", quicklinks: "Category & Section Quick Links",
  featured: "Featured Collection", "featured-pants": "Created for you (Pants)", categories: "Shop by Category", discounts: "Discount Products (automatic)",
  promo: "Promo Banner", bestsellers: "Best Sellers", limited: "Limited Availability (live stock)",
  recently: "Recently Viewed (personalised)", testimonials: "Reviews",
};
/* Product slides for the hero carousel when no manual slide is saved:
   admin picks products here (order = slide order); storefront builds one hero
   slide per picked product ("View piece" → that product's page). */
function HeroProductsPicker({ homepage, products, onChange }: { homepage: any; products: { id: number; title: string }[]; onChange: (ids: number[]) => void }) {
  const [q, setQ] = useState("");
  const ids: number[] = Array.isArray(homepage?.heroProductIds) ? homepage.heroProductIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const picked = ids.map((id) => byId.get(id)).filter(Boolean) as { id: number; title: string }[];
  const filtered = products.filter((p) => !q || p.title.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: number) => onChange(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  return (
    <div style={{ marginTop: 18, borderTop: "1px solid #e4e7ec", paddingTop: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <b style={{ fontSize: 13.5 }}>Hero product slides</b>
        <input placeholder="🔍 Search products…" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: "1px solid #d0d5dd", padding: "7px 10px", borderRadius: 5, fontSize: 13, width: 200 }} />
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0 10px" }}>
        Pick products to feature as hero slides (click order = slide order, max 4 slides shown). Used only when no custom hero slide is saved above. Every slide shows the same buttons: <b>Shop All Products</b> + <b>View piece</b>.
      </div>
      {picked.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {picked.map((p, i) => (
            <button key={p.id} className="abtn sm" title="Click to remove" onClick={() => onChange(ids.filter((x) => x !== p.id))}>
              {i + 1}. {p.title} ✕
            </button>
          ))}
        </div>
      )}
      <div style={{ maxHeight: 260, overflowY: "auto", border: "1px solid #e8e6e1", borderRadius: 6 }}>
        {filtered.map((p) => {
          const on = ids.includes(p.id);
          return (
            <label key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", borderBottom: "1px solid #f0f2f5", cursor: "pointer", background: on ? "#f6f9f4" : "#fff" }}>
              <input type="checkbox" checked={on} onChange={() => toggle(p.id)} style={{ width: 16, height: 16 }} />
              <span style={{ fontSize: 13.5 }}>{p.title}</span>
              {on && <span className="pill DELIVERED" style={{ marginLeft: "auto" }}>#{ids.indexOf(p.id) + 1}</span>}
            </label>
          );
        })}
        {filtered.length === 0 && <div style={{ padding: 14, color: "var(--muted)", fontSize: 13 }}>No product matches “{q}”.</div>}
      </div>
    </div>
  );
}

function HomepageLayoutTab({ groups, save, busy, onChange, collections = [], products = [] }: any) {
  const secs = mergeHomeSections(groups.homeSections);
  const setSecs = onChange;
  const [drag, setDrag] = useState<number | null>(null);
  const move = (i: number, j: number) => {
    if (j < 0 || j >= secs.length) return;
    const next = [...secs];
    [next[i], next[j]] = [next[j], next[i]];
    setSecs(next);
  };
  return (
    <div className="acard">
      <div className="acard-h"><h3>Homepage Sections — order &amp; visibility</h3>
        <button className="abtn primary" onClick={() => save("homeSections", secs)} disabled={busy}>Save Layout</button>
      </div>
      <div style={{ padding: 14, fontSize: 12.5, color: "var(--muted)" }}>⠿ drag kore section reorder korun — homepage thik ei order-e dekhabe. Checkbox off = section hide.</div>
      <div className="tbl-scroll">
      <table className="tbl">
        <tbody>
          {secs.map((s, i) => (
            <tr key={s.id}
              draggable
              onDragStart={() => setDrag(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (drag != null) { const next = [...secs]; const [m] = next.splice(drag, 1); next.splice(i, 0, m); setSecs(next); setDrag(null); } }}
              style={{ cursor: "grab", opacity: drag === i ? 0.5 : 1 }}
            >
              <td style={{ width: 60 }}><span style={{ fontSize: 16, color: "var(--muted)" }}>⠿</span></td>
              <td style={{ width: 60, fontSize: 12, color: "var(--muted)" }}>{i + 1}</td>
              <td><b>{SECTION_LABELS[s.id] || s.id}</b></td>
              <td style={{ width: 120 }}>
                <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" checked={!!s.enabled} onChange={(e) => { const next = [...secs]; next[i] = { ...s, enabled: e.target.checked }; setSecs(next); }} /> Show
                </label>
              </td>
              <td style={{ width: 120, whiteSpace: "nowrap" }}>
                <button className="abtn sm" style={{ padding: "1px 8px", marginRight: 4 }} onClick={() => move(i, i - 1)} disabled={i === 0}>↑</button>
                <button className="abtn sm" style={{ padding: "1px 8px" }} onClick={() => move(i, i + 1)} disabled={i === secs.length - 1}>↓</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function HeroSlidesEditor({ homepage, onChange, onUpload, busy }: {
  homepage: any;
  onChange: (slides: any[]) => void;
  onUpload: (file: File, index: number, key: "image" | "mobileImage") => void;
  busy: boolean;
}) {
  const slides = Array.isArray(homepage?.heroSlides) ? homepage.heroSlides.slice(0, MAX_HERO_SLIDES) : [];
  const update = (index: number, patch: Record<string, unknown>) => onChange(slides.map((slide: any, i: number) => i === index ? { ...slide, ...patch } : slide));
  const move = (index: number, direction: number) => {
    const target = index + direction;
    if (target < 0 || target >= slides.length) return;
    const next = [...slides];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  const add = () => {
    if (slides.length >= MAX_HERO_SLIDES) return;
    const fromLegacy = slides.length === 0 && homepage?.heroImage;
    onChange([...slides, {
      id: `slide-${Date.now()}`,
      enabled: true,
      eyebrow: fromLegacy ? (homepage.heroEyebrow || "New season · SINZO") : "",
      title: fromLegacy ? (homepage.heroTitle || "") : "",
      subtitle: fromLegacy ? (homepage.heroSubtitle || "") : "",
      cta: fromLegacy ? (homepage.heroCta || "Shop now") : "Shop now",
      href: fromLegacy ? (homepage.heroHref || "/products") : "/products",
      image: fromLegacy ? homepage.heroImage : "",
      mobileImage: fromLegacy ? (homepage.heroMobileImage || "") : "",
    }]);
  };
  const imageEditor = (slide: any, index: number, key: "image" | "mobileImage", label: string) => (
    <div className="af full">
      <label>{label}</label>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {slide[key] && <img src={slide[key]} alt="" style={{ width: key === "mobileImage" ? 48 : 72, height: 62, objectFit: "cover", borderRadius: 4, border: "1px solid #ddd" }} />}
        <input value={slide[key] || ""} onChange={(event) => update(index, { [key]: event.target.value })} placeholder="/uploads/…" style={{ flex: 1, minWidth: 210 }} />
        <label className="abtn" style={{ cursor: "pointer" }}>
          ⬆ Upload
          <input type="file" accept="image/*" hidden disabled={busy} onChange={(event) => { if (event.target.files?.[0]) onUpload(event.target.files[0], index, key); event.target.value = ""; }} />
        </label>
      </div>
    </div>
  );

  return (
    <div className="hero-slides-admin">
      <div className="cfg-note" style={{ marginBottom: 14 }}>
        Up to {MAX_HERO_SLIDES} slides · 6-second autoplay · swipe, arrows and dots included. Desktop image required; mobile image optional. If this list is empty, the current hero and featured catalogue create an automatic carousel.
      </div>
      {slides.map((slide: any, index: number) => (
        <div className="acard" key={slide.id || index} style={{ marginBottom: 12, boxShadow: "none" }}>
          <div className="acard-h" style={{ gap: 8 }}>
            <h3 style={{ fontSize: 14 }}>Slide {index + 1}{slide.title ? ` — ${slide.title}` : ""}</h3>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              <button className="abtn sm" type="button" onClick={() => move(index, -1)} disabled={index === 0}>↑</button>
              <button className="abtn sm" type="button" onClick={() => move(index, 1)} disabled={index === slides.length - 1}>↓</button>
              <button className="abtn sm danger" type="button" onClick={() => onChange(slides.filter((_: any, i: number) => i !== index))}>Remove</button>
            </div>
          </div>
          <div className="acard-b form-grid">
            <div className="af full"><label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={slide.enabled !== false} onChange={(event) => update(index, { enabled: event.target.checked })} /> Show this slide</label></div>
            <div className="af"><label>Eyebrow</label><input value={slide.eyebrow || ""} maxLength={80} onChange={(event) => update(index, { eyebrow: event.target.value })} placeholder="New season · SINZO" /></div>
            <div className="af"><label>Button text</label><input value={slide.cta || ""} maxLength={50} onChange={(event) => update(index, { cta: event.target.value })} placeholder="Shop now" /></div>
            <div className="af full"><label>Headline</label><textarea rows={2} value={slide.title || ""} maxLength={160} onChange={(event) => update(index, { title: event.target.value })} /></div>
            <div className="af full"><label>Subtitle</label><textarea rows={2} value={slide.subtitle || ""} maxLength={280} onChange={(event) => update(index, { subtitle: event.target.value })} /></div>
            <div className="af full"><label>Internal button link</label><input value={slide.href || ""} maxLength={500} onChange={(event) => update(index, { href: event.target.value })} placeholder="/products or /collections/new-arrivals" /></div>
            <div className="af"><label>2nd button text</label><input value={slide.cta2 || ""} maxLength={50} onChange={(event) => update(index, { cta2: event.target.value })} placeholder="View piece" /></div>
            <div className="af"><label>2nd button link</label><input value={slide.href2 || ""} maxLength={500} onChange={(event) => update(index, { href2: event.target.value })} placeholder="same as button link" /></div>
            {imageEditor(slide, index, "image", "Desktop image (required)")}
            {imageEditor(slide, index, "mobileImage", "Mobile image (optional portrait crop)")}
          </div>
        </div>
      ))}
      <button className="abtn" type="button" onClick={add} disabled={busy || slides.length >= MAX_HERO_SLIDES}>+ Add hero slide</button>
      {!slides.length && homepage?.heroImage && <span style={{ marginLeft: 10, color: "var(--muted)", fontSize: 12 }}>First click imports your current hero; add more slides after it.</span>}
    </div>
  );
}

/* Stable component identities keep typing focus on every keystroke. */
function SettingsField({ k, label, type = "text", group, groups, onChange }: any) {
  const id = "setting-" + group + "-" + k;
  return <div className="af"><label htmlFor={id}>{label}</label><input id={id} type={type} value={groups[group]?.[k] ?? ""} onChange={e => onChange((current: any) => ({ ...current, [group]: { ...current[group], [k]: e.target.value } }))} /></div>;
}
function SettingsImageField({ k, label, group, groups, onChange, onUpload }: any) {
  const id = "setting-" + group + "-" + k;
  return <div className="af full"><label htmlFor={id}>{label}</label><div className="settings-image-field">
    {groups[group]?.[k] && <img src={groups[group][k]} alt="Current image" width="56" height="70" />}
    <input id={id} value={groups[group]?.[k] ?? ""} onChange={e => onChange((current: any) => ({ ...current, [group]: { ...current[group], [k]: e.target.value } }))} placeholder="/uploads/..." />
    <label className="abtn">Upload<input type="file" accept="image/*" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void onUpload(file, group, k); e.target.value = ""; }} /></label>
  </div></div>;
}

export default function SettingsClient({ groups, user, userCount, hasCourier, collections = [], products = [] }: any) {
  const router = useRouter();
  const [tab, setTab] = useState("Store");
  const [g, setG] = useState<any>(groups);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<any>(() => JSON.parse(JSON.stringify(groups)));
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const mutation = useRef(false);
  const pageRef = useRef<HTMLElement>(null);
  const changed = changedSettingsGroups(g, saved);
  const currentGroups = SETTINGS_SECTIONS[tab] || [];
  const begin = () => { if (mutation.current) return false; mutation.current = true; setBusy(true); return true; };
  const finish = () => { mutation.current = false; setBusy(false); };
  useEffect(() => {
    if (!changed.length && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const navigate = (event: MouseEvent) => {
      const link = (event.target as Element)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.hasAttribute("download") || link.getAttribute("href")?.startsWith("#")) return;
      if (!confirm("Leave Settings with unsaved changes or an operation in progress?")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", warn); document.addEventListener("click", navigate, true);
    return () => { window.removeEventListener("beforeunload", warn); document.removeEventListener("click", navigate, true); };
  }, [changed.length, busy]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const fit = () => {
      const offset = Math.max(0, innerHeight - (viewport?.height || innerHeight) - (viewport?.offsetTop || 0));
      pageRef.current?.style.setProperty("--settings-keyboard-offset", offset + "px");
      pageRef.current?.classList.toggle("settings-keyboard-open", offset > 100);
    };
    fit(); viewport?.addEventListener("resize", fit); viewport?.addEventListener("scroll", fit);
    return () => { viewport?.removeEventListener("resize", fit); viewport?.removeEventListener("scroll", fit); };
  }, []);
  const [msg, setMsg] = useState("");
  const [bl, setBl] = useState({ type: "PHONE", value: "" });

  const save = async (group: string, value: any) => {
    if (mutation.current) return;
    const label = SETTINGS_GROUP_LABELS[group] || group;
    if (["shipping", "checkout", "maintenance", "courier", "fraud", "spinWheel"].includes(group) && !confirm("Save " + label + " settings? These changes affect the live store.")) return;
    if (!begin()) return;
    const snapshot = JSON.parse(JSON.stringify(value ?? {}));
    setResults(current => ({ ...current, [group]: { ok: true, text: "Saving " + label + "..." } }));
    try {
      const r = await afetch("/api/admin/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ group, value: snapshot }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) { setResults(current => ({ ...current, [group]: { ok: false, text: j.error || label + " could not save. Edits are kept." } })); return; }
      const masked = j.value ?? maskAdminSettings({ [group]: snapshot })[group];
      setSaved((current: any) => ({ ...current, [group]: masked }));
      setG((current: any) => ({ ...current, [group]: masked }));
      setResults(current => ({ ...current, [group]: { ok: true, text: label + " saved. Other sections are unchanged." } }));
      router.refresh();
    } catch { setResults(current => ({ ...current, [group]: { ok: false, text: label + " save could not be confirmed. Edits are kept for retry." } })); }
    finally { finish(); }
  };
  const uploadImage = async (file: File, apply: (url: string) => void) => {
    if (!begin()) return;
    setMsg("Uploading image...");
    try {
      const fd = new FormData(); fd.append("file", file);
      const r = await afetch("/api/admin/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) { setMsg(j.error || "Upload failed. Other edits are kept."); return; }
      apply(j.url); setMsg("Image uploaded. Save its section to publish the change.");
    } catch { setMsg("Upload failed. Other edits are kept. Select the image again to retry."); }
    finally { finish(); }
  };
  const uploadImg = (file: File, group: string, key: string) => uploadImage(file, url => setG((current: any) => ({ ...current, [group]: { ...current[group], [key]: url } })));
  const uploadHeroSlideImage = (file: File, index: number, key: "image" | "mobileImage") => uploadImage(file, url => setG((current: any) => ({ ...current, homepage: { ...current.homepage, heroSlides: (current.homepage?.heroSlides || []).map((slide: any, i: number) => i === index ? { ...slide, [key]: url } : slide) } })));
  const saveBtn = (group: string) => <button className="abtn primary" onClick={() => save(group, g[group])} disabled={busy} aria-busy={busy || undefined}>{busy && <span className="spinner" aria-hidden="true" />} {busy ? "Saving…" : "Save " + group.charAt(0).toUpperCase() + group.slice(1)}</button>;
  const blacklistAdd = async () => {
    if (!bl.value || mutation.current || !confirm("Blacklist this " + bl.type.toLowerCase() + "? Matching orders may be rejected.")) return;
    if (!begin()) return;
    try {
      const r = await afetch("/api/admin/blacklist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bl) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { setMsg("Blacklist entry saved."); setBl({ type: bl.type, value: "" }); router.refresh(); }
      else setMsg(j.error || "Blacklist failed. Input is kept.");
    } catch { setMsg("Blacklist failed. Input is kept for retry."); }
    finally { finish(); }
  };

  return (
    <section className="settings-workflow" ref={pageRef}>
      <div className="admin-top"><h1>Settings</h1><span className="who">Everything here is editable without touching code.</span></div>
      <div className="settings-section-jump"><label htmlFor="settings-section">Jump to section</label><select id="settings-section" disabled={busy} value={tab} onChange={e => { setTab(e.target.value); setMsg(""); }}>{TABS.map(title => <option key={title} value={title}>{title}{SETTINGS_SECTIONS[title]?.some(key => changed.includes(key)) ? " - unsaved" : ""}</option>)}</select><p>{changed.length ? changed.length + " settings group(s) have unsaved changes. Switching sections keeps your edits." : "Save only the section you change. Other sections stay untouched."}</p></div>
      <div className="settings-nav" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => <button key={t} type="button" role="tab" id={"settings-tab-" + TABS.indexOf(t)} aria-controls="settings-content" disabled={busy} aria-selected={tab === t} className={"chip" + (tab === t ? " active" : "")} style={{ cursor: "pointer" }} onClick={(e) => { setTab(t); setMsg(""); e.currentTarget.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" }); }}>{t}{SETTINGS_SECTIONS[t]?.some(key => changed.includes(key)) ? " *" : ""}</button>)}
      </div>
      {msg && <div className="noti" role="status">{msg}</div>}
      {(tab === "Courier" || tab === "Notifications") && <p className="settings-tests-note">Connection and message tests use saved settings, not unsaved fields. Test messages may incur provider charges.</p>}
      <div className="settings-section-feedback" aria-live="polite">{currentGroups.map(group => results[group] && <p key={group} role={results[group].ok ? "status" : "alert"} className={results[group].ok ? "is-ok" : "is-error"}>{results[group].text}{changed.includes(group) && !busy ? " Current edits are not saved." : ""}</p>)}</div>
      <fieldset className="settings-section-fields" disabled={busy} id="settings-content" role="tabpanel" aria-labelledby={"settings-tab-" + TABS.indexOf(tab)}>
      {tab === "Store" && (
        <div className="acard"><div className="acard-h"><h3>Store &amp; Brand</h3></div>
          <div className="acard-b form-grid">
            <SettingsField groups={g} onChange={setG} k="name" label="Store name" group="store" />
            <SettingsField groups={g} onChange={setG} k="tagline" label="Tagline" group="store" />
            <SettingsField groups={g} onChange={setG} k="email" label="Support email" group="store" />
            <SettingsField groups={g} onChange={setG} k="phone" label="Support phone" group="store" />
            <SettingsField groups={g} onChange={setG} k="whatsapp" label="WhatsApp number (8801…)" group="store" />
            <SettingsField groups={g} onChange={setG} k="currencySymbol" label="Currency symbol" group="store" />
            <SettingsField groups={g} onChange={setG} k="address" label="Address" group="store" />
            <SettingsField groups={g} onChange={setG} k="facebook" label="Facebook URL" group="store" />
            <SettingsField groups={g} onChange={setG} k="instagram" label="Instagram URL" group="store" />
            <div className="af full"><label>Footer text</label><input value={g.store?.footerText || ""} onChange={(e) => setG({ ...g, store: { ...g.store, footerText: e.target.value } })} /></div>
            <div className="full">{saveBtn("store")}</div>
          </div>
        </div>
      )}

      {tab === "Theme" && (
        <div className="acard"><div className="acard-h"><h3>Theme &amp; Appearance</h3></div>
          <div className="acard-b form-grid">
            {(["bg:Background", "text:Text color", "accent:Accent color"] as any[]).map((x) => (
              <div className="af" key={x[0]}><label>{x[1]}</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input type="color" value={g.theme?.[x[0]] || "#000000"} onChange={(e) => setG({ ...g, theme: { ...g.theme, [x[0]]: e.target.value } })} style={{ width: 46, padding: 2 }} />
                  <input value={g.theme?.[x[0]] || ""} onChange={(e) => setG({ ...g, theme: { ...g.theme, [x[0]]: e.target.value } })} style={{ flex: 1 }} />
                </div>
              </div>
            ))}
            <div className="af"><label>Heading font</label>
              <select value={g.theme?.headingFont || ""} onChange={(e) => setG({ ...g, theme: { ...g.theme, headingFont: e.target.value } })}>
                <option value="'Didot','Bodoni MT','Playfair Display',Georgia,serif">Elegant Serif (default)</option>
                <option value="Georgia,serif">Georgia</option>
                <option value="-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif">System Sans</option>
                <option value="'Courier New',monospace">Monospace</option>
              </select>
            </div>
            <div className="af"><label>Button corner radius (px)</label><input type="number" value={g.theme?.radius ?? 2} onChange={(e) => setG({ ...g, theme: { ...g.theme, radius: Number(e.target.value) } })} /></div>
            <div className="af full"><label>Product image ratio (upload-auto-crop + site-wide)</label>
              <select value={g.theme?.productImageRatio || "3:4"} onChange={(e) => setG({ ...g, theme: { ...g.theme, productImageRatio: e.target.value } })}>
                <option value="3:4">Portrait 3:4 (default)</option>
                <option value="1:1">Square 1:1</option>
                <option value="4:3">Landscape 4:3</option>
                <option value="16:9">Wide 16:9</option>
                <option value="2:3">Tall 2:3</option>
              </select>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Notun upload gulo ei ratio-te automatic crop hobe. Save Theme chapun.</div>
            </div>
            <div className="af"><label>Container width (px)</label><input type="number" value={g.theme?.containerWidth ?? 1280} onChange={(e) => setG({ ...g, theme: { ...g.theme, containerWidth: Number(e.target.value) } })} /></div>
            <div className="af"><label>Description text size (px)</label><input type="number" min={10} max={22} step={0.5} value={g.theme?.descriptionSize ?? 14} onChange={(e) => setG({ ...g, theme: { ...g.theme, descriptionSize: Number(e.target.value) } })} />
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Product page-er Description box-er likha koto boro hobe. 10–22; paragraph-er gap ei size-er sathe automatically kom-besh hobe.</div>
            </div>
            <div className="af"><label>Description line gap</label><input type="number" min={1} max={2} step={0.05} value={g.theme?.descriptionLineHeight ?? 1.45} onChange={(e) => setG({ ...g, theme: { ...g.theme, descriptionLineHeight: Number(e.target.value) } })} />
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Ekta line theke nicher line er dor (line-height). 1 = line gulo kache kache jore jabe, 2 = onek khola khola. 1.45 default.</div>
            </div>

            <div className="af full"><label>Announcement bar text</label><input value={g.homepage?.announcement || ""} onChange={(e) => setG({ ...g, homepage: { ...g.homepage, announcement: e.target.value } })} /></div>
            <div className="af full"><label>Hero overlay fade (white/black gradient over banner image)</label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13 }}>
                <input type="checkbox" checked={g.homepage?.heroOverlay !== false} onChange={(e) => setG({ ...g, homepage: { ...g.homepage, heroOverlay: e.target.checked } })} />
                Fade overlay ON (unchecked = image pura clear dekha jabe, shudhu text thakbe)
              </label>
            </div>
            <div className="af full"><label>2nd announcement bar — bottom of hero section</label><input value={g.homepage?.heroBottomAnnouncement || ""} onChange={(e) => setG({ ...g, homepage: { ...g.homepage, heroBottomAnnouncement: e.target.value } })} placeholder="e.g. FREE DELIVERY OVER ৳5,000" /><div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Hero section er sheshe dekha jabe. Empty rakhle bar ta hide thake.</div></div>
            <div className="cfg-note full">Hero images, copy and links এখন <b>Homepage Layout → Hero Carousel</b> থেকে manage করুন.</div>
            <SettingsField groups={g} onChange={setG} k="promoTitle" label="Promo banner title" group="homepage" />
            <SettingsField groups={g} onChange={setG} k="promoText" label="Promo banner text" group="homepage" />
            <SettingsImageField groups={g} onChange={setG} onUpload={uploadImg} k="promoImage" label="Promo banner image (upload or paste URL)" group="homepage" />
            <SettingsField groups={g} onChange={setG} k="featuredCollection" label="Featured collection slug (e.g. new-arrivals)" group="homepage" />
            <div className="full">{saveBtn("theme")}</div>
            <div className="full"><button className="abtn" onClick={() => save("homepage", g.homepage)} disabled={busy}>Save Homepage Content</button></div>
          </div>
        </div>
      )}

      {tab === "Homepage Layout" && (
        <>
          <HomepageLayoutTab onChange={(sections: any[]) => setG((current: any) => ({ ...current, homeSections: sections }))} groups={g} save={save} busy={busy} collections={collections} products={products} />
          <div className="acard" style={{ marginTop: 16 }}>
            <div className="acard-h"><h3>Discount Spin Wheel</h3></div>
            <div className="acard-b">
              <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
                <input type="checkbox" checked={g.spinWheel?.enabled === true} onChange={e => setG({ ...g, spinWheel: { ...g.spinWheel, enabled: e.target.checked } })} /> Enable spin wheel
              </label>
              <p style={{ fontSize: 12.5, color: "var(--muted)" }}>OFF hides the wheel and stops new spins. Already issued coupons remain usable until expiry or redemption. A new browser can spin again; this is not a verified customer limit.</p>
              <div style={{ marginTop: 12 }}>{saveBtn("spinWheel")}</div>
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}>
            <div className="acard-h"><h3>Hero Carousel</h3><div>{saveBtn("homepage")}</div></div>
            <div className="acard-b">
              <HeroSlidesEditor
                homepage={g.homepage || {}}
                busy={busy}
                onChange={(heroSlides) => setG({ ...g, homepage: { ...g.homepage, heroSlides } })}
                onUpload={uploadHeroSlideImage}
              />
              <HeroProductsPicker
                homepage={g.homepage || {}}
                products={products}
                onChange={(heroProductIds) => setG({ ...g, homepage: { ...g.homepage, heroProductIds } })}
              />
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}>
            <div className="acard-h"><h3>Promo Banner</h3></div>
            <div className="acard-b form-grid">
              <SettingsField groups={g} onChange={setG} k="promoTitle" label="Promo title" group="homepage" />
              <SettingsField groups={g} onChange={setG} k="promoText" label="Promo text" group="homepage" />
              <SettingsImageField groups={g} onChange={setG} onUpload={uploadImg} k="promoImage" label="Promo image" group="homepage" />
              <div className="full">{saveBtn("homepage")}</div>
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}>
            <div className="acard-h"><h3>Created for you (Pants)</h3></div>
            <div className="acard-b form-grid">
              <div className="af full"><label htmlFor="pants-collection">Pants collection</label>
                <select id="pants-collection" value={g.homepage?.pantsCollection || ""} onChange={(e) => setG({ ...g, homepage: { ...g.homepage, pantsCollection: e.target.value } })}>
                  <option value="">— Select a collection —</option>
                  {g.homepage?.pantsCollection && !collections.some((c: any) => c.slug === g.homepage.pantsCollection) && <option value={g.homepage.pantsCollection}>Previously selected collection unavailable</option>}
                  {collections.map((c: any) => <option key={c.slug} value={c.slug}>{c.title} (/{c.slug})</option>)}
                </select>
              </div>
              <div className="full" style={{ fontSize: 12.5, color: "var(--muted)" }}>Create or edit a collection and add products in <a href={withToken("/admin/catalog#collections")}>Categories &amp; Collections</a>, then select it here and save. The section appears when it has eligible products (up to 8).</div>
              <div className="full">{saveBtn("homepage")}</div>
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}>
            <div className="acard-h"><h3>Featured Collection</h3></div>
            <div className="acard-b form-grid">
              <div className="af full"><label>Featured collection</label>
                <select value={g.homepage?.featuredCollection || "new-arrivals"} onChange={(e) => setG({ ...g, homepage: { ...g.homepage, featuredCollection: e.target.value } })}>
                  {collections.length > 0
                    ? collections.map((c: any) => <option key={c.slug} value={c.slug}>{c.title} (/{c.slug})</option>)
                    : <option value="new-arrivals">New Arrivals</option>}
                </select>
              </div>
              <div className="full" style={{ fontSize: 12.5, color: "var(--muted)" }}>Homepage-er "01 Curated for you" section-e kon collection dekhabe. List ta Categories &amp; Collections page-er sob collection theke ashe — oikhane notun banale ekhane options add hobe.</div>
              <div className="full">{saveBtn("homepage")}</div>
            </div>
          </div>
        </>
      )}

      {tab === "Policies" && (
        <div className="acard"><div className="acard-h"><h3>Returns &amp; Exchange</h3></div>
          <div className="acard-b">
            <p>Check and return before the delivery rider leaves. Exchanges are available within 2 days for undamaged products with original tags.</p>
            <p style={{ color: "var(--muted)", fontSize: 13 }}>This owner-confirmed policy is shown on the product, cart, and returns pages. Older policy settings are retained but no longer published.</p>
          </div>
        </div>
      )}

      {tab === "Shipping" && (
        <>
        <div className="acard" style={{ marginBottom: 16 }}><div className="acard-h"><h3>🖨 Thermal Printer</h3></div>
          <div className="acard-b form-grid">
            <div className="af"><label>Default receipt width</label>
              <select value={g.shipping?.thermalWidth || "80"} onChange={(e) => setG({ ...g, shipping: { ...g.shipping, thermalWidth: e.target.value } })}>
                <option value="58">58mm (small thermal)</option>
                <option value="80">80mm (wide thermal)</option>
              </select>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Order page-er 🧾 Thermal button ei width-e open hobe.</div>
            </div>
          </div>
        </div>
        <div className="acard"><div className="acard-h"><h3>Delivery Charges (BD)</h3></div>
          <div className="acard-b form-grid">
            <SettingsField groups={g} onChange={setG} k="insideDhaka" label="Inside Dhaka fee (৳)" type="number" group="shipping" />
            <SettingsField groups={g} onChange={setG} k="outsideDhaka" label="Outside Dhaka fee (৳)" type="number" group="shipping" />
            <SettingsField groups={g} onChange={setG} k="freeShippingThreshold" label="Free shipping over (৳, 0 = off)" type="number" group="shipping" />
            <SettingsField groups={g} onChange={setG} k="estimateInside" label="Inside Dhaka estimate" group="shipping" />
            <SettingsField groups={g} onChange={setG} k="estimateOutside" label="Outside Dhaka estimate" group="shipping" />
            <div className="full">{saveBtn("shipping")}</div>
          </div>
        </div>
        </>
      )}

      {tab === "Courier" && (
        <>
          {!hasCourier && <div className="cfg-note">⚠ Steadfast <b>Account 1</b> is not configured. Enter its API Key &amp; Secret below to use it; Accounts 2 and 3 can be configured separately.</div>}
          {hasCourier && <CourierTestBadge />}
          <div className="acard"><div className="acard-h"><h3>Steadfast Courier — Account 1</h3></div>
            <div className="acard-b form-grid">
              <SettingsField groups={g} onChange={setG} k="apiUrl" label="API URL" group="courier" />
              <SettingsField groups={g} onChange={setG} k="merchantId" label="Steadfast Merchant ID (receipt-e print hobe)" group="courier" />
              <SettingsField groups={g} onChange={setG} k="apiKey" label="API Key" type="password" group="courier" />
              <SettingsField groups={g} onChange={setG} k="secretKey" label="Secret Key" type="password" group="courier" />
              <SettingsField groups={g} onChange={setG} k="insideDhaka" label="Inside Dhaka charge (৳)" type="number" group="courier" />
              <SettingsField groups={g} onChange={setG} k="outsideDhaka" label="Outside Dhaka charge (৳)" type="number" group="courier" />
              <div className="full">{saveBtn("courier")}</div>
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}><div className="acard-h"><h3>Steadfast Courier — Account 2</h3></div>
            <div className="acard-b form-grid">
              <div className="full" style={{ fontSize: 12.5, color: "var(--muted)" }}>Alada merchant-er API credentials din. Booking-er shomoy account choose korben. Account slot kono onno merchant-er jonno replace korben na — purono parcel tracking er upor nirvor kore.</div>
              <SettingsField groups={g} onChange={setG} k="secondApiKey" label="Account 2 API Key" type="password" group="courier" />
              <SettingsField groups={g} onChange={setG} k="secondSecretKey" label="Account 2 Secret Key" type="password" group="courier" />
              <div className="full">{saveBtn("courier")}</div>
              <div className="full"><CourierTestBadge account="secondary" /></div>
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}><div className="acard-h"><h3>Steadfast Courier — Account 3</h3></div>
            <div className="acard-b form-grid">
              <div className="full" style={{ fontSize: 12.5, color: "var(--muted)" }}>Alada merchant-er API credentials din. API URL and delivery charges are shared. Save first, then test. Booking-er por ei slot onno merchant-er jonno replace korben na.</div>
              <SettingsField groups={g} onChange={setG} k="thirdApiKey" label="Account 3 API Key" type="password" group="courier" />
              <SettingsField groups={g} onChange={setG} k="thirdSecretKey" label="Account 3 Secret Key" type="password" group="courier" />
              <div className="full">{saveBtn("courier")}</div>
              <div className="full"><CourierTestBadge account="tertiary" /></div>
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}><div className="acard-h"><h3>Steadfast FREE Fraud Check</h3>
            <span className={"risk-badge " + (g.courier?.stfEmail ? "risk-LOW" : "risk-HIGH")}>{g.courier?.stfEmail ? "CONFIGURED" : "NOT CONFIGURED"}</span>
          </div>
            <div className="acard-b form-grid">
              <div className="af"><label>Steadfast merchant web email (portal.packzy.com login)</label><input value={g.courier?.stfEmail || ""} onChange={(e) => setG({ ...g, courier: { ...g.courier, stfEmail: e.target.value } })} autoCapitalize="none" /></div>
              <div className="af"><label>Steadfast web password</label><input type="password" value={g.courier?.stfPassword || ""} onChange={(e) => setG({ ...g, courier: { ...g.courier, stfPassword: e.target.value } })} autoCapitalize="none" /></div>
              <div className="full" style={{ fontSize: 12, color: "var(--muted)" }}>
                Steadfast merchant dashboard-er <b>free</b> fraud check — order page-e "Courier Fraud Check" card e Steadfast delivery history (delivered/cancelled) FREE dekhabe. Api-key lagbe na, shudhu web login.
              </div>
              <div className="full">{saveBtn("courier")}</div>
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}><div className="acard-h"><h3>Courier Fraud Check — All couriers (FraudBD, optional paid)</h3>
            <span className={"risk-badge " + (g.courier?.fraudApiKey ? "risk-LOW" : "risk-HIGH")}>{g.courier?.fraudApiKey ? "CONFIGURED" : "NOT CONFIGURED"}</span>
          </div>
            <div className="acard-b form-grid">
              <div className="af"><label>Provider name</label><input value={g.courier?.fraudProviderName || ""} onChange={(e) => setG({ ...g, courier: { ...g.courier, fraudProviderName: e.target.value } })} placeholder="FraudBD" /></div>
              <div className="af"><label>Check API URL</label><input value={g.courier?.fraudApiUrl || ""} onChange={(e) => setG({ ...g, courier: { ...g.courier, fraudApiUrl: e.target.value } })} placeholder="https://fraudbd.com/api/check-courier-info" autoCapitalize="none" /></div>
              <div className="af full"><label>API Key</label><input type="password" value={g.courier?.fraudApiKey || ""} onChange={(e) => setG({ ...g, courier: { ...g.courier, fraudApiKey: e.target.value } })} placeholder="provider dashboard theke API key" autoCapitalize="none" /></div>
              <div className="full" style={{ fontSize: 12, color: "var(--muted)" }}>
                FraudBD hole: fraudbd.com theke sign up kore API key nin. Key thakle order page-er Courier Fraud Check card e phone diye Steadfast/Pathao/RedX/Paperfly delivery history dekha jabe. Key na thakleo nijer store-er data (delivered/cancel/return) shob somoy dekhabe.
              </div>
              <div className="full">{saveBtn("courier")}</div>
            </div>
          </div>
          <div className="acard" style={{ marginTop: 16 }}><div className="acard-h"><h3>Fraud Blacklist</h3></div>
            <div className="acard-b">
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <select value={bl.type} onChange={(e) => setBl({ ...bl, type: e.target.value })} className="abtn"><option>PHONE</option><option>ADDRESS</option><option>IP</option></select>
                <input placeholder="Value to blacklist" value={bl.value} onChange={(e) => setBl({ ...bl, value: e.target.value })} style={{ flex: 1, border: "1px solid #d0d5dd", padding: "9px 12px", borderRadius: 5 }} />
                <button className="abtn primary" onClick={blacklistAdd}>Blacklist</button>
              </div>
              <div style={{ fontSize: 12.5, color: "var(--muted)" }}>Orders from blacklisted phones/IPs/addresses are rejected or flagged automatically.</div>
            </div>
          </div>
        </>
      )}

      {tab === "Checkout & Fraud" && (
        <div className="adm-split adm-split-even" style={{ marginBottom: 0 }}>
          <div className="acard"><div className="acard-h"><h3>Checkout</h3></div>
            <div className="acard-b">
              <p style={{ fontSize: 13.5, padding: "6px 0" }}>Cash on Delivery is always enabled.</p>
              <label style={{ display: "flex", gap: 8, fontSize: 13.5, padding: "6px 0" }}><input type="checkbox" checked={!!g.checkout?.onlinePaymentEnabled} onChange={(e) => setG({ ...g, checkout: { ...g.checkout, onlinePaymentEnabled: e.target.checked } })} /> Online payment enabled (needs gateway — bKash/Nagad/SSLCommerz, add keys in .env)</label>
              <div style={{ marginTop: 12 }}>{saveBtn("checkout")}</div>
            </div>
          </div>
          <div className="acard"><div className="acard-h"><h3>Fraud Protection</h3></div>
            <div className="acard-b form-grid">
              <label className="full" style={{ display: "flex", gap: 8, fontSize: 13.5 }}><input type="checkbox" checked={!!g.fraud?.enabled} onChange={(e) => setG({ ...g, fraud: { ...g.fraud, enabled: e.target.checked } })} /> Enabled</label>
              <SettingsField groups={g} onChange={setG} k="velocityMaxOrders" label="Auto-block: orders in window (e.g. 9)" type="number" group="fraud" />
              <SettingsField groups={g} onChange={setG} k="velocityWindowMinutes" label="Window (minutes, e.g. 10)" type="number" group="fraud" />
              <div className="af"><label>Auto-block action</label>
                <div style={{ display: "grid", gap: 6, fontSize: 13, paddingTop: 4 }}>
                  <span style={{ color: "var(--muted)" }}>Threshold cross korle IP automatic blacklist + order reject hoy ✓</span>
                  <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={!!g.fraud?.autoBlacklistPhone} onChange={(e) => setG({ ...g, fraud: { ...g.fraud, autoBlacklistPhone: e.target.checked } })} /> Phone-o auto-blacklist korun (strict)</label>
                </div>
              </div>
              <SettingsField groups={g} onChange={setG} k="maxOrdersPerHourPerPhone" label="Max orders/hour per phone (hold)" type="number" group="fraud" />
              <SettingsField groups={g} onChange={setG} k="highRiskCancelCount" label="Cancellations before HIGH risk" type="number" group="fraud" />
              <div className="full">{saveBtn("fraud")}</div>
            </div>
          </div>
        </div>
      )}

      {tab === "Notifications" && (
        <>
          <div className="noti ok">🔔 In-app notification (bell icon) <b>always on</b> — order place/confirm/cancel shob admin panel-e dekhabe. Telegram setup korle notification <b>apnar phone-e</b> jabe.</div>
          <div className="acard"><div className="acard-h"><h3>Telegram Notifications</h3>
            <span className={"risk-badge " + (g.notifications?.telegramBotToken ? "risk-LOW" : "risk-HIGH")}>{g.notifications?.telegramBotToken ? "CONFIGURED" : "NOT CONFIGURED"}</span>
          </div>
          <div className="acard-b form-grid">
            <label className="full" style={{ display: "flex", gap: 8, fontSize: 13.5, alignItems: "center" }}>
              <input type="checkbox" checked={g.notifications?.enabled !== false} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, enabled: e.target.checked } })} /> Order notifications enabled
            </label>
            <div className="af full"><label>Telegram Bot Token</label>
              <input value={g.notifications?.telegramBotToken || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, telegramBotToken: e.target.value } })} placeholder="123456:ABC-DEF… (@BotFather theke)" autoCapitalize="none" />
            </div>
            <div className="af"><label>Your Chat ID</label>
              <input value={g.notifications?.telegramChatId || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, telegramChatId: e.target.value } })} placeholder="e.g. 987654321 (@userinfobot theke)" />
            </div>
            <div className="af">
              <label>Events</label>
              <div style={{ display: "grid", gap: 6, fontSize: 13.5, paddingTop: 4 }}>
                <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={g.notifications?.order_placed !== false} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, order_placed: e.target.checked } })} /> Order placed (pending)</label>
                <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={g.notifications?.order_confirmed !== false} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, order_confirmed: e.target.checked } })} /> Order confirmed</label>
                <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={g.notifications?.order_cancelled !== false} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, order_cancelled: e.target.checked } })} /> Order cancelled</label>
                <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={g.notifications?.order_delivered !== false} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, order_delivered: e.target.checked } })} /> Order delivered</label>
              </div>
            </div>
            <div className="full" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="abtn primary" onClick={() => save("notifications", g.notifications)} disabled={busy}>Save Notifications</button>
              <TestNotifBtn />
            </div>
            <div className="full" style={{ fontSize: 12, color: "var(--muted)" }}>
              Setup: Telegram-e <b>@BotFather</b>-te /newbot → token nin → bot-e ekta message pathan → <b>api.telegram.org/bot&lt;token&gt;/getUpdates</b> theke chat_id nin.
            </div>
          </div></div>
          <div className="acard" style={{ marginTop: 16 }}><div className="acard-h"><h3>Email Notifications (SMTP)</h3>
            <span className={"risk-badge " + (g.notifications?.notifyEmail && g.notifications?.smtp?.host ? "risk-LOW" : "risk-HIGH")}>{g.notifications?.smtp?.host ? "CONFIGURED" : "NOT CONFIGURED"}</span>
          </div>
          <div className="acard-b form-grid">
            <div className="af full"><label>Notification email (kon email-e admin alert jabe)</label>
              <input value={g.notifications?.notifyEmail || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, notifyEmail: e.target.value } })} placeholder="owner@example.com" />
            </div>
            <div className="af"><label>SMTP Host</label><input value={g.notifications?.smtp?.host || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, smtp: { ...g.notifications?.smtp, host: e.target.value } } })} placeholder="smtp.gmail.com" /></div>
            <div className="af"><label>SMTP Port</label><input type="number" value={g.notifications?.smtp?.port || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, smtp: { ...g.notifications?.smtp, port: e.target.value } } })} placeholder="587" /></div>
            <div className="af"><label>SMTP User</label><input value={g.notifications?.smtp?.user || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, smtp: { ...g.notifications?.smtp, user: e.target.value } } })} autoCapitalize="none" /></div>
            <div className="af"><label>SMTP Password / App password</label><input type="password" value={g.notifications?.smtp?.pass || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, smtp: { ...g.notifications?.smtp, pass: e.target.value } } })} /></div>
            <div className="af full"><label>From address</label><input value={g.notifications?.smtp?.from || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, smtp: { ...g.notifications?.smtp, from: e.target.value } } })} placeholder="store@example.com" /></div>
            <div className="full" style={{ fontSize: 12, color: "var(--muted)" }}>
              Gmail hole: 2FA on kore <b>App Password</b> nin (account.google.com/apppasswords). Port <b>587</b> (ba 465 — duitai ekhon kaj kore).
              Configure korle admin alert + customer order-confirmation email dutoi jabe.
            </div>
            <div className="full" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Test (saved settings diye — age Save korun):</span>
              <TestEmailBtn fallback={g.notifications?.notifyEmail || g.notifications?.smtp?.user || ""} />
            </div>
            <div className="full" style={{ fontSize: 12, color: "var(--muted)" }}>
              Fail hole <b>Admin → Logs → MAIL</b> filter e karon dekhabe (host, port, exact SMTP error).
            </div>
            <div className="full"><button className="abtn primary" onClick={() => save("notifications", g.notifications)} disabled={busy}>Save Notifications</button></div>
          </div></div>

          <div className="acard" style={{ marginTop: 16 }}><div className="acard-h"><h3>SMS Gateway (Bangladesh)</h3>
            <span className={"risk-badge " + (g.notifications?.sms?.apiKey ? "risk-LOW" : "risk-HIGH")}>{g.notifications?.sms?.apiKey ? "CONFIGURED" : "NOT CONFIGURED"}</span>
          </div>
          <div className="acard-b form-grid">
            <label className="full" style={{ display: "flex", gap: 8, fontSize: 13.5, alignItems: "center" }}>
              <input type="checkbox" checked={g.notifications?.sms?.enabled !== false} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, sms: { ...g.notifications?.sms, enabled: e.target.checked } } })} /> SMS sending enabled
            </label>
            <div className="af"><label>Gateway</label>
              <select value={g.notifications?.sms?.provider || "bulksmsbd"} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, sms: { ...g.notifications?.sms, provider: e.target.value } } })}>
                <option value="bulksmsbd">BulkSMSBD (bulksmsbd.net)</option>
                <option value="greenweb">GreenWeb (greenweb.com.bd)</option>
                <option value="mimsms">MimSMS</option>
                <option value="custom">Custom GET URL</option>
              </select>
            </div>
            <div className="af"><label>Sender ID / Mask</label>
              <input value={g.notifications?.sms?.senderId || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, sms: { ...g.notifications?.sms, senderId: e.target.value } } })} placeholder="8809612xxxx" autoCapitalize="none" />
            </div>
            <div className="af full"><label>API key / token</label>
              <input value={g.notifications?.sms?.apiKey || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, sms: { ...g.notifications?.sms, apiKey: e.target.value } } })} placeholder="gateway dashboard theke API key" autoCapitalize="none" />
            </div>
            {g.notifications?.sms?.provider === "custom" && (
              <div className="af full"><label>Custom URL (GET)</label>
                <input value={g.notifications?.sms?.url || ""} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, sms: { ...g.notifications?.sms, url: e.target.value } } })} placeholder="https://api.example.com/send?key={key}&to={to}&msg={msg}" autoCapitalize="none" />
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>placeholders: {"{key} {sender} {to} {msg}"}</div>
              </div>
            )}
            <div className="af full">
              <label>Auto SMS on status change</label>
              <div style={{ display: "grid", gap: 6, fontSize: 13.5, paddingTop: 4 }}>
                {[["sms_on_confirmed", "Confirmed"], ["sms_on_packed", "Packed"], ["sms_on_shipped", "Shipped (tracking soho)"], ["sms_on_delivered", "Delivered"], ["sms_on_cancelled", "Cancelled"]].map(([k, l]) => (
                  <label key={k} style={{ display: "flex", gap: 8 }}>
                    <input type="checkbox" checked={g.notifications?.[k] === true} onChange={(e) => setG({ ...g, notifications: { ...g.notifications, [k]: e.target.checked } })} /> {l}
                  </label>
                ))}
              </div>
            </div>
            <div className="full" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <button className="abtn primary" onClick={() => save("notifications", g.notifications)} disabled={busy}>Save Notifications</button>
              <TestSmsBtn />
            </div>
            <div className="full" style={{ fontSize: 12, color: "var(--muted)" }}>
              BulkSMSBD: dashboard → API → <b>api_key</b>, ar Mask/Sender ID nin. GreenWeb: token nin. MimSMS: ApiKey + SenderId.
              Auto SMS switch on korle order status change hole customer ke SMS jabe (cost per SMS — ei karone default off).
            </div>
          </div></div>

          <div className="acard" style={{ marginTop: 16 }}><div className="acard-h"><h3>Google (Gmail) Login — Customers</h3>
            <span className={"risk-badge " + (g.integrations?.googleClientId ? "risk-LOW" : "risk-HIGH")}>{g.integrations?.googleClientId ? "CONFIGURED" : "NOT CONFIGURED"}</span>
          </div>
          <div className="acard-b form-grid">
            <div className="af full"><label>Google Client ID</label>
              <input value={g.integrations?.googleClientId || ""} onChange={(e) => setG({ ...g, integrations: { ...g.integrations, googleClientId: e.target.value } })} placeholder="xxxxx.apps.googleusercontent.com" autoCapitalize="none" />
            </div>
            <div className="af full"><label>Google Client Secret</label>
              <input type="password" value={g.integrations?.googleClientSecret || ""} onChange={(e) => setG({ ...g, integrations: { ...g.integrations, googleClientSecret: e.target.value } })} placeholder="GOCSPX-…" autoCapitalize="none" />
            </div>
            <div className="full" style={{ fontSize: 12, color: "var(--muted)" }}>
              Setup (5 min, free): <b>console.cloud.google.com</b> → APIs &amp; Services → Credentials → <b>Create OAuth Client ID</b> (Web application) → Authorized redirect URI e exactly eta din:<br />
              <b style={{ userSelect: "all" }}>{typeof location !== "undefined" ? location.origin : ""}/api/auth/google/callback</b><br />
              Tarpor upore ID + Secret boshiye Save korun. Customer-ra login page-e "Continue with Google" dekhte pabe.
            </div>
            <div className="full"><button className="abtn primary" onClick={() => save("integrations", g.integrations)} disabled={busy}>Save Integrations</button></div>
          </div></div>

        </>
      )}
      {tab === "SEO & Maintenance" && (
        <div className="adm-split adm-split-even" style={{ marginBottom: 0 }}>
          <div className="acard"><div className="acard-h"><h3>SEO</h3></div>
            <div className="acard-b form-grid">
              <div className="af full"><label>Meta title</label><input value={g.seo?.metaTitle || ""} onChange={(e) => setG({ ...g, seo: { ...g.seo, metaTitle: e.target.value } })} /></div>
              <div className="af full"><label>Meta description</label><textarea style={{ minHeight: 70 }} value={g.seo?.metaDescription || ""} onChange={(e) => setG({ ...g, seo: { ...g.seo, metaDescription: e.target.value } })} /></div>
              <div className="full">{saveBtn("seo")}</div>
            </div>
          </div>
          <div className="acard"><div className="acard-h"><h3>Maintenance Mode</h3></div>
            <div className="acard-b">
              <label style={{ display: "flex", gap: 8, fontSize: 13.5 }}><input type="checkbox" checked={!!g.maintenance?.enabled} onChange={(e) => setG({ ...g, maintenance: { ...g.maintenance, enabled: e.target.checked } })} /> Enable maintenance mode</label>
              <div className="af" style={{ marginTop: 10 }}><label>Message</label><input value={g.maintenance?.message || ""} onChange={(e) => setG({ ...g, maintenance: { ...g.maintenance, message: e.target.value } })} /></div>
              <div style={{ marginTop: 12 }}>{saveBtn("maintenance")}</div>
            </div>
          </div>
        </div>
      )}
      </fieldset>
      <aside className="settings-savebar" aria-label="Save current settings section">
        <div><strong>{tab}</strong><small>{currentGroups.filter(group => changed.includes(group)).length ? "Unsaved changes" : "No unsaved changes"}</small></div>
        <div className="settings-savebar-buttons">{currentGroups.map(group => <button key={group} type="button" className="abtn primary" disabled={busy || !changed.includes(group)} onClick={() => save(group, g[group])}>{"Save " + SETTINGS_GROUP_LABELS[group]}</button>)}</div>
      </aside>
    </section>
  );
}
