"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Crosshair,
  ExternalLink,
  Network,
  RotateCcw,
  ShieldAlert,
  Target,
  Zap,
  X,
} from "lucide-react";
import {
  CATEGORY_LABEL,
  STATUS_META,
  connectedNodes,
  type ViewGraph,
  type ViewLink,
  type ViewNode,
  type ViewStage,
} from "@/lib/graph/model";

interface Props {
  /** Demo mode has no Action Center behind it, so navigation warns or routes cleanly. */
  hideActionLink?: boolean;
  graph: ViewGraph;
  node: ViewNode | null;
  link: ViewLink | null;
  stage: ViewStage | null;
  stageIndex: number;
  isPlaying: boolean;
  emphasis: boolean;
  collapsed: Set<string>;
  focusedId: string | null;
  onSelectNode: (id: string | null) => void;
  onSelectLink: (id: string | null) => void;
  onToggleCollapse: (id: string) => void;
  onFocusSubgraph: (id: string) => void;
  onClearFocus: () => void;
  onOpenAction: (commitmentId: string) => void;
}

function eventThumbnailFor(label: string): string {
  const lower = label.toLowerCase();
  if (/solar|power|grid|energy|substation|battery/.test(lower)) return "/images/news/building-modern.jpg";
  if (/foundry|chip|semiconductor|packaging|ai/.test(lower)) return "/images/news/ai-conference.jpg";
  return "/images/news/ai-price-release.jpg";
}

function computeSeverity(
  primaryEvent: ViewNode | undefined,
  confidence: number | undefined,
  challengedCount: number,
  ambitionCount: number,
): { label: string; cls: string } {
  const conf = confidence ?? primaryEvent?.confidence ?? 0;
  if (primaryEvent?.effect === "supports") {
    return { label: "Low severity", cls: "bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]" };
  }
  if (challengedCount > 0 && (conf >= 0.8 || ambitionCount > 0)) {
    return { label: "High severity", cls: "bg-[#FEE2E2] text-[#DC2626] border-[#FECACA]" };
  }
  if (conf >= 0.7 || challengedCount > 0) {
    return { label: "Medium severity", cls: "bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]" };
  }
  return { label: "Low severity", cls: "bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]" };
}

