import { IST_TIMEZONE } from "./constants.js";

export interface ParsedOpenHours {
  startMinutes: number;
  endMinutes: number;
  wrapsMidnight: boolean;
}

const OPEN_HOURS_RE = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;

/** Parses "HH:MM-HH:MM" (24-hour clock), supporting past-midnight windows like "18:00-02:00". */
export function parseOpenHours(openHours: string): ParsedOpenHours | null {
  const match = OPEN_HOURS_RE.exec(openHours.trim());
  if (!match) return null;

  const sh = Number(match[1]);
  const sm = Number(match[2]);
  const eh = Number(match[3]);
  const em = Number(match[4]);

  if (
    sh < 0 ||
    sh > 23 ||
    sm < 0 ||
    sm > 59 ||
    eh < 0 ||
    eh > 24 ||
    em < 0 ||
    em > 59 ||
    (eh === 24 && em > 0)
  ) {
    return null;
  }

  const startMinutes = sh * 60 + sm;
  const endMinutes = eh * 60 + em;
  return {
    startMinutes,
    endMinutes,
    wrapsMidnight: endMinutes < startMinutes,
  };
}

/** Returns minutes since 00:00 in Asia/Kolkata (IST) for any Date instant. */
export function getMinutesInIST(now: Date): number {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIMEZONE,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  });
  const parts = formatter.formatToParts(now);
  const rawHour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  // Some Intl implementations return 24 for midnight with hour12: false.
  const hour = rawHour === 24 ? 0 : rawHour;
  return hour * 60 + minute;
}

/** Evaluates whether `now` falls inside `openHours` in Asia/Kolkata (half-open [start, end)). */
export function isWithinOpenHours(openHours: string, now: Date): boolean {
  const parsed = parseOpenHours(openHours);
  if (!parsed) {
    // Fail closed on unreadable/invalid opening hours.
    return false;
  }
  const current = getMinutesInIST(now);
  if (parsed.startMinutes === parsed.endMinutes) {
    // Identical start/end indicates 24-hour operation (e.g. 00:00-00:00).
    return true;
  }
  if (parsed.wrapsMidnight) {
    // e.g. 18:00-02:00 => open if current >= 18:00 OR current < 02:00.
    return current >= parsed.startMinutes || current < parsed.endMinutes;
  }
  return current >= parsed.startMinutes && current < parsed.endMinutes;
}

export interface OpenCheckInput {
  isOpen: boolean;
  openHours: string;
}

/**
 * Approved rule: a restaurant is open iff `isOpen === true` AND current IST time is inside `openHours`.
 */
export function isRestaurantOpen(
  restaurant: OpenCheckInput,
  now: Date = new Date(),
): boolean {
  if (!restaurant.isOpen) return false;
  return isWithinOpenHours(restaurant.openHours, now);
}

/** Resolves an injectable clock from optional SIM_CLOCK_ISO env var or real current time. */
export function resolveClock(simClockIso?: string | null): Date {
  if (simClockIso && simClockIso.trim().length > 0) {
    const parsed = new Date(simClockIso.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date();
}
