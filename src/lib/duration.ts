/** Calendar date (YYYY-MM-DD) in Oslo for an ISO timestamp. */
export function osloDay(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo" }).format(typeof iso === "string" ? new Date(iso) : iso);
}

export interface Span {
  years: number;
  months: number;
  weeks: number;
  days: number;
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-based

/**
 * Calendar time between two days (YYYY-MM-DD), as whole years, months, weeks and days:
 * 22 Oct 2021 → 9 Dec 2026 is 5 years, 1 month, 2 weeks, 3 days. A start on the 31st counts a
 * month as complete on the last day of a shorter month. Null when `to` is before `from`.
 */
export function calendarSpan(from: string, to: string): Span | null {
  const [fy, fm, fd] = from.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = to.split("-").map(Number) as [number, number, number];
  if (to < from) return null;
  let months = (ty - fy) * 12 + (tm - fm);
  let days = td - fd;
  if (days < 0 && td < daysInMonth(ty, tm)) {
    // Count from the start's day-of-month in the previous month (clamped to its length).
    months -= 1;
    const prev = tm === 1 ? daysInMonth(ty - 1, 12) : daysInMonth(ty, tm - 1);
    days = prev - Math.min(fd, prev) + td;
  } else if (days < 0) {
    days = 0; // `to` is the last day of a month shorter than the start day: a full month
  }
  return { years: Math.floor(months / 12), months: months % 12, weeks: Math.floor(days / 7), days: days % 7 };
}
