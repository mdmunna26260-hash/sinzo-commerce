const DHAKA = "Asia/Dhaka";
const dateParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: DHAKA, year: "numeric", month: "numeric", day: "numeric",
});
const timeParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: DHAKA, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const displayDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", weekday: "long", day: "numeric", month: "long",
});

/** Calendar-day arithmetic in Dhaka, independent of the server/browser timezone. */
export function deliveryEstimates(now: Date = new Date()) {
  const parts = dateParts.formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const today = Date.UTC(value("year"), value("month") - 1, value("day"));
  const format = (days: number) => {
    const parts = displayDate.formatToParts(new Date(today + days * 86400000));
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
    return `${part("weekday")}, ${part("day")} ${part("month")}`;
  };
  return { inside: format(1), outside: format(2) };
}

/** Delay until the next Dhaka calendar day, with a small boundary cushion. */
export function delayUntilDhakaMidnight(now: Date = new Date()) {
  const parts = timeParts.formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const elapsed = ((value("hour") * 60 + value("minute")) * 60 + value("second")) * 1000 + now.getUTCMilliseconds();
  return 86400000 - elapsed + 50;
}