export function GraphDetailPanel(p: Props) {
  const { graph, node, link, stage, stageIndex, isPlaying, emphasis } = p;
  const [expandedMetric, setExpandedMetric] = useState<"ambitions" | "assumptions" | "developments" | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateScrollCue = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollDown(el.scrollHeight - el.scrollTop - el.clientHeight > 8);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    const raf = window.requestAnimationFrame(updateScrollCue);
    const observer = typeof ResizeObserver !== "undefined" && el
      ? new ResizeObserver(() => updateScrollCue())
      : null;
    if (observer && el) observer.observe(el);
    window.addEventListener("resize", updateScrollCue);
    return () => {
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", updateScrollCue);
    };
  }, [node?.id, link?.id, graph.nodes.length, expandedMetric, updateScrollCue]);

  const worldEventNodes = graph.nodes.filter((n) => n.category === "world_event");
  const ambitionNodes = graph.nodes.filter((n) => n.category === "ambition");
  const challengedNodes = graph.nodes.filter((n) => n.category === "assumption" && n.status === "challenged");
  const factorNodes = graph.nodes.filter((n) => n.category === "market_factor");
  const primaryEvent = worldEventNodes[0] ?? graph.nodes[0];
  const isMyReality = graph.mode === "my_reality";

  const isCustomSelection = (isMyReality ? !!node : Boolean(node && node.id !== primaryEvent?.id)) || !!link;

  const ambitionCount = ambitionNodes.length;
  const challengedCount = challengedNodes.length;
  const connectedDevCount = isMyReality
    ? worldEventNodes.length
    : worldEventNodes.length + factorNodes.length;

  const directAffect = graph.links.find((l) => l.relationship === "AFFECTS" || l.relationship === "TESTS");
  const overviewConfidence = primaryEvent?.confidence ?? directAffect?.confidence;
  const severity = computeSeverity(primaryEvent, overviewConfidence, challengedCount, ambitionCount);

  const primaryAmbition = ambitionNodes[0];
  const ambitionSummary = primaryAmbition
    ? primaryAmbition.label
    : "Track your goals, assumptions, and connected world developments.";

  const overviewDescription = isMyReality
    ? graph.stages.at(-1)?.description || "Live map connecting your ambitions, stated assumptions, market impacts, and world events."
    : directAffect?.mechanism || graph.stages.at(-1)?.description || primaryEvent?.description || "";

  const nextAction = graph.recommended ?? graph.nodes.find((n) => n.category === "action") ?? null;
  const showStageBanner = Boolean(stage && (isPlaying || emphasis || stageIndex < graph.stages.length - 1));

  const sourceNodesForSelected = node
    ? connectedNodes(graph, node.id).filter((c) => c.node.category === "source" || c.node.category === "story")
    : [];

  return (
    <aside className="w-full h-full flex flex-col font-dm-sans" aria-label="Graph detail panel">
      <div
        className="relative bg-white/95 backdrop-blur-md rounded-2xl border border-[#ECE7DF] shadow-xs flex flex-col h-full overflow-hidden"
        style={{ transform: "none" }}
      >
        <div
          ref={scrollRef}
          onScroll={updateScrollCue}
          className="flex-1 overflow-y-auto no-scrollbar p-5 pb-10 flex flex-col"
        >
        {/* Panel Header */}
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <h2 className="font-sans text-[18px] sm:text-[20px] font-bold text-[#1A1918]">
            {isCustomSelection
              ? link
                ? "Connection Details"
                : "Node Details"
              : isMyReality
              ? "My Reality Overview"
              : "Event Overview"}
          </h2>
          <div className="flex items-center gap-2 shrink-0">
            {p.focusedId && (
              <button
                type="button"
                onClick={p.onClearFocus}
                data-testid="reset-full-graph-btn"
                className="inline-flex items-center gap-1 rounded-full border border-[#E0DAD0] bg-[#FAF8F5] px-2.5 py-1 text-[10.5px] font-semibold text-[#701A23] hover:bg-[#F2EDE5] transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Full graph</span>
              </button>
            )}
            {isCustomSelection && (
              <button
                type="button"
                onClick={() => {
                  p.onSelectNode(null);
                  p.onSelectLink(null);
                }}
                data-testid="clear-selection-btn"
                className="text-xs text-[#701A23] font-semibold hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>Overview</span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Active Propagation Stage Card */}
        {showStageBanner && stage && (
          <div
            data-testid="propagation-stage-banner"
            className="mb-3.5 rounded-xl border border-[#E9D5FF] bg-[#FAF5FF] p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#7E22CE]">
                Stage {stageIndex + 1} of {graph.stages.length} &bull; {stage.label}
              </span>
              {isPlaying && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#7E22CE] px-2 py-0.5 text-[9.5px] font-semibold text-white">
                  <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                  Playing
                </span>
              )}
            </div>
            <p className="mt-1 text-xs font-semibold text-[#1A1918]">{stage.sublabel}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-[#524E48]">{stage.description}</p>
          </div>
        )}

        {isCustomSelection ? (
          /* Selected Node or Edge Inspector */
          <div className="space-y-4">
            {node && (
              <>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#701A23]">
                      {CATEGORY_LABEL[node.category]}
                    </span>
                    <button
                      type="button"
                      onClick={() => p.onFocusSubgraph(node.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#E0DAD0] bg-[#FAF8F5] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1A1918] hover:border-[#701A23] hover:text-[#701A23] transition cursor-pointer"
                    >
                      <Crosshair className="w-3 h-3" />
                      <span>Focus</span>
                    </button>
                  </div>
                  <h3 className="mt-1 font-sans text-[16.5px] font-bold text-[#1A1918] leading-snug">
                    {node.label}
                  </h3>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-[#FAF8F5] border border-[#ECE7DF] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1A1918]">
                      {STATUS_META[node.status]?.label ?? node.status}
                    </span>
                    {node.confidence != null && (
                      <span className="rounded-full bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1D4ED8]">
                        {Math.round(node.confidence * 100)}% confidence
                      </span>
                    )}
                    {node.evidenceTier && (
                      <span className="rounded-full bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-0.5 text-[10px] font-medium text-[#475569]">
                        {node.evidenceTier.replace(/_/g, " ")}
                      </span>
                    )}
                  </div>
                </div>

                {(node.description || (node.sublabel && node.sublabel !== node.label)) && (
                  <div className="space-y-1">
                    {node.sublabel && node.sublabel !== node.description && node.sublabel !== node.label && (
                      <p className="text-[11px] font-medium text-[#68645E] break-words">{node.sublabel}</p>
                    )}
                    {node.description && (
                      <p className="text-xs leading-relaxed text-[#524E48] whitespace-pre-line break-words">
                        {node.description}
                      </p>
                    )}
                  </div>
                )}

                {/* Available Evidence */}
                {(node.publisher || node.url || sourceNodesForSelected.length > 0) && (
                  <div className="rounded-xl border border-[#ECE7DF] bg-[#FAF8F5] p-3">
                    <h4 className="text-[10.5px] font-bold uppercase tracking-wider text-[#68645E]">
                      Evidence &amp; Sources
                    </h4>
                    {node.publisher && (
                      <p className="mt-1 text-xs font-medium text-[#1A1918]">{node.publisher}</p>
                    )}
                    {node.url && /^https?:\/\//i.test(node.url) && (
                      <a
                        href={node.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#701A23] hover:underline"
                      >
                        <span className="truncate max-w-[240px]">{node.url}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    )}
                    {sourceNodesForSelected.map(({ node: src }) => (
                      <div key={src.id} className="mt-1.5 text-xs text-[#524E48]">
                        <span className="font-semibold text-[#1A1918]">{src.label}</span>
                        {src.url && /^https?:\/\//i.test(src.url) && (
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ml-1.5 inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-[#701A23] hover:underline"
                          >
                            Source <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Connected Nodes */}
                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#68645E] mb-2">
                    Connected Nodes ({connectedNodes(graph, node.id).length})
                  </h4>
                  <div className="space-y-2">
                    {connectedNodes(graph, node.id).map(({ node: targetNode, link: edgeLink, direction }) => {
                      const nodeDesc =
                        targetNode.description &&
                        targetNode.description !== targetNode.label &&
                        targetNode.description !== targetNode.sublabel
                          ? targetNode.description
                          : "";
                      const edgeMech =
                        edgeLink.mechanism && edgeLink.mechanism !== nodeDesc
                          ? edgeLink.mechanism
                          : "";
                      const fallbackSub =
                        !nodeDesc && !edgeMech && targetNode.sublabel && targetNode.sublabel !== targetNode.label
                          ? targetNode.sublabel
                          : "";

                      return (
                        <button
                          key={`${edgeLink.id}-${targetNode.id}`}
                          type="button"
                          onClick={() => p.onSelectNode(targetNode.id)}
                          className="w-full text-left p-2.5 rounded-xl bg-[#FAF8F5] hover:bg-[#F2EDE5] border border-[#ECE7DF] transition text-xs text-[#1A1918] flex items-start justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="block text-[9.5px] font-semibold uppercase tracking-wider text-[#8C867E]">
                              {direction === "out" ? "→" : "←"} {edgeLink.relationship.replace(/_/g, " ")} &bull; {CATEGORY_LABEL[targetNode.category]}
                            </span>
                            <span className="block font-semibold mt-0.5 leading-snug break-words">
                              {targetNode.label}
                            </span>
                            {nodeDesc && (
                              <span className="block text-[11px] leading-relaxed text-[#524E48] mt-1 break-words">
                                {nodeDesc}
                              </span>
                            )}
                            {edgeMech && (
                              <span className="block text-[11px] leading-relaxed text-[#68645E] mt-1 break-words">
                                {edgeMech}
                              </span>
                            )}
                            {fallbackSub && (
                              <span className="block text-[11px] leading-relaxed text-[#68645E] mt-0.5 break-words">
                                {fallbackSub}
                              </span>
                            )}
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 text-[#701A23] shrink-0 mt-1" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {link && (() => {
              const sourceNode = graph.nodes.find((n) => n.id === link.source);
              const targetNode = graph.nodes.find((n) => n.id === link.target);
              return (
                <div className="space-y-3.5">
                  <div>
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#701A23]">
                      Relationship
                    </span>
                    <h3 className="mt-1 font-sans text-[17px] font-bold text-[#1A1918]">
                      {link.relationship.replace(/_/g, " ")}
                    </h3>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {link.confidence != null && (
                        <span className="rounded-full bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#1D4ED8]">
                          {Math.round(link.confidence * 100)}% confidence
                        </span>
                      )}
                      {link.weight != null && (
                        <span className="rounded-full bg-[#FEF3C7] border border-[#FDE68A] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#B45309]">
                          {Math.round(link.weight * 100)}% transmission weight
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Clickable Source -> Destination */}
                  <div className="rounded-xl border border-[#ECE7DF] bg-[#FAF8F5] p-3 space-y-2">
                    {sourceNode && (
                      <button
                        type="button"
                        onClick={() => p.onSelectNode(sourceNode.id)}
                        className="w-full text-left rounded-lg bg-white border border-[#ECE7DF] px-2.5 py-2 hover:border-[#701A23] transition cursor-pointer"
                      >
                        <span className="block text-[9.5px] font-bold uppercase tracking-wider text-[#8C867E]">
                          Source ({CATEGORY_LABEL[sourceNode.category]})
                        </span>
                        <span className="block text-xs font-semibold text-[#1A1918] mt-0.5">{sourceNode.label}</span>
                      </button>
                    )}
                    <div className="flex items-center justify-center text-[10px] font-bold uppercase tracking-wider text-[#701A23]">
                      ↓ {link.label}
                    </div>
                    {targetNode && (
                      <button
                        type="button"
                        onClick={() => p.onSelectNode(targetNode.id)}
                        className="w-full text-left rounded-lg bg-white border border-[#ECE7DF] px-2.5 py-2 hover:border-[#701A23] transition cursor-pointer"
                      >
                        <span className="block text-[9.5px] font-bold uppercase tracking-wider text-[#8C867E]">
                          Destination ({CATEGORY_LABEL[targetNode.category]})
                        </span>
                        <span className="block text-xs font-semibold text-[#1A1918] mt-0.5">{targetNode.label}</span>
                      </button>
                    )}
                  </div>

                  <div>
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#68645E]">
                      Why this relationship exists
                    </h4>
                    <p className="mt-1 text-xs leading-relaxed text-[#524E48]">{link.explanation}</p>
                  </div>
                </div>
              );
            })()}
          </div>
        ) : (
          /* Mode-Specific Overview Panel */
          <div className="space-y-4 flex flex-col justify-between flex-1">
            <div>
              {isMyReality ? (
                /* My Reality Overview (No founder name/profile card) */
                <div>
                  <div className="rounded-xl border border-[#ECE7DF] bg-[#FAF8F5] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#701A23]">
                        Active Ambition Summary
                      </span>
                      {primaryAmbition && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            primaryAmbition.status === "at_risk"
                              ? "bg-[#FEE2E2] text-[#DC2626]"
                              : primaryAmbition.status === "holding"
                              ? "bg-[#DCFCE7] text-[#15803D]"
                              : "bg-[#F3E8FF] text-[#7E22CE]"
                          }`}
                        >
                          {STATUS_META[primaryAmbition.status]?.label ?? "Active"}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1.5 font-sans text-[15px] font-bold text-[#1A1918] leading-snug">
                      {ambitionSummary}
                    </h3>
                    {primaryAmbition?.description && (
                      <p className="mt-1 text-[11px] text-[#68645E]">{primaryAmbition.description}</p>
                    )}
                  </div>
                  <p className="text-xs text-[#524E48] leading-relaxed mt-3">{overviewDescription}</p>
                </div>
              ) : (
                /* Event Impact Overview */
                <div>
                  <div className="flex gap-3 items-start">
                    <div className="relative w-14 h-14 shrink-0 rounded-xl overflow-hidden border border-[#D5CFC6] bg-[#111827] shadow-2xs">
                      <Image
                        src={eventThumbnailFor(primaryEvent?.label ?? "")}
                        alt={primaryEvent?.label ?? "Event overview"}
                        fill
                        className="object-cover"
                        sizes="60px"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-sans text-[15.5px] sm:text-[16.5px] font-bold text-[#1A1918] leading-snug">
                        {primaryEvent?.label ?? "Event Impact"}
                      </h3>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        <span className={`inline-flex items-center gap-1 rounded-full border text-[10px] font-semibold px-2 py-0.5 ${severity.cls}`}>
                          <ShieldAlert className="w-2.5 h-2.5" />
                          <span>{severity.label}</span>
                        </span>
                        {overviewConfidence != null && (
                          <span className="rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[10px] font-semibold px-2 py-0.5">
                            {Math.round(overviewConfidence * 100)}% confidence
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  {overviewDescription && (
                    <p className="text-xs text-[#524E48] leading-relaxed mt-3">{overviewDescription}</p>
                  )}
                </div>
              )}

              {/* Summary Metrics */}
              <div className="mt-4 pt-3 border-t border-[#ECE7DF] space-y-2">
                <button
                  type="button"
                  onClick={() => setExpandedMetric((m) => (m === "ambitions" ? null : "ambitions"))}
                  className="w-full flex items-center justify-between text-xs py-1 rounded-lg hover:bg-[#FAF8F5] px-1.5 transition cursor-pointer"
                >
                  <div className="flex items-center gap-2 text-[#524E48]">
                    <Target className="w-4 h-4 text-[#701A23]" />
                    <span>{isMyReality ? "Tracked ambitions" : "Affected ambitions"}</span>
                  </div>
                  <div className="flex items-center gap-1 font-bold text-[#1A1918]">
                    <span className="text-[13.5px]">{ambitionCount}</span>
                    <ChevronRight className={`w-3.5 h-3.5 text-[#8C867E] transition-transform ${expandedMetric === "ambitions" ? "rotate-90" : ""}`} />
                  </div>
                </button>
                {expandedMetric === "ambitions" && ambitionNodes.length > 0 && (
                  <div className="pl-6 space-y-1.5">
                    {ambitionNodes.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => p.onSelectNode(a.id)}
                        className="block w-full text-left text-[11px] font-medium text-[#701A23] hover:underline leading-snug break-words cursor-pointer"
                      >
                        &bull; {a.label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setExpandedMetric((m) => (m === "assumptions" ? null : "assumptions"))}
                  className="w-full flex items-center justify-between text-xs py-1 rounded-lg hover:bg-[#FAF8F5] px-1.5 transition cursor-pointer"
                >
                  <div className="flex items-center gap-2 text-[#524E48]">
                    <AlertTriangle className="w-4 h-4 text-[#701A23]" />
                    <span>Challenged assumptions</span>
                  </div>
                  <div className="flex items-center gap-1 font-bold text-[#1A1918]">
                    <span className="text-[13.5px]">{challengedCount}</span>
                    <ChevronRight className={`w-3.5 h-3.5 text-[#8C867E] transition-transform ${expandedMetric === "assumptions" ? "rotate-90" : ""}`} />
                  </div>
                </button>
                {expandedMetric === "assumptions" && challengedNodes.length > 0 && (
                  <div className="pl-6 space-y-1.5">
                    {challengedNodes.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => p.onSelectNode(c.id)}
                        className="block w-full text-left text-[11px] font-medium text-[#DC2626] hover:underline leading-snug break-words cursor-pointer"
                      >
                        &bull; {c.label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setExpandedMetric((m) => (m === "developments" ? null : "developments"))}
                  className="w-full flex items-center justify-between text-xs py-1 rounded-lg hover:bg-[#FAF8F5] px-1.5 transition cursor-pointer"
                >
                  <div className="flex items-center gap-2 text-[#524E48]">
                    <Network className="w-4 h-4 text-[#701A23]" />
                    <span>Connected developments</span>
                  </div>
                  <div className="flex items-center gap-1 font-bold text-[#1A1918]">
                    <span className="text-[13.5px]">{connectedDevCount}</span>
                    <ChevronRight className={`w-3.5 h-3.5 text-[#8C867E] transition-transform ${expandedMetric === "developments" ? "rotate-90" : ""}`} />
                  </div>
                </button>
                {expandedMetric === "developments" && (worldEventNodes.length > 0 || factorNodes.length > 0) && (
                  <div className="pl-6 space-y-1.5">
                    {(isMyReality ? worldEventNodes : [...worldEventNodes, ...factorNodes]).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => p.onSelectNode(d.id)}
                        className="block w-full text-left text-[11px] font-medium text-[#524E48] hover:text-[#701A23] hover:underline leading-snug break-words cursor-pointer"
                      >
                        &bull; {d.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Recommended Next Action Box */}
            <div className="rounded-xl bg-[#FDF2F0] border border-[#FADCD7] p-4 mt-auto">
              <div className="flex items-center gap-1.5 text-[#701A23] font-semibold text-xs">
                <Zap className="w-3.5 h-3.5 fill-current" />
                <span>Recommended next action</span>
              </div>
              {nextAction ? (
                <>
                  <p className="mt-2 text-xs sm:text-[13px] font-bold text-[#1A1918] leading-snug">
                    {nextAction.label}
                  </p>
                  {nextAction.description && (
                    <p className="mt-1 text-[11px] text-[#524E48] leading-snug">{nextAction.description}</p>
                  )}
                  <button
                    type="button"
                    onClick={() => p.onOpenAction(nextAction.commitmentId ?? nextAction.id)}
                    className="w-full mt-3 py-2.5 rounded-xl bg-[#701A23] hover:bg-[#58141B] text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition active:scale-95 cursor-pointer"
                  >
                    <span>{isMyReality ? "Go to Action Center" : "Open Action"}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </>
              ) : (
                <>
                  <p className="mt-2 text-xs text-[#524E48] leading-snug">
                    {challengedCount > 0
                      ? `Review ${challengedCount} challenged assumption${challengedCount === 1 ? "" : "s"} and schedule a mitigation step in Action Center.`
                      : ambitionCount > 0
                      ? "Your tracked ambitions currently have no open Action Center blockers."
                      : "This event does not reach an ambition in your active profile."}
                  </p>
                  <button
                    type="button"
                    disabled={p.hideActionLink}
                    title={p.hideActionLink ? "Action Center requires the full application backend" : undefined}
                    onClick={() => p.onOpenAction("")}
                    className="w-full mt-3 py-2.5 rounded-xl bg-[#701A23] hover:bg-[#58141B] disabled:opacity-75 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition active:scale-95 cursor-pointer"
                  >
                    <span>{isMyReality ? "Go to Action Center" : "Open Action"}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        </div>

        {/* Subtle bottom fade + cue indicating more content below when scrollable */}
        <div
          aria-hidden={!canScrollDown}
          className={`pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-white via-white/90 to-transparent flex items-end justify-center pb-2.5 transition-opacity duration-200 ${
            canScrollDown ? "opacity-100" : "opacity-0"
          }`}
        >
          <button
            type="button"
            tabIndex={canScrollDown ? 0 : -1}
            aria-label="Scroll down for more details"
            onClick={() => scrollRef.current?.scrollBy({ top: 180, behavior: "smooth" })}
            className={`inline-flex items-center gap-1 rounded-full border border-[#E6DDD0] bg-white/95 px-3 py-1 text-[10.5px] font-semibold text-[#701A23] shadow-sm transition hover:bg-[#FAF8F5] ${
              canScrollDown ? "pointer-events-auto cursor-pointer" : "pointer-events-none"
            }`}
          >
            <span>Scroll for more</span>
            <ChevronDown className="w-3 h-3" />
          </button>
        </div>
      </div>
    </aside>
  );
}
