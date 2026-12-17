/**
 * AURA Capital daily paper summary clock.
 * 16:15 America/New_York is after the NYSE cash close and outside the
 * daylight-saving gap (02:00–03:00) and overlap (01:00–02:00).
 * A local time that does not exist, or that exists twice, is not a schedule slot.
 */

export const CAPITAL_DAILY_SUMMARY_TIMEZONE = "America/New_York";
export const CAPITAL_DAILY_SUMMARY_LOCAL_TIME = "16:15";

export interface CapitalDailySummaryDecision {
  timezone: typeof CAPITAL_DAILY_SUMMARY_TIMEZONE;
  localTime: typeof CAPITAL_DAILY_SUMMARY_LOCAL_TIME;
  nyDate: string;
  due: boolean;
  dedupeKey: string;
  scheduledAt: string | null;
}

export function capitalNewYorkCivil(now: Date): { date: string; hour: number; minute: number } {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: CAPITAL_DAILY_SUMMARY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(now)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  let hour = Number(bag.hour);
  if (hour === 24) hour = 0;
  return {
    date: `${bag.year}-${bag.month}-${bag.day}`,
    hour,
    minute: Number(bag.minute),
  };
}

/** UTC instant for a New York civil time. Null when the local time is skipped or repeated. */
export function capitalZonedInstant(nyDate: string, hhmm: string): string | null {
  const [year, month, day] = nyDate.split("-").map(Number);
  const [hour, minute] = hhmm.split(":").map(Number);
  if (![year, month, day, hour, minute].every((n) => Number.isInteger(n))) return null;
  const hits: number[] = [];
  for (let offsetMin = -12 * 60; offsetMin <= 14 * 60; offsetMin += 15) {
    const utcMs = Date.UTC(year, month - 1, day, hour, minute) - offsetMin * 60_000;
    const civil = capitalNewYorkCivil(new Date(utcMs));
    if (civil.date === nyDate && civil.hour === hour && civil.minute === minute && !hits.includes(utcMs)) {
      hits.push(utcMs);
    }
  }
  if (hits.length !== 1) return null;
  return new Date(hits[0]).toISOString();
}

export function capitalDailySummaryDecision(now: Date): CapitalDailySummaryDecision {
  const civil = capitalNewYorkCivil(now);
  const [hour, minute] = CAPITAL_DAILY_SUMMARY_LOCAL_TIME.split(":").map(Number);
  const scheduledAt = capitalZonedInstant(civil.date, CAPITAL_DAILY_SUMMARY_LOCAL_TIME);
  const due = scheduledAt != null && civil.hour * 60 + civil.minute >= hour * 60 + minute;
  return {
    timezone: CAPITAL_DAILY_SUMMARY_TIMEZONE,
    localTime: CAPITAL_DAILY_SUMMARY_LOCAL_TIME,
    nyDate: civil.date,
    due,
    dedupeKey: `daily|${civil.date}`,
    scheduledAt,
  };
}
