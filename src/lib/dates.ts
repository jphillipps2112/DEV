/**
 * Today's date in a time zone, as midnight UTC — the same form due dates and ship dates are
 * stored in. A job due "Dec 10" is late only once it is Dec 11 where the shop is.
 */
export function todayIn(timeZone = "UTC", now = new Date()): Date {
  // en-CA formats as YYYY-MM-DD
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return new Date(`${ymd}T00:00:00.000Z`);
}

/** Whether a string is a time zone this server knows. */
export function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Time zones offered in Company settings. Any valid zone is accepted; these are the common ones. */
export const COMMON_TIME_ZONES: { value: string; label: string }[] = [
  { value: "America/New_York", label: "Eastern (New York, Toronto)" },
  { value: "America/Chicago", label: "Central (Chicago, Dallas)" },
  { value: "America/Denver", label: "Mountain (Denver)" },
  { value: "America/Phoenix", label: "Arizona (Phoenix)" },
  { value: "America/Los_Angeles", label: "Pacific (Los Angeles, Vancouver)" },
  { value: "America/Anchorage", label: "Alaska" },
  { value: "Pacific/Honolulu", label: "Hawaii" },
  { value: "America/Halifax", label: "Atlantic (Halifax)" },
  { value: "America/Mexico_City", label: "Mexico City" },
  { value: "Europe/London", label: "London" },
  { value: "Europe/Berlin", label: "Central Europe (Berlin)" },
  { value: "UTC", label: "UTC" },
];

/** Minutes a time zone is ahead of UTC at a given moment (e.g. -300 for New York in winter). */
function zoneOffsetMinutes(timeZone: string, at: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** "2026-12-11T08:00" on the shop's clock → the moment it names. Invalid input gives null. */
export function zonedInputToDate(local: string, timeZone = "UTC"): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const guess = new Date(`${local}:00Z`);
  if (Number.isNaN(guess.getTime())) return null;
  const first = new Date(guess.getTime() - zoneOffsetMinutes(timeZone, guess) * 60_000);
  // Second pass settles times near a daylight-saving change.
  return new Date(guess.getTime() - zoneOffsetMinutes(timeZone, first) * 60_000);
}

/** A moment as "2026-12-11T08:00" on the shop's clock, for a datetime-local input. */
export function dateToZonedInput(at: Date, timeZone = "UTC") {
  return new Date(at.getTime() + zoneOffsetMinutes(timeZone, at) * 60_000).toISOString().slice(0, 16);
}

/** "Dec 11, 8:05 AM" on the shop's clock. */
export function fmtDateTime(at: Date, timeZone = "UTC") {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at);
}

/** "8:05 AM" on the shop's clock. */
export function fmtClock(at: Date, timeZone = "UTC") {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
}
