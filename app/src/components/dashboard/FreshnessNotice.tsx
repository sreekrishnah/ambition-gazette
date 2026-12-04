import React from "react";
import { formatDate } from "@/lib/format";

// A daily briefing older than this is no longer today's; the run is due every 24 hours, so allow some slack.
const STALE_AFTER_HOURS = 30;

/** What to tell the person when the briefing has stopped updating, or null while it is current. Pure. */
export function freshnessMessage(generatedAt: string | null, lastBatchStatus: string | null, now = new Date()): string | null {
  if (!generatedAt) return null;
  const ageHours = (now.getTime() - new Date(generatedAt).getTime()) / 3_600_000;
  if (!(ageHours >= STALE_AFTER_HOURS)) return null;
  const when = formatDate(generatedAt);
  const why = lastBatchStatus === "FAILED" ? " The automatic daily update did not finish, and it will try again." : "";
  return `These updates are from ${when}, not today.${why} Use Check now to look again.`;
}

/** Says plainly when the briefing is old, so a stale page is never mistaken for a quiet day. */
export function FreshnessNotice({ generatedAt, lastBatchStatus }: { generatedAt: string | null; lastBatchStatus: string | null }) {
  const message = freshnessMessage(generatedAt, lastBatchStatus);
  if (!message) return null;
  return (
    <p role="status" className="shrink-0 rounded-2xl border border-[#E8D5D2] bg-[#FCF4F3] px-4 py-3 text-[12px] text-[#5A554E] leading-relaxed">
      {message}
    </p>
  );
}
