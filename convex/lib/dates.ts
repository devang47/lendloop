// Loan dates are plain YYYY-MM-DD strings, so they compare correctly as text.
const DAY_MS = 24 * 60 * 60 * 1000;

export const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function isDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && toDay(ms) === value; // rejects 2026-02-30
}

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export const addDays = (day: string, days: number) => toDay(Date.parse(day) + days * DAY_MS);
