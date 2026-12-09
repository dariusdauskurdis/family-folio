import { describe, expect, it } from "vitest";
import { calendarSpan, osloDay } from "@/lib/duration";

describe("calendarSpan", () => {
  it("splits into years, months, weeks and days", () => {
    expect(calendarSpan("2021-10-22", "2026-12-09")).toEqual({ years: 5, months: 1, weeks: 2, days: 3 });
    expect(calendarSpan("2026-12-09", "2026-12-09")).toEqual({ years: 0, months: 0, weeks: 0, days: 0 });
    expect(calendarSpan("2025-12-09", "2026-12-09")).toEqual({ years: 1, months: 0, weeks: 0, days: 0 });
    expect(calendarSpan("2026-11-18", "2026-12-09")).toEqual({ years: 0, months: 0, weeks: 3, days: 0 });
  });

  it("borrows days from the previous month and handles month ends", () => {
    expect(calendarSpan("2026-01-31", "2026-02-28")).toEqual({ years: 0, months: 1, weeks: 0, days: 0 });
    expect(calendarSpan("2026-01-31", "2026-03-01")).toEqual({ years: 0, months: 1, weeks: 0, days: 1 });
    expect(calendarSpan("2025-12-20", "2026-01-05")).toEqual({ years: 0, months: 0, weeks: 2, days: 2 });
    expect(calendarSpan("2024-02-29", "2025-02-28")).toEqual({ years: 1, months: 0, weeks: 0, days: 0 });
  });

  it("rejects an end before the start", () => {
    expect(calendarSpan("2026-12-10", "2026-12-09")).toBeNull();
  });

  it("uses the Oslo calendar day", () => {
    expect(osloDay("2026-12-08T23:30:00Z")).toBe("2026-12-09");
  });
});
