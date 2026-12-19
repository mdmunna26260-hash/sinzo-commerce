import { NextResponse } from "next/server";
import { isSafeAdminRequest } from "./admin-request";
import { getSessionUser, can, verifySessionToken, tokenFromRequest, SessionUser } from "./auth";

// Accepts session via httpOnly cookie (production) OR Bearer/?t= token (preview fallback).
export async function requirePerm(perm: string | null, req?: Request): Promise<{ user: SessionUser } | { res: NextResponse }> {
  if (req && !isSafeAdminRequest(req)) return { res: NextResponse.json({ error: "Invalid request origin" }, { status: 403 }) };
  let user = await getSessionUser(req);
  if (!user) {
    const t = tokenFromRequest(req);
    user = await verifySessionToken(t);
  }
  if (!user) return { res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (perm && !can(user, perm)) return { res: NextResponse.json({ error: "Forbidden — insufficient role permissions" }, { status: 403 }) };
  return { user };
}
