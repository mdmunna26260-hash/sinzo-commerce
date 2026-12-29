import { NextResponse } from "next/server";
import { requirePerm } from "@/lib/admin-guard";
import { rateLimit } from "@/lib/auth";
import { sendTestMail } from "@/lib/mailer";
export const dynamic = "force-dynamic";

/* One real email from the SAVED SMTP settings (Admin → Settings → Notifications → Send test).
   verify() runs first, so a wrong Gmail app password answers "verify" instead of looking like
   a delivery problem. Rate-limited: testing in a loop trips Gmail's own limits. */
export async function POST(req: Request) {
  const g = await requirePerm("settings", req);
  if ("res" in g) return g.res;
  if (!rateLimit("testmail:" + g.user.email, 5, 60 * 1000)) {
    return NextResponse.json({ error: "Too many test emails — wait a minute" }, { status: 429 });
  }
  let to = "";
  try {
    const body = await req.json();
    to = String(body?.to || "").trim().toLowerCase();
  } catch { /* empty body → validated below */ }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to) || to.length > 254) {
    return NextResponse.json({ error: "Valid email address din" }, { status: 400 });
  }
  const result = await sendTestMail(to);
  return NextResponse.json({ ...result, to });
}
