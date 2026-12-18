// Timed locks: the lengths offered in the picker, and the text for time left.

/** Lengths offered by "Lock AI Tools for a Set Time...", in minutes. */
export const DURATION_CHOICES: readonly number[] = [25, 50, 60, 90, 120, 180];

/** The longest timed lock, in minutes (one day). */
export const MAX_LOCK_MINUTES = 24 * 60;

const MINUTE_MS = 60_000;

/** "25 minutes", "1 hour", "1 hour 30 minutes". */
export function describeMinutes(minutes: number): string {
  const whole = Math.max(1, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  const hourText = hours === 0 ? "" : hours === 1 ? "1 hour" : `${hours} hours`;
  const minuteText = rest === 0 ? "" : rest === 1 ? "1 minute" : `${rest} minutes`;
  return [hourText, minuteText].filter((part) => part !== "").join(" ");
}

/** Short time left for the status bar: "1h 05m", "12m", "45s". */
export function formatRemaining(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/**
 * Reads a typed length: "45" (minutes), "45m", "2h", "1h30m", "1:30" or "1.5h".
 * Returns minutes, or undefined when the text isn't a length from 1 minute to a day.
 */
export function parseMinutes(text: string): number | undefined {
  const value = text.trim().toLowerCase().replace(/\s+/g, "");
  let minutes: number | undefined;
  let match: RegExpExecArray | null;
  if ((match = /^(\d+(?:\.\d+)?)(m|min|mins|minutes?)?$/.exec(value)) !== null) {
    minutes = Number(match[1]);
  } else if ((match = /^(\d+(?:\.\d+)?)(h|hr|hrs|hours?)$/.exec(value)) !== null) {
    minutes = Number(match[1]) * 60;
  } else if ((match = /^(\d+)(?:h|hr|hrs|hours?)(\d+)(?:m|min|mins|minutes?)?$/.exec(value)) !== null) {
    minutes = Number(match[1]) * 60 + Number(match[2]);
  } else if ((match = /^(\d+):([0-5]\d)$/.exec(value)) !== null) {
    minutes = Number(match[1]) * 60 + Number(match[2]);
  }
  if (minutes === undefined || !Number.isFinite(minutes)) {
    return undefined;
  }
  minutes = Math.round(minutes);
  return minutes >= 1 && minutes <= MAX_LOCK_MINUTES ? minutes : undefined;
}

/** When a lock of `minutes` started at `start` ends (milliseconds since 1970). */
export function endTime(start: number, minutes: number): number {
  return start + minutes * MINUTE_MS;
}
