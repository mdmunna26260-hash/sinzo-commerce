import { getSettings, envFallback } from "./settings";

/* Cloudflare Turnstile server-side verification.
   Returns true when the token is valid OR when Turnstile is not configured
   (graceful no-op so login keeps working if keys are removed). */
export async function verifyTurnstile(token: string | undefined | null, remoteIp?: string): Promise<boolean> {
  const s = envFallback(await getSettings());
  const secret = s.integrations?.turnstileSecretKey || "";
  if (!secret) return true; // not configured → don't block login
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (remoteIp) body.set("remoteip", remoteIp);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(8000),
    });
    const j = await r.json().catch(() => null);
    return !!j?.success;
  } catch {
    return false;
  }
}
