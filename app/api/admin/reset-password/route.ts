import { NextResponse } from "next/server";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/auth";
import { getClientIp } from "@/lib/ua";
import { validAdminPassword, ADMIN_PASSWORD_ERROR } from "@/lib/admin-password";

export const dynamic = "force-dynamic";

/** POST /api/admin/reset-password
 *  Body: { token, newPassword }
 *  Validates the token (single-use, 30-min TTL), hashes the new password, bumps
 *  sessionVersion so all existing sessions are invalidated, then clears the token. */
export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!rateLimit("setpwd-ip:" + ip, 10, 10 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many attempts." }, { status: 429 });
  }
  try {
    const { token, newPassword } = await req.json();
    const raw = String(token || "").trim();
    const pwd = String(newPassword || "");
    if (!validAdminPassword(pwd)) return NextResponse.json({ error: ADMIN_PASSWORD_ERROR }, { status: 400 });
    if (raw.length < 20) return NextResponse.json({ error: "This reset link is invalid or has expired." }, { status: 400 });
    const hash = crypto.createHash("sha256").update(raw).digest("hex");

    const bcryptHash = await bcrypt.hash(pwd, 10);
    // Conditional update atomically claims the token even if two requests race.
    const updated = await db.user.updateMany({
      where: { resetToken: hash, active: true, resetTokenExpires: { gt: new Date() } },
      data: { password: bcryptHash, resetToken: null, resetTokenExpires: null, sessionVersion: { increment: 1 } },
    });
    if (updated.count !== 1) return NextResponse.json({ error: "This reset link is invalid or has expired." }, { status: 400 });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

/** GET /api/admin/reset-password?token=XYZ — lightweight validation for the reset
 *  page to show "invalid/expired" without submitting a password. */
export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const raw = (u.searchParams.get("token") || "").trim();
    if (raw.length < 20) return NextResponse.json({ valid: false });
    const hash = crypto.createHash("sha256").update(raw).digest("hex");
    const user = await db.user.findFirst({ where: { resetToken: hash, active: true } });
    const valid = !!user && !!user?.resetTokenExpires && new Date(user.resetTokenExpires!).getTime() > Date.now();
    return NextResponse.json({ valid, email: valid ? user!.email : undefined });
  } catch {
    return NextResponse.json({ valid: false });
  }
}
