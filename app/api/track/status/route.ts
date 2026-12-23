import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseOrderCode } from "@/lib/slug";
import { normalizeBDPhone, isValidBDPhone } from "@/lib/phone";
import { rateLimit } from "@/lib/auth";
import { getClientIp } from "@/lib/ua";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
const miss = "Order not found. Check your order code and mobile number.";

/* A knowledge-based lookup, NOT identity verification. Send only status; never
   return customer information, items, amounts, or expose the phone in a URL. */
export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!rateLimit("trackorder-burst:" + ip, 6, 60_000) || !rateLimit("trackorder-hour:" + ip, 30, 60 * 60_000)) {
    return NextResponse.json({ error: "Too many lookups. Please try again later." }, { status: 429, headers });
  }
  try {
    const body = await req.json();
    const code = typeof body?.code === "string" ? body.code.trim().slice(0, 64) : "";
    const phone = typeof body?.phone === "string" ? normalizeBDPhone(body.phone.slice(0, 64)) : "";
    const id = parseOrderCode(code);
    if (id == null || !Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647 || !isValidBDPhone(phone)) return NextResponse.json({ error: miss }, { status: 404, headers });
    const order = await db.order.findFirst({ where: { id, phone }, select: { code: true, status: true } });
    if (!order) return NextResponse.json({ error: miss }, { status: 404, headers });
    return NextResponse.json({ order: { code: order.code, status: order.status } }, { headers });
  } catch {
    return NextResponse.json({ error: "Could not check the order. Please try again." }, { status: 500, headers });
  }
}
