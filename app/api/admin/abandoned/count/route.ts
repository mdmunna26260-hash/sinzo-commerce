import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePerm } from "@/lib/admin-guard";
import { abandonedQueueWhere } from "@/lib/abandoned-queue";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const g = await requirePerm("marketing", req);
  if ("res" in g) return g.res;
  try {
    const count = await db.abandonedCheckout.count({ where: abandonedQueueWhere() });
    return NextResponse.json({ count }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Abandoned checkout count unavailable" }, { status: 500, headers: { "Cache-Control": "private, no-store" } });
  }
}
