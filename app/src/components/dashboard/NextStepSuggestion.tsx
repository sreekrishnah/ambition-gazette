"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Footprints } from "lucide-react";
import type { LoopAssumption } from "@/lib/ledger";

interface NextStepSuggestionProps {
  /** The action-loop entry for the assumption this item challenges; null while it loads or when there is none. */
  loopAssumption: LoopAssumption | null;
  loading: boolean;
  onAdd: (assumptionId: string, key: string) => Promise<void>;
}

/** The agent's suggested next step for a challenged assumption, with the one click that turns it into an action. */
export function NextStepSuggestion({ loopAssumption, loading, onAdd }: NextStepSuggestionProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loading) return <p className="mt-2 text-[11.5px] text-[#68645E] font-dm-sans">Working out what to do about this…</p>;
  if (!loopAssumption) return null;

  const [open] = loopAssumption.open;
  const suggestion = loopAssumption.suggestion;
  if (!open && !suggestion) {
    return loopAssumption.adviceUnavailable ? (
      <p className="mt-2 text-[11.5px] text-[#68645E] font-dm-sans">We could not work out a next step just now. Reopen this in a minute.</p>
    ) : null;
  }

  const add = async () => {
    if (!suggestion) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(loopAssumption.id, suggestion.key);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add this step.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 rounded-lg border border-[#E8D5D2] bg-[#FFFDFC] px-3 py-2 font-dm-sans">
      <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#701A23]">
        <Footprints className="w-4 h-4 shrink-0" aria-hidden="true" />
        {open ? "On your list" : "Suggested next step"}
      </p>
      {open ? (
        <p className="mt-1 text-[11.5px] text-[#2C2926]">
          {open.title} <span className="text-[#68645E]">({open.status.replace(/_/g, " ")})</span>{" "}
          <Link href="/actions" className="font-semibold text-[#701A23] underline-offset-2 hover:underline">Open next steps →</Link>
        </p>
      ) : (
        suggestion && (
          <>
            <p className="mt-1 text-[12px] font-semibold text-[#1A1918]">{suggestion.title}</p>
            <p className="mt-0.5 text-[11.5px] text-[#524E48]"><span className="font-semibold">First step:</span> {suggestion.firstStep}</p>
            <p className="mt-0.5 text-[11.5px] text-[#524E48]">
              <span className="font-semibold">You get:</span> {suggestion.expectedOutcome} (aim for {suggestion.dueInDays} day{suggestion.dueInDays === 1 ? "" : "s"})
            </p>
            <button type="button" disabled={busy} onClick={() => void add()} className="mt-2 rounded-xl bg-[#701A23] px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-60 cursor-pointer">
              {busy ? "Adding…" : "Add to my next steps"}
            </button>
            {error && <p role="alert" className="mt-1 text-[11px] text-[#B42318]">{error}</p>}
          </>
        )
      )}
    </div>
  );
}
