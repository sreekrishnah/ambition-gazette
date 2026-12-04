"use client";

import React, { useState } from "react";
import api from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { ActionCommitment } from "@/types/api";

const choices = [
  { value: "continue", text: "Keep going" },
  { value: "change", text: "Change it" },
  { value: "close", text: "Close it" },
] as const;

/** Asks the person to decide what to do about new reports on an action they are working on. */
export function ReassessPrompt({ commitment, done }: { commitment: ActionCommitment; done: () => Promise<void> }) {
  const trigger = commitment.reassessment;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!trigger) return null;

  const submit = async (recommendation: (typeof choices)[number]["value"]) => {
    setBusy(true);
    try {
      await api.reassessCommitment(commitment.id, { recommendation, reason: reason.trim(), developmentId: trigger.developmentId });
      setError(null);
      await done();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your decision.");
    } finally {
      setBusy(false);
    }
  };

  const id = `reassess-${commitment.id}`;
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="mt-2 rounded-xl border border-[#E8C9A0] bg-[#FFF8EE] p-4">
      <p id={`${id}-title`} className="text-sm font-semibold text-[#1A1918]">
        New reports since you started this: keep going, change the plan, or close it?
      </p>
      <p className="mt-1 text-xs text-[#68645E]">
        Latest: {trigger.headline} ({formatDate(trigger.occurredAt)})
      </p>
      <label htmlFor={`${id}-reason`} className="mt-3 block text-xs font-medium text-[#68645E]">
        Why? (at least 3 characters)
      </label>
      <input
        id={`${id}-reason`}
        value={reason}
        maxLength={1200}
        onChange={(e) => setReason(e.target.value)}
        className="mt-1 w-full rounded-lg border border-[#ECE7DF] bg-white px-3 py-2 text-sm"
      />
      {error && (
        <p role="alert" className="mt-2 text-xs text-[#9B1C1C]">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {choices.map((c) => (
          <button
            key={c.value}
            type="button"
            disabled={busy || reason.trim().length < 3}
            onClick={() => void submit(c.value)}
            className="rounded-full border border-[#701A23] px-4 py-1.5 text-xs font-semibold text-[#701A23] hover:bg-[#701A23] hover:text-white transition disabled:opacity-50 cursor-pointer"
          >
            {c.text}
          </button>
        ))}
      </div>
    </div>
  );
}
