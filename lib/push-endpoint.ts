/* Web Push subscriptions are user supplied. Only browser-vendor push services
   are valid destinations; enforce this both on registration and at send time so
   previously stored hostile endpoints cannot make the server call arbitrary hosts. */
export function safePushEndpoint(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 900 || !value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || url.pathname === "/") return false;
    const host = url.hostname.toLowerCase();
    return host === "fcm.googleapis.com" || host === "android.googleapis.com" ||
      host === "updates.push.services.mozilla.com" || host === "web.push.apple.com" ||
      host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com");
  } catch { return false; }
}
