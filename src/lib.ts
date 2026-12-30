/** The viewer's own calendar date as YYYY-MM-DD. */
export const localToday = () => new Date().toLocaleDateString("en-CA");

const dayFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

export function formatRange(start: string, end: string) {
  return start === end
    ? dayFormat.format(new Date(start))
    : dayFormat.formatRange(new Date(start), new Date(end));
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "2 days ago", "5 minutes ago", "now" */
export function timeAgo(at: number) {
  const seconds = Math.min(0, Math.round((at - Date.now()) / 1000));
  if (seconds > -60) return "just now";
  if (seconds > -3600) return relative.format(Math.trunc(seconds / 60), "minute");
  if (seconds > -86400) return relative.format(Math.trunc(seconds / 3600), "hour");
  return relative.format(Math.trunc(seconds / 86400), "day");
}
