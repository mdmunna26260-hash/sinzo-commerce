/** Store reporting uses the Dhaka calendar, regardless of server or browser TZ.
 * Database dates remain instants; these functions only compute/report boundaries. */
export const STORE_TIME_ZONE = "Asia/Dhaka";
const DAY = 86_400_000;
const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: STORE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function parts(date: Date) {
  const p: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) if (part.type !== "literal") p[part.type] = Number(part.value);
  return p;
}
export function dhakaDateKey(date: Date): string {
  const p = parts(date);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}
export function shiftDateKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY).toISOString().slice(0, 10);
}
/** Interpret a YYYY-MM-DD as local midnight in Dhaka, with IANA historical offsets. */
export function dhakaMidnight(key: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const [y, m, d] = key.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  if (new Date(wall).toISOString().slice(0, 10) !== key) return null;
  let utc = wall;
  for (let i = 0; i < 4; i++) {
    const p = parts(new Date(utc));
    const represented = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const correction = wall - represented;
    if (!correction) break;
    utc += correction;
  }
  const result = new Date(utc);
  const p = parts(result);
  return dhakaDateKey(result) === key && p.hour === 0 && p.minute === 0 && p.second === 0 ? result : null;
}
export function dhakaDayStart(date: Date, offset = 0): Date {
  const start = dhakaMidnight(shiftDateKey(dhakaDateKey(date), offset));
  if (!start) throw new Error("Invalid Dhaka day boundary");
  return start;
}
