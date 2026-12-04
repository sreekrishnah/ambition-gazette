"use client";

import React, { useEffect, useState } from "react";
import api from "@/lib/api";
import type {
  TimelineDevelopment,
  ExplainImpactPathResponse,
  TenantImpactRecord,
  CrossFounderPulseData,
} from "@/types/api";
import type { AISummaryItem } from "@/types/dashboard";
import { CONTINUITY_LABELS } from "@/lib/labels";
import { dayOfMonth, monthShort } from "@/lib/format";

interface PropagationGraphProps {
  item: AISummaryItem;
}

/** Renders when there is enough linkage to trace impacts. */
export function canShowPropagation(item: AISummaryItem): boolean {
  return Boolean(
    (item.whyItMatters && item.ambitionTitle && item.sources.length > 0) ||
    item.developmentId
  );
}

function Node({
  label,
  badge,
  tone,
  children,
}: {
  label: string;
  badge?: string;
  tone: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`w-full min-w-0 rounded-xl border px-3.5 py-3 ${tone}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[9px] font-semibold uppercase tracking-wide opacity-75 font-dm-sans">
          {label}
        </p>
        {badge && (
          <span className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[8.5px] font-medium tracking-wide font-dm-sans bg-black/5 dark:bg-white/10">
            {badge}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

function Edge({ label, sublabel }: { label: string; sublabel?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-0.5 text-[#948E85]" aria-hidden="true">
      <span className="h-2.5 w-px bg-[#D9D2C6]" />
      <span className="text-[9px] font-medium leading-tight font-dm-sans px-2 text-center">
        {label}
      </span>
      {sublabel && (
        <span className="text-[8px] opacity-75 font-dm-sans text-center">{sublabel}</span>
      )}
      <span className="h-2.5 w-px bg-[#D9D2C6]" />
    </div>
  );
}

// Earlier developments of the same story, read from the stored timeline.
function StoryTimeline({ storyId, currentId }: { storyId: string; currentId?: string }) {
  const [developments, setDevelopments] = useState<TimelineDevelopment[]>([]);

  useEffect(() => {
    let active = true;
    api
      .getStoryTimeline(storyId)
      .then((res) => active && setDevelopments(res.developments))
      .catch(() => active && setDevelopments([]));
    return () => {
      active = false;
    };
  }, [storyId]);

  if (developments.length < 2) return null;

  return (
    <div className="mt-3.5 pt-3 border-t border-[#E8E2D8]">
      <p className="text-[9.5px] font-semibold uppercase tracking-wide text-[#948E85] font-dm-sans">
        Story so far: {developments.length} developments
      </p>
      <ol className="mt-1.5 space-y-1.5 border-l border-[#D9D2C6] pl-3">
        {developments.map((d) => {
          const day = dayOfMonth(d.occurredAt);
          const month = monthShort(d.occurredAt);
          return (
            <li
              key={d.id}
              className={`text-[10.5px] leading-snug font-dm-sans ${
                d.id === currentId ? "font-semibold text-[#701A23]" : "text-[#4A4742]"
              }`}
            >
              <span className="text-[#948E85]">{day && month ? `${day} ${month}` : ""}</span>{" "}
              {d.continuity ? `${CONTINUITY_LABELS[d.continuity]}: ` : ""}
              {d.headline}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function getAssumptionEdgeLabel(effect?: string): { label: string; sublabel?: string } {
  switch (effect) {
    case "challenges":
      return { label: "challenges assumption", sublabel: "stated dependency stressed" };
    case "supports":
      return { label: "supports assumption", sublabel: "market factor favorable" };
    case "opportunity":
      return { label: "creates opportunity for", sublabel: "strategic opening" };
    default:
      return { label: "affects assumption", sublabel: "directional effect not established" };
  }
}

export function PropagationGraph({ item }: PropagationGraphProps) {
  const [explainResult, setExplainResult] = useState<ExplainImpactPathResponse | null>(null);
  const [tenantImpacts, setTenantImpacts] = useState<TenantImpactRecord[] | null>(null);
  const [pulse, setPulse] = useState<CrossFounderPulseData | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [hasQueried, setHasQueried] = useState(false);

  useEffect(() => {
    let active = true;
    if (item.developmentId && item.ambitionId) {
      setLoadingGraph(true);
      setHasQueried(true);
      Promise.allSettled([
        api.getExplainImpactPath(item.developmentId, item.ambitionId),
        api.getCrossFounderPulse(item.developmentId),
      ]).then(([explainRes, pulseRes]) => {
        if (!active) return;
        if (explainRes.status === "fulfilled" && explainRes.value.success) {
          setExplainResult(explainRes.value);
        } else {
          setExplainResult(null);
        }
        if (pulseRes.status === "fulfilled" && pulseRes.value.success) {
          setPulse(pulseRes.value.pulse);
        }
        setLoadingGraph(false);
      });
    } else if (item.developmentId) {
      setLoadingGraph(true);
      setHasQueried(true);
      Promise.allSettled([
        api.getGraphImpacts(item.developmentId),
        api.getCrossFounderPulse(item.developmentId),
      ]).then(([impactsRes, pulseRes]) => {
        if (!active) return;
        if (impactsRes.status === "fulfilled" && impactsRes.value.success && impactsRes.value.impacts) {
          setTenantImpacts(impactsRes.value.impacts);
        } else {
          setTenantImpacts(null);
        }
        if (pulseRes.status === "fulfilled" && pulseRes.value.success) {
          setPulse(pulseRes.value.pulse);
        }
        setLoadingGraph(false);
      });
    }
    return () => {
      active = false;
    };
  }, [item.developmentId, item.ambitionId]);

  const day = dayOfMonth(item.occurredAt);
  const month = monthShort(item.occurredAt);
  const shortDate = day && month ? `${day} ${month}` : null;

  // Extract structured trace details from Relate explainResult or tenantImpacts
  const explainDirect =
    explainResult?.impactPaths?.find((p) => p.impactType === "direct") ||
    explainResult?.impactPaths?.[0] ||
    null;
  const explainPropagated =
    explainResult?.impactPaths?.find((p) => p.impactType === "propagated" || p.propagationEdge != null) ||
    null;

  const tenantDirect =
    tenantImpacts?.find((i) => i.impactType === "direct") ||
    tenantImpacts?.[0] ||
    null;
  const tenantPropagated =
    tenantImpacts?.find((i) => i.impactType === "propagated") ||
    null;

  const headline =
    explainResult?.development?.headline ||
    tenantImpacts?.[0]?.developmentHeadline ||
    item.title;

  const publisher =
    explainResult?.development?.sourcePublisher ||
    tenantImpacts?.[0]?.sourcePublisher ||
    (item.sources.length > 0 ? item.sources.map((s) => s.name).join(", ") : null);

  const directFactorName: string | null =
    explainDirect?.directFactor?.name ||
    tenantDirect?.directFactorName ||
    null;

  const directMechanism: string | null =
    explainDirect?.directFactor?.mechanism ||
    tenantDirect?.directEvidence?.mechanism ||
    null;

  const directConfidence: number | null =
    explainDirect?.directFactor?.confidence != null
      ? Math.round(explainDirect.directFactor.confidence * 100)
      : tenantDirect?.directEvidence?.confidence != null
      ? Math.round(tenantDirect.directEvidence.confidence * 100)
      : null;

  const directTier: string =
    explainDirect?.directFactor?.evidenceTier ||
    tenantDirect?.directEvidence?.evidenceTier ||
    "Verified";

  const effect: string =
    explainDirect?.effect ||
    tenantDirect?.effect ||
    "challenges";

  const hasPropagation = Boolean(
    explainPropagated?.propagationEdge ||
    tenantPropagated?.propagationEvidence?.mechanism
  );

  const propFactorName: string | null =
    explainPropagated?.propagationEdge?.targetFactorName ||
    tenantPropagated?.affectedFactorName ||
    null;

  const propMechanism: string | null =
    explainPropagated?.propagationEdge?.mechanism ||
    tenantPropagated?.propagationEvidence?.mechanism ||
    null;

  const propWeight: number | null =
    explainPropagated?.propagationEdge?.weight != null
      ? Math.round(explainPropagated.propagationEdge.weight * 100)
      : tenantPropagated?.propagationEvidence?.weight != null
      ? Math.round(tenantPropagated.propagationEvidence.weight * 100)
      : null;

  const assumptionStatement: string | null =
    explainDirect?.assumption?.statement ||
    explainPropagated?.assumption?.statement ||
    tenantDirect?.assumptionStatement ||
    item.assumption?.statement ||
    null;

  const assumptionStatus: string =
    explainDirect?.assumption?.status ||
    explainPropagated?.assumption?.status ||
    "holding";

  const ambitionTitle: string | null =
    explainResult?.ambitionTitle ||
    explainResult?.ambition?.title ||
    tenantImpacts?.[0]?.ambitionTitle ||
    item.ambitionTitle ||
    null;

  const ambitionHorizon: string =
    explainResult?.ambition?.horizon ||
    "12-18 months";

  const recommendedAction: string =
    explainResult?.recommendedAction ||
    (item.couldChange
      ? `Audit dependency exposure: ${item.couldChange}`
      : "Evaluate your cost assumptions against supplier renegotiation schedules.");

  const hasValidGraphImpact = Boolean(directFactorName);

  return (
    <div className="mt-2.5 w-full">
      {/* Relate Reality Graph Header Pill */}
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#E8E2D8] pb-1.5">
        <div className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full bg-[#16A34A] animate-pulse" />
          <span className="text-[9.5px] font-semibold uppercase tracking-wider text-[#701A23] font-dm-sans">
            Reality Graph Trace &bull; Relate Cypher Traversal
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {loadingGraph && (
            <span className="text-[9px] text-[#948E85] font-dm-sans">traversing graph...</span>
          )}
        </div>
      </div>

      {loadingGraph ? (
        <div className="rounded-xl border border-[#E8E2D8] bg-[#FAF8F5] p-4 text-center my-2">
          <div className="inline-flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-[#701A23] animate-ping" />
            <span className="text-[10.5px] font-medium text-[#701A23] font-dm-sans">
              Traversing Relate Reality Graph paths...
            </span>
          </div>
        </div>
      ) : hasQueried && !hasValidGraphImpact ? (
        <div className="rounded-xl border border-[#E8E2D8] bg-[#FAF8F5] p-3.5 text-center my-2">
          <p className="text-[11px] font-semibold text-[#701A23] font-sans">
            No verified graph impact is currently available.
          </p>
          <p className="mt-1 text-[10px] text-[#948E85] font-dm-sans">
            No stated assumptions for your ambitions are connected to this development in the Reality Graph.
          </p>
        </div>
      ) : (
        <div
          className="flex flex-col w-full"
          role="group"
          aria-label="How this development reaches your ambition through the reality graph"
        >
          {/* 1. Development Identified */}
          <Node
            label="1. Development Identified"
            badge={directTier}
            tone="border-[#CFDDF3] bg-[#F1F6FD] text-[#1E3A66]"
          >
            <p className="text-[11px] font-semibold leading-snug mt-1 font-sans">
              {headline}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[9.5px] opacity-80 font-dm-sans">
              <span>{shortDate ? `${shortDate}` : "Recent"}</span>
              <span>&bull;</span>
              <span>
                Source: {publisher || "Direct Reality Graph Ingestion (No Source Cited)"}
              </span>
            </div>
          </Node>

          <Edge
            label="direct impact"
            sublabel={directConfidence != null ? `confidence ${directConfidence}%` : undefined}
          />

          {/* 2. Direct Impact Path */}
          <Node
            label="2. Direct Impact Path"
            badge={directTier}
            tone="border-[#DDE3EA] bg-[#F8FAFC] text-[#2E3A4A]"
          >
            <p className="text-[11px] font-semibold leading-snug mt-0.5 font-sans">
              {directFactorName}
            </p>
            {directMechanism && (
              <p className="text-[10px] mt-1 leading-snug text-[#4A4742] font-dm-sans">
                <span className="font-semibold text-[#1E3A66]">Mechanism:</span> {directMechanism}
              </p>
            )}
            <div className="mt-1 text-[9px] text-[#948E85] font-dm-sans">
              Direct graph edge: <code className="font-mono text-[#701A23]">(Development)-[:AFFECTS]-&gt;(MarketFactor)</code>
            </div>
          </Node>

          {/* 3. Propagated Impact Path OR No Propagation Notice */}
          {hasPropagation && propFactorName ? (
            <>
              <Edge
                label="propagates to"
                sublabel={
                  propWeight != null
                    ? `transmission weight ${propWeight}% (structural coupling)`
                    : undefined
                }
              />
              <Node
                label="3. Propagated Impact Path"
                badge="Propagation Step"
                tone="border-[#E0E7FF] bg-[#EEF2FF] text-[#3730A3]"
              >
                <p className="text-[11px] font-semibold leading-snug mt-0.5 font-sans">
                  {propFactorName}
                </p>
                {propMechanism && (
                  <p className="text-[10px] mt-1 leading-snug text-[#4A4742] font-dm-sans">
                    <span className="font-semibold text-[#3730A3]">Transmission:</span> {propMechanism}
                  </p>
                )}
                <p className="text-[9px] mt-1 italic text-[#6366F1] font-dm-sans">
                  * Note: Graph transmission weight reflects structural coupling, not outcome probability.
                </p>
              </Node>
            </>
          ) : (
            <div className="my-1.5 rounded-lg border border-[#E8E2D8] bg-[#FAF8F5] px-3 py-2 text-center text-[9.5px] text-[#78716C] font-dm-sans">
              <span className="font-semibold text-[#57534E]">No propagation link detected.</span> Direct impact terminates at covered factor without downstream market propagation.
            </div>
          )}

          {/* Edge to Assumption with dynamic effect wording */}
          {(() => {
            const edgeInfo = getAssumptionEdgeLabel(effect);
            return <Edge label={edgeInfo.label} sublabel={edgeInfo.sublabel} />;
          })()}

          {/* 4. Stated Assumption */}
          {assumptionStatement && (
            <Node
              label="4. Stated Assumption"
              badge={assumptionStatus}
              tone="border-[#F0D5D3] bg-[#FFF8F7] text-[#701A23]"
            >
              <p className="text-[11px] font-semibold leading-snug mt-0.5 font-sans">
                &ldquo;{assumptionStatement}&rdquo;
              </p>
              {item.assumption?.note && (
                <p className="text-[10px] mt-1 leading-snug text-[#4A4742] font-dm-sans">
                  <span className="font-semibold">Analysis:</span> {item.assumption.note}
                </p>
              )}
              <div className="mt-1 text-[9px] text-[#948E85] font-dm-sans">
                Graph dependency: <code className="font-mono text-[#701A23]">(Ambition)-[:DEPENDS_ON]-&gt;(Assumption)-[:COVERS]-&gt;(MarketFactor)</code>
              </div>
            </Node>
          )}

          <Edge label="anchors" />

          {/* 5. Your Ambition */}
          {ambitionTitle && (
            <Node
              label="5. Your Ambition"
              badge={`Horizon: ${ambitionHorizon}`}
              tone="border-[#F0D5D3] bg-[#FCF4F3] text-[#701A23]"
            >
              <p className="text-[11px] font-semibold leading-snug mt-0.5 font-sans">
                {ambitionTitle}
              </p>
              {item.whyItMatters && (
                <p className="text-[10px] mt-1 leading-snug text-[#4A4742] font-dm-sans">
                  {item.whyItMatters}
                </p>
              )}
            </Node>
          )}

          <Edge label="actionable response" />

          {/* 6. Recommended Next Action */}
          <Node
            label="6. Recommended Next Action"
            badge="Grounded Plan"
            tone="border-[#DCFCE7] bg-[#F0FDF4] text-[#166534]"
          >
            <p className="text-[10.5px] leading-snug font-medium font-dm-sans">
              {recommendedAction}
            </p>
          </Node>

          {/* Anonymous Peer Pulse (k >= 3) */}
          {pulse && pulse.kAnonymityPassed && pulse.affectedFoundersCount > 0 && (
            <div className="mt-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-[10px] font-dm-sans text-[#334155]">
              <div className="flex items-center justify-between font-semibold text-[#0F172A]">
                <span>Ecosystem Peer Pulse</span>
                <span className="rounded bg-[#E2E8F0] px-1.5 py-0.2 text-[9px]">
                  {pulse.affectedFoundersCount} peer founders affected
                </span>
              </div>
              {pulse.affectedIndustries?.length > 0 && (
                <p className="mt-1 text-[9.5px] text-[#64748B]">
                  Prevalent peer industries: {pulse.affectedIndustries.join(", ")}
                </p>
              )}
              <p className="mt-1 text-[8.5px] text-[#948E85] italic">
                * Aggregated under attribute-level k-anonymity (k &ge; 3) to protect peer identity and proprietary plans.
              </p>
            </div>
          )}
        </div>
      )}

      {item.storyId && <StoryTimeline storyId={item.storyId} currentId={item.developmentId} />}
    </div>
  );
}
