"use server";
import { getSettings, envFallback } from "@/lib/settings";
import { storeUrl } from "@/lib/notify";

/** Shared SMTP transport factory used by password-reset, order emails, abandoned-cart, etc.
 *  Returns null if SMTP hasn't been configured in Settings → Notifications. */
export async function adminTransport() {
  const s = envFallback(await getSettings());
  const n: any = s.notifications || {};
  if (!n.smtp?.host || !n.smtp?.user || !n.smtp?.pass) return null;
  const nodemailer = await import("nodemailer");
  return nodemailer.createTransport({
    host: n.smtp.host,
    port: Number(n.smtp.port) || 587,
    secure: Number(n.smtp.port) === 465,
    auth: { user: n.smtp.user, pass: n.smtp.pass },
  });
}

export async function mailFrom() {
  const s = envFallback(await getSettings());
  const brand = s.store?.name || "SINZO";
  const fromAddr = (s.notifications as any)?.smtp?.user || "no-reply@sinzo.dev";
  return { brand, fromAddr, url: storeUrl(s) };
}

/** Send the admin password-reset email; never expose reset links in an API response. */
export async function sendAdminResetEmail(to: string, token: string): Promise<{ ok: boolean; error?: string; transport?: boolean }> {
  const { brand, fromAddr, url } = await mailFrom();
  const resetUrl = `${url.replace(/\/$/, "")}/admin/reset?token=${encodeURIComponent(token)}`;
  const subject = `[${brand}] Reset your admin password`;
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
    <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:12px;padding:40px 36px;box-shadow:0 1px 3px rgba(16,24,40,.08);">
      <div style="font-size:13px;letter-spacing:.24em;color:#98a2b3;font-weight:600;">${brand.toUpperCase()} · ADMIN</div>
      <h1 style="margin:14px 0 8px;font-size:24px;color:#101828;font-weight:650;">Reset your password</h1>
      <p style="color:#475467;font-size:14.5px;line-height:1.6;margin:10px 0 22px;">We received a request to reset the admin password for <b style="color:#101828;">${to}</b>. Click the button below to set a new password. This link expires in 30 minutes.</p>
      <a href="${resetUrl}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-size:14px;font-weight:600;">Reset password</a>
      <p style="color:#98a2b3;font-size:12.5px;line-height:1.5;margin:24px 0 6px;">If the button doesn't work, copy this link into your browser:</p>
      <p style="word-break:break-all;color:#475467;font-size:12px;margin:0;">${resetUrl}</p>
      <p style="color:#98a2b3;font-size:12px;margin-top:24px;">If you didn't request this, you can safely ignore this email — your password won't change.</p>
    </div></body></html>`;
  const text = `Reset your ${brand} admin password\n\nReset link (expires in 30 minutes):\n${resetUrl}\n\nIf you didn't request this, ignore this email.`;

  const transport = await adminTransport();
  if (!transport) {
    // Never expose an unauthenticated reset link, including in preview environments.
    return { ok: false, transport: false, error: "SMTP not configured" };
  }
  try {
    await transport.sendMail({
      from: `${brand} <${fromAddr}>`,
      replyTo: fromAddr,
      to,
      subject,
      html,
      text,
    });
    return { ok: true, transport: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || "Mail send failed" };
  }
}

/* Log a MAIL row without dragging lib/db (Prisma) into every caller of this module — this
   file is imported by the password-reset route, which must keep working when the mail
   transport itself is the thing that is broken. */
async function logMail(level: "INFO" | "ERROR", message: string, meta: unknown) {
  try {
    const { logApp } = await import("@/lib/logs");
    await logApp(level, "MAIL", message, meta);
  } catch { /* logging must never break sending */ }
}

/* Admin "Send test email" button. Two stages on purpose: verify() proves the LOGIN works
   (wrong Gmail app password / 2FA missing dies here), and only then is a real mail sent.
   Both outcomes are logged under Admin → Logs → MAIL, so "no test mail arrived" has an
   answer that is not "check the server logs". */
export async function sendTestMail(to: string): Promise<{ ok: boolean; transport?: boolean; stage?: "verify" | "send"; error?: string }> {
  const s = envFallback(await getSettings());
  const n: any = s.notifications || {};
  const port = Number(n.smtp?.port) || 587;
  if (!n.smtp?.host || !n.smtp?.user || !n.smtp?.pass) {
    return { ok: false, transport: false, error: "SMTP not configured (Settings → Notifications)" };
  }
  const transport = await adminTransport();
  if (!transport) return { ok: false, transport: false, error: "SMTP not configured" };
  const { brand, fromAddr, url } = await mailFrom();
  try {
    await transport.verify();
  } catch (e: any) {
    const error = String(e?.message || e);
    await logMail("ERROR", "SMTP verify failed (test email)", { to, host: n.smtp.host, port, user: n.smtp.user, error });
    return { ok: false, transport: true, stage: "verify", error };
  }
  try {
    await transport.sendMail({
      from: `${brand} <${fromAddr}>`,
      replyTo: fromAddr,
      to,
      subject: `[${brand}] SMTP test — ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
      html: `<!doctype html><html><body style="margin:0;padding:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <div style="max-width:520px;margin:36px auto;background:#fff;border-radius:12px;padding:34px 32px;">
          <div style="font-size:13px;letter-spacing:.24em;color:#98a2b3;font-weight:600;">${brand.toUpperCase()} · SMTP</div>
          <h1 style="margin:14px 0 8px;font-size:22px;color:#101828;">Email is working</h1>
          <p style="color:#475467;font-size:14.5px;line-height:1.6;margin:10px 0 18px;">This is a test sent from Admin → Settings → Notifications. Customer order-confirmation and order-status emails leave through the same login, so if this arrived, those will too.</p>
          <p style="color:#98a2b3;font-size:12.5px;line-height:1.5;margin:0;">Sent ${new Date().toISOString()} · ${url}</p>
        </div></body></html>`,
      text: `Email is working.\n\nTest sent from ${brand} admin → Settings → Notifications (${url}).\nCustomer order-confirmation and status emails use the same SMTP login.`,
    });
    await logMail("INFO", "SMTP test email sent", { to, host: n.smtp.host, port });
    return { ok: true, transport: true, stage: "send" };
  } catch (e: any) {
    const error = String(e?.message || e);
    await logMail("ERROR", "SMTP test email failed", { to, host: n.smtp.host, port, error });
    return { ok: false, transport: true, stage: "send", error };
  }
}
