import { NextResponse } from "next/server";
import { isSafeAdminRequest } from "@/lib/admin-request";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  if (!isSafeAdminRequest(req)) return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set("sz_session", "", { path: "/", maxAge: 0 });
  res.cookies.set("sz_session_fb", "", { path: "/", maxAge: 0 });
  return res;
}
