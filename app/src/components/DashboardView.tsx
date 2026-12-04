"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useDashboard } from "@/hooks/useDashboard";
import { usePlanStatus } from "@/hooks/usePlanStatus";
import { useAuthGuard } from "@/hooks/useAuthGuard";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { PlanStatusHero } from "@/components/dashboard/PlanStatusHero";
import { EvidenceLedger } from "@/components/dashboard/EvidenceLedger";
import { DashboardSection } from "@/components/dashboard/DashboardSection";
import { SectionNav } from "@/components/dashboard/SectionNav";
import { HeroBanner } from "@/components/dashboard/HeroBanner";
import { TodaysSummaryCard } from "@/components/dashboard/TodaysSummaryCard";
import { AgentWidget } from "@/components/dashboard/AgentWidget";
import { TrackedStoriesWidget } from "@/components/dashboard/TrackedStoriesWidget";
import { RelevantItemsWidget } from "@/components/dashboard/RelevantItemsWidget";
import { LensPanel } from "@/components/dashboard/LensPanel";
import { FreshnessNotice } from "@/components/dashboard/FreshnessNotice";
import { LearningStrip } from "@/components/dashboard/LearningStrip";
import { PersonalizeModal } from "@/components/dashboard/PersonalizeModal";
import { DashboardSkeleton } from "@/components/dashboard/DashboardSkeleton";
import { DashboardErrorState } from "@/components/dashboard/DashboardErrorState";

// The page opens on today's updates: the part that gives value first.
const SECTION_IDS = ["briefing", "plan-status", "stories", "lens"] as const;

