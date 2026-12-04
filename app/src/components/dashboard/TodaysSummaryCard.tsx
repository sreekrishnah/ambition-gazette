"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";
import { AISummaryItem } from "@/types/dashboard";
import type { ItemFeedbackType } from "@/types/api";
import { useSingleOpen } from "@/hooks/useSingleOpen";
import { onStoryFocus, takePendingStory } from "@/lib/agentFocus";
import { api } from "@/lib/api";
import type { ActionLoop } from "@/lib/ledger";
import { EventRow } from "./EventRow";
import { NextStepSuggestion } from "./NextStepSuggestion";

interface TodaysSummaryCardProps {
  searchQuery?: string;
  onClearSearch?: () => void;
  items: AISummaryItem[];
  dashboardState: "no_ambition" | "no_developments" | "ready" | null;
  setAsideCount?: number;
  pendingIds: Set<string>;
  actionError: string | null;
  onToggleTrack: (item: AISummaryItem) => void;
  relevantIds: Set<string>;
  onFeedback: (item: AISummaryItem, feedbackType: ItemFeedbackType) => void;
  answeredAssumptionIds: Set<string>;
  pipelineRunning?: boolean;
}

export function TodaysSummaryCard({
  searchQuery = "",
  onClearSearch,
  items,
  dashboardState,
  setAsideCount = 0,
  pendingIds,
  actionError,
  onToggleTrack,
  relevantIds,
  onFeedback,
  answeredAssumptionIds,
  pipelineRunning = false,
}: TodaysSummaryCardProps) {
  const { openId, toggle, open } = useSingleOpen();

  // The suggested next steps are worked out only once someone opens a challenged item, so the page itself loads without model calls.
  const [loop, setLoop] = useState<ActionLoop | null>(null);
  const [loopLoading, setLoopLoading] = useState(false);
  const loopRequested = useRef(false);
  const wantsLoop = items.find((i) => i.id === openId)?.assumption?.effect === "challenges";
  useEffect(() => {
    if (!wantsLoop || loopRequested.current) return;
    loopRequested.current = true;
    setLoopLoading(true);
    api.getActionLoop()
      .then(setLoop)
      .catch(() => { loopRequested.current = false; })
      .finally(() => setLoopLoading(false));
  }, [wantsLoop]);
  const addNextStep = async (assumptionId: string, key: string) => {
    await api.addLoopAction({ assumptionId, key });
    setLoop(await api.getActionLoop());
  };
  const loopFor = (item: AISummaryItem) => loop?.ambitions.flatMap((a) => a.assumptions).find((a) => a.id === item.assumption?.id) ?? null;
  // The story the voice agent is discussing: it is opened, scrolled to and outlined for a moment.
  const [focusStoryId, setFocusStoryId] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  useEffect(() => {
    const pending = takePendingStory();
    if (pending) setFocusStoryId(pending);
    return onStoryFocus(setFocusStoryId);
  }, []);

  useEffect(() => {
    if (!focusStoryId) return;
    const target = items.find((i) => i.storyId === focusStoryId);
    if (!target) return;
    setFocusStoryId(null);
    open(target.id);
    setFlashId(target.id);
  }, [focusStoryId, items, open]);

  useEffect(() => {
    if (!flashId) return;
    // Wait a frame so the row has started to expand before it is scrolled to.
    const frame = requestAnimationFrame(() =>
      document.getElementById(`story-${flashId}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
    const timer = setTimeout(() => setFlashId(null), 3500);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [flashId]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item: AISummaryItem) => {
      const titleMatch = item.title.toLowerCase().includes(q);
      const summaryMatch = item.summary.toLowerCase().includes(q);
      const sourceMatch = item.sources?.some((s) => s.name.toLowerCase().includes(q)) ?? false;
      return titleMatch || summaryMatch || sourceMatch;
    });
  }, [searchQuery, items]);

  const needAttention = items.filter((i) => i.attention === "act" && !(i.assumption && answeredAssumptionIds.has(i.assumption.id))).length;
  const worthKnowing = items.filter((i) => i.attention === "know").length;
  const attentionLine =
    items.length === 0
      ? ""
      : needAttention > 0
        ? `${needAttention} need${needAttention === 1 ? "s" : ""} attention · ${worthKnowing} worth knowing`
        : `Nothing needs attention · ${worthKnowing} worth knowing`;

  return (
    <section className="bg-white border border-[#ECE7DF] rounded-2xl p-4 sm:p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex flex-col">
      {attentionLine ? (
        <p className="text-[11.5px] text-[#68645E] font-dm-sans mb-1">{attentionLine}</p>
      ) : null}

      {actionError && (
        <p role="alert" className="mt-2 text-[11px] text-[#B42318] font-dm-sans">
          {actionError}
        </p>
      )}

      {/* 2. Summaries List */}
      <div className="flex flex-col gap-1 mt-2">
        {items.length === 0 ? (
          <div className="py-12 text-center text-[#68645E] px-4 font-dm-sans">
            <div className="w-10 h-10 rounded-full bg-[#FAF4ED] border border-[#ECDDC6] text-[#701A23] flex items-center justify-center mx-auto mb-3">
              <FileText className="w-5 h-5 text-[#701A23]" />
            </div>
            {dashboardState === "no_ambition" ? (
              <>
                <h4 className="text-[12.5px] font-semibold text-[#1A1918] mb-1 font-sans">
                  Set Your First Ambition
                </h4>
                <p className="text-xs text-[#7A746C] max-w-[340px] mx-auto mb-4 leading-relaxed">
                  Tell us what you are working towards and we will connect real-world developments to it.
                </p>
                <Link
                  href="/ambition"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#701A23] text-white text-xs font-medium hover:bg-[#58141B] transition shadow-xs"
                >
                  <span>Set Your Ambition</span>
                  <span>&rarr;</span>
                </Link>
              </>
            ) : pipelineRunning ? (
              <>
                <h4 className="text-[12.5px] font-semibold text-[#1A1918] mb-1 font-sans">Collecting your first updates</h4>
                <p className="text-xs text-[#7A746C] max-w-[340px] mx-auto leading-relaxed">
                  We are reading this week&apos;s news and checking it against your goal. This takes a few minutes. You can leave this page open; the results appear here by themselves.
                </p>
              </>
            ) : setAsideCount > 0 ? (
              <>
                <h4 className="text-[12.5px] font-semibold text-[#1A1918] mb-1 font-sans">
                  Nothing today changed your plan
                </h4>
                <p className="text-xs text-[#7A746C] max-w-[340px] mx-auto leading-relaxed">
                  {setAsideCount} recent development{setAsideCount === 1 ? " was" : "s were"} checked and set aside
                  because none touch your goals. Your Lens shows what they were.
                </p>
              </>
            ) : (
              <>
                <h4 className="text-[12.5px] font-semibold text-[#1A1918] mb-1 font-sans">
                  Nothing Relevant Found Yet
                </h4>
                <p className="text-xs text-[#7A746C] max-w-[340px] mx-auto mb-4 leading-relaxed">
                  No developments linked to your ambitions have been found yet. Use Refresh developments above to look again.
                </p>
                <Link
                  href="/ambitions"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#701A23] text-white text-xs font-medium hover:bg-[#58141B] transition shadow-xs"
                >
                  <span>Refine Ambition Scope</span>
                  <span>&rarr;</span>
                </Link>
              </>
            )}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-10 text-center text-[#68645E]">
            <p className="text-xs sm:text-[12px]">
              No developments match &ldquo;{searchQuery}&rdquo;.
            </p>
            {onClearSearch && (
              <button
                type="button"
                onClick={onClearSearch}
                className="mt-2.5 text-xs font-semibold text-[#701A23] hover:underline cursor-pointer font-dm-sans"
              >
                Clear filter
              </button>
            )}
          </div>
        ) : (
          filteredItems.map((item) => (
            <div
              key={item.id}
              id={`story-${item.id}`}
              className={`scroll-mt-24 rounded-xl transition-shadow duration-500 ${flashId === item.id ? "ring-2 ring-[#701A23]/40 shadow-md" : ""}`}
            >
              <EventRow
                item={item}
                open={openId === item.id}
                onToggle={() => toggle(item.id)}
                pending={pendingIds.has(item.id)}
                markedRelevant={relevantIds.has(item.id)}
                nextStep={item.assumption?.effect === "challenges" ? <NextStepSuggestion loopAssumption={loopFor(item)} loading={loopLoading} onAdd={addNextStep} /> : undefined}
                onToggleTrack={onToggleTrack}
                onFeedback={onFeedback}
              />
            </div>
          ))
        )}
      </div>
    </section>
  );
}
