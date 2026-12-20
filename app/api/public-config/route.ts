import { NextResponse } from "next/server";
import { getSettings, envFallback } from "@/lib/settings";

export const dynamic = "force-dynamic";

/* Public, non-sensitive config for client widgets (e.g. Turnstile site key).
   Only whitelisted keys are exposed — never tokens/secrets. */
export async function GET() {
  const s = envFallback(await getSettings());
  return NextResponse.json({
    turnstileSiteKey: s.integrations?.turnstileSiteKey || "",
  });
}