export default function DashboardView() {
  useAuthGuard();

  const {
    searchQuery,
    setSearchQuery,
    isPersonalizeOpen,
    setIsPersonalizeOpen,
    state,
    pipelineRunning,
    fullName,
    freshness,
    trackedStories,
    summaryData,
    lens,
    pendingIds,
    actionError,
    isLoading,
    error,
    retry,
    refresh,
    toggleItemTrack,
    untrackStory,
    sendItemFeedback,
    relevantIds,
    restoreHidden,
  } = useDashboard();
  const { plan, deciding, reload: reloadPlan, decide } = usePlanStatus();
  // Someone with no goal has nothing to see here, so send them straight to setup instead of asking them to find the button.
  useEffect(() => {
    if (state === "no_ambition") window.location.replace("/ambition");
  }, [state]);
  // A stable assumption has been answered or was never in doubt, so its old evidence no longer needs attention.
  const answeredAssumptionIds = useMemo(
    () => new Set((plan?.ambitions ?? []).flatMap((a) => a.assumptions).filter((a) => a.state === "stable").map((a) => a.id)),
    [plan],
  );
  const needAttention = summaryData.filter((i) => i.attention === "act" && !(i.assumption && answeredAssumptionIds.has(i.assumption.id))).length;
  // A new user has nothing followed and nothing set aside, so those two tabs would only be empty pages to puzzle over.
  // They stay visible while loading so that returning users never see the tab bar jump.
  const hasActivity = isLoading || summaryData.length > 0 || trackedStories.length > 0 || (lens?.setAside ?? 0) > 0;
  const sections = [
    { id: "briefing", label: "Today's updates" },
    { id: "plan-status", label: "Is my plan on track?", badge: needAttention },
    ...(hasActivity ? [{ id: "stories", label: "Stories I follow" }, { id: "lens", label: "What we left out" }] : []),
  ];
  const [activeSection, setActiveSection] = useState<string>(SECTION_IDS[0]);
  const refreshAll = () => {
    refresh();
    void reloadPlan();
  };

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#FAF8F5] text-[#1A1918] flex flex-col md:flex-row antialiased selection:bg-[#701A23]/15 selection:text-[#701A23] font-dm-sans">
      {/* 1. Left Sidebar Navigation */}
      <DashboardSidebar activeNav="home" />

      {/* 2. Main Content Area */}
      <main className="flex-1 h-full overflow-y-auto min-w-0 px-3.5 sm:px-6 lg:px-8 py-3.5 sm:py-5 pb-24 md:pb-8 flex flex-col gap-4 sm:gap-6 max-w-[1400px]">
        {/* Top Header: Search & User Controls */}
        <div className="shrink-0">
          <DashboardHeader
            searchQuery={searchQuery}
            onSearchChange={(q) => {
              setSearchQuery(q);
              if (q.trim()) setActiveSection("briefing");
            }}
            onPipelineComplete={refreshAll}
            pipelineRunning={pipelineRunning}
          />
        </div>

        {/* Hero Section Banner */}
        <div className="shrink-0">
          <HeroBanner fullName={fullName} />
        </div>

        <FreshnessNotice generatedAt={freshness.generatedAt} lastBatchStatus={freshness.lastBatchStatus} />

        {plan && plan.ambitions.length > 0 && plan.totals.assumptions === 0 && (
          <div role="status" className="shrink-0 rounded-2xl border border-[#E8D5D2] bg-[#FCF4F3] px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-sans text-[14.5px] sm:text-[16px] font-bold text-[#1A1918]">Last step: tell us what your goal depends on</p>
              <p className="mt-0.5 text-[11.5px] sm:text-[12px] text-[#5A554E] leading-relaxed">
                Example: &ldquo;Rooftop solar subsidies continue through 2027.&rdquo; We watch the news for these and warn you when one may no longer be true. Until you add some, you only see general news.
              </p>
            </div>
            <Link href="/ambitions" className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-full bg-[#701A23] px-5 py-2 text-xs font-semibold text-white hover:bg-[#58141B]">
              Add them in 1 minute <span aria-hidden="true">&rarr;</span>
            </Link>
          </div>
        )}

        <div className="shrink-0">
          <SectionNav sections={sections} active={activeSection} onChange={setActiveSection} />
        </div>

        {activeSection === "plan-status" && (
          <>
            <DashboardSection id="plan-status" title="Is my plan on track?">
              <PlanStatusHero plan={plan} deciding={deciding} onDecide={decide} />
            </DashboardSection>
            <DashboardSection id="evidence" title="The evidence, and what to do next">
              <EvidenceLedger />
            </DashboardSection>
          </>
        )}

        {activeSection !== "plan-status" && isLoading && <DashboardSkeleton />}
        {activeSection !== "plan-status" && !isLoading && error && <DashboardErrorState message={error} onRetry={retry} />}

        {!isLoading && !error && activeSection === "briefing" && (
          <DashboardSection id="briefing" title="Today's updates">
            <TodaysSummaryCard
              setAsideCount={lens?.setAside ?? 0}
              searchQuery={searchQuery}
              onClearSearch={() => setSearchQuery("")}
              items={summaryData}
              dashboardState={state}
              pendingIds={pendingIds}
              actionError={actionError}
              onToggleTrack={toggleItemTrack}
              relevantIds={relevantIds}
              onFeedback={sendItemFeedback}
              answeredAssumptionIds={answeredAssumptionIds}
              pipelineRunning={pipelineRunning}
            />
          </DashboardSection>
        )}

        {!isLoading && !error && activeSection === "stories" && (
          <DashboardSection id="stories" title="Stories I follow">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              <TrackedStoriesWidget stories={trackedStories} pendingIds={pendingIds} onUntrack={untrackStory} />
              <RelevantItemsWidget items={summaryData} />
            </div>
          </DashboardSection>
        )}

        {!isLoading && !error && activeSection === "lens" && (
          <DashboardSection id="lens" title="What we left out">
            <LearningStrip lens={lens} />
            <LensPanel lens={lens} pendingIds={pendingIds} onRestore={restoreHidden} />
          </DashboardSection>
        )}
      </main>

      <AgentWidget />

      <PersonalizeModal
        isOpen={isPersonalizeOpen}
        onClose={() => setIsPersonalizeOpen(false)}
      />
    </div>
  );
}
