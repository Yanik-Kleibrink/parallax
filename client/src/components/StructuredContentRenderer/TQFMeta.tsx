import { type ReactNode } from "react";
import { Alarm } from "react-bootstrap-icons";

import type { Expiry } from "@/models";

import { localMidnight } from "./useExpiring";

import "./TQFMeta.scss";

/**
 * This component renders the line at the top of a TQF: its topic on the left and, to the right of it, when it expires.
 *
 * It comes after the content of the card, like the X (see TQF in StructuredContentRenderer.tsx).
 * @param topic The rendered topic, if the TQF has one.
 * @param expires The expiry, if the TQF has one.
 */
export function TQFMeta({
  topic,
  expires,
}: {
  topic: ReactNode;
  expires: Expiry | null;
}) {
  return (
    <div className="structured-content__tqf__meta">
      {topic && (
        <span className="structured-content__tqf__meta__topic">{topic}</span>
      )}
      {expires && (
        <span
          className="structured-content__tqf__meta__expiry"
          title={"Date" in expires ? expires.Date : expires.Reason}
        >
          <Alarm aria-label="Expires" />
          <span>
            {"Date" in expires ? formatDate(expires.Date) : expires.Reason}
          </span>
        </span>
      )}
    </div>
  );
}

/**
 * Format an ISO date for display, with the year only if it is not the current one.
 * @param date The date, e.g. "2026-12-24".
 * @returns The date in the locale of the browser, e.g. "24 Dec".
 */
function formatDate(date: string): string {
  const day = localMidnight(date);
  return day.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year:
      day.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}
