import { useEffect, useState } from "react";

import type { Expiry } from "@/models";

/**
 * The longest wait (ms) before the time is checked again: timers cannot wait longer than about 24 days, and they do not count the time a device sleeps.
 */
const MAX_WAIT = 60 * 60 * 1000;

/**
 * This hook tells whether a TQF has less than one day left (or is past its date).
 *
 * It expires when the day of its date starts, so one that expires tomorrow has less than a day left: agentix gives that date to a TQF that is finished, which then shows at once.
 * An open page notices when the last day starts.
 * @param expires The expiry. Only a date can expire, not a reason.
 */
export function useExpiring(expires: Expiry | null): boolean {
  const date = expires && "Date" in expires ? expires.Date : null;
  const [now, setNow] = useState(Date.now);

  const wait = date ? localMidnight(date, -1).getTime() - now : 0;

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(wait, MAX_WAIT)
    );
    return () => clearTimeout(timer);
  }, [wait]);

  return date !== null && wait <= 0;
}

/**
 * Get the local midnight at which a day starts.
 *
 * `new Date("2026-12-24")` is midnight in UTC instead, which can lie on the day before.
 * @param date The ISO date.
 * @param offset The number of days to add.
 */
export function localMidnight(date: string, offset = 0): Date {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day + offset);
}
