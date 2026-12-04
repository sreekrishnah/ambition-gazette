"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, RefreshCw, SearchX } from "lucide-react";
import { api } from "@/lib/api";
import { useClientValue } from "@/hooks/useClientValue";
import {
  EMPTY_FILTERS,
  buildViewGraph,
  computeVisibility,
  connectedNodes,
  type ApiCommitment,
  type ApiGraph,
  type Filters,
} from "@/lib/graph/model";
import { GraphHeader, type GraphAlertItem, type ScenarioOption } from "@/components/graph/GraphHeader";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { Graph2D, type Graph2DHandle } from "@/components/graph/Graph2D";
import { GraphDetailPanel } from "@/components/graph/GraphDetailPanel";
import { GraphControlsBar } from "@/components/graph/GraphControlsBar";

const ZOOM_STEP = 1.25;

function Explorer() {
  const router = useRouter();
  const params = useSearchParams();
  const urlScenario = params.get("scenario");
  const urlMode = params.get("mode");

  const [mode, setMode] = useState<"my_reality" | "event_impact">(
    urlScenario || urlMode === "event_impact" ? "event_impact" : "my_reality",
  );
  const [scenarioId, setScenarioId] = useState(urlScenario || "");

  // Set by /demo (keyless demo): real-news data read from the committed graph-store/
  const demo = useClientValue(() => (document.cookie.includes("ag_demo=1") ? "1" : "0")) === "1";

  const [liveScenarios, setLiveScenarios] = useState<ScenarioOption[]>([]);
  const [apiGraph, setApiGraph] = useState<ApiGraph | null>(null);
  const [commitments, setCommitments] = useState<ApiCommitment[]>([]);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selNode, setSelNode] = useState<string | null>(null);
  const [selLink, setSelLink] = useState<string | null>(null);
  const [filters] = useState<Filters>(EMPTY_FILTERS());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [zoomPct, setZoomPct] = useState(100);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const graphRef = useRef<Graph2DHandle>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const hasGraphRef = useRef(false);

  // Sync live user developments for Event Impact picker
  useEffect(() => {
    let active = true;
    api
      .getMyDevelopments()
      .then((r) => {
        if (!active) return;
        const list: ScenarioOption[] = r.developments.map((d) => ({
            id: d.id,
            label: d.label.length > 48 ? `${d.label.slice(0, 47)}…` : d.label,
            badge: d.effect === "challenges" ? "Challenges" : d.effect === "supports" ? "Supports" : "Your plan",
          }));
        setLiveScenarios(list);
        setScenarioId((current) => current || list[0]?.id || "");
      })
      .catch(() => {
        if (active) setLiveScenarios([]);
      });
    return () => {
      active = false;
    };
  }, []);

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);

    return () => {
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, []);

  const activeLoadRef = useRef(0);
  const load = useCallback(async (targetMode: "my_reality" | "event_impact", targetScenario: string) => {
    const reqId = ++activeLoadRef.current;
    if (hasGraphRef.current) setSwitching(true);
    else setLoading(true);

    setError(null);
    setSelNode(null);
    setSelLink(null);
    setFocusedId(null);
    setCollapsed(new Set());

    try {
      const [g, c] = await Promise.all([
        targetMode === "my_reality" ? api.getMyRealityGraph() : api.getEventImpactGraph(targetScenario),
        api.getCommitments().catch(() => null),
      ]);
      if (reqId !== activeLoadRef.current) return;
      if (!g.success || !g.graph) throw new Error("The graph service returned no data.");

      hasGraphRef.current = true;
      setApiGraph(g.graph as unknown as ApiGraph);
      setCommitments((c?.commitments ?? []) as unknown as ApiCommitment[]);
      setZoomPct(100);
    } catch (e) {
      if (reqId !== activeLoadRef.current) return;
      if (!hasGraphRef.current) setApiGraph(null);
      setError(e instanceof Error ? e.message : "Unable to load the Reality Graph.");
    } finally {
      if (reqId === activeLoadRef.current) {
        setLoading(false);
        setSwitching(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (mode === "event_impact" && !scenarioId) return;
      void load(mode, scenarioId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [mode, scenarioId, load]);

  const handleModeChange = (next: "my_reality" | "event_impact") => {
    if (next === mode) return;
    setMode(next);
  };

  const handleScenarioChange = (id: string) => {
    setScenarioId(id);
    if (mode !== "event_impact") setMode("event_impact");
  };

  const graph = useMemo(() => (apiGraph ? buildViewGraph(apiGraph, commitments) : null), [apiGraph, commitments]);
  const stages = useMemo(() => graph?.stages ?? [], [graph]);
  const finalStageIndex = Math.max(0, stages.length - 1);

  const visible = useMemo(
    () =>
      graph
        ? computeVisibility(graph, { stageIndex: null, filters, collapsed })
        : { nodes: new Set<string>(), links: new Set<string>(), matches: new Set<string>() },
    [graph, filters, collapsed],
  );

  const activeNodeIds = useMemo(() => {
    const s = new Set<string>();
    const a = new Set<string>();
    if (!graph) return { nodes: s, links: a };

    if (focusedId) {
      s.add(focusedId);
      for (const c of connectedNodes(graph, focusedId)) {
        s.add(c.node.id);
        a.add(c.link.id);
      }
    }
    return { nodes: s, links: a };
  }, [graph, focusedId]);

  const selectNode = useCallback((id: string | null) => {
    setSelNode(id);
    setSelLink(null);
  }, []);

  const selectLink = useCallback((id: string | null) => {
    setSelLink(id);
    setSelNode(null);
  }, []);

  const focusNode = useCallback((id: string) => {
    if (!graph) return;
    setSelNode(id);
    setSelLink(null);
    setFocusedId(id);
    graphRef.current?.focusNode(id);
  }, [graph]);

  const clearFocus = useCallback(() => {
    setFocusedId(null);
    setSelNode(null);
    setSelLink(null);
    setZoomPct(100);
    graphRef.current?.resetView();
  }, []);

  const zoom = (dir: 1 | -1) => {
    setZoomPct((p) => Math.min(400, Math.max(25, Math.round(dir === 1 ? p * ZOOM_STEP : p / ZOOM_STEP))));
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await rootRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial in restricted browsers
    }
  };

  const toggleCollapse = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const openAction = (commitmentId: string) =>
    router.push(commitmentId ? `/actions?commitment=${encodeURIComponent(commitmentId)}` : "/actions");

  const alerts = useMemo<GraphAlertItem[]>(() => {
    if (!graph) return [];
    const items: GraphAlertItem[] = [];
    for (const n of graph.nodes) {
      if (n.category === "assumption" && n.status === "challenged") {
        items.push({
          id: `al-${n.id}`,
          nodeId: n.id,
          title: n.label,
          kind: "challenged",
          detail: n.description || "Assumption under pressure",
        });
      } else if (n.category === "ambition" && n.status === "at_risk") {
        items.push({
          id: `al-${n.id}`,
          nodeId: n.id,
          title: n.label,
          kind: "at_risk",
          detail: "Dependent assumption challenged",
        });
      } else if (n.category === "action" && (n.status === "recommended" || n.status === "blocked")) {
        items.push({
          id: `al-${n.id}`,
          nodeId: n.id,
          title: n.label,
          kind: "action",
          detail: n.status === "blocked" ? "Action blocked" : "Recommended action",
        });
      }
    }
    return items;
  }, [graph]);

  const node = graph?.nodes.find((n) => n.id === selNode) ?? null;
  const link = graph?.links.find((l) => l.id === selLink) ?? null;
  const filtering = filters.categories.size > 0 || filters.status !== "all" || filters.query.trim() !== "";
  const noMatches = !!graph && filtering && visible.nodes.size === 0;

  return (
    <div ref={rootRef} className="flex h-screen w-screen overflow-hidden bg-[#FAF8F5] font-dm-sans select-none">
      {!demo && !isFullscreen && (
        <div className="hidden h-full md:flex">
          <DashboardSidebar activeNav="graph" />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {demo && (
          <p
            role="note"
            className="mx-4 mt-2 rounded-xl border border-[#ECE7DF] bg-white px-3 py-1.5 text-[11.5px] text-[#524E48]"
          >
            Demo mode: sample reality network read from the committed Relate store (<code>graph-store/</code>).
          </p>
        )}

        <GraphHeader
          viewMode={mode}
          onViewModeChange={handleModeChange}
          selectedScenarioId={scenarioId}
          onSelectScenarioId={handleScenarioChange}
          scenarios={liveScenarios}
          alerts={alerts}
          onSelectAlertNode={focusNode}
        />

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 px-3 pb-3 sm:px-5 lg:grid-cols-[minmax(0,1fr)_316px] xl:grid-cols-[minmax(0,1fr)_348px] 2xl:grid-cols-[minmax(0,1fr)_380px]">
          <main
            className="relative min-h-[360px] h-full overflow-hidden rounded-3xl border border-[#E8E0D5] bg-gradient-to-b from-[#FAF8F5] via-[#F5EFE6] to-[#EDE4D7]"
            aria-label="Reality graph"
            data-testid="graph-canvas-area"
          >
            {loading ? (
              <div role="status" className="grid h-full place-items-center">
                <div className="text-center">
                  <div className="mx-auto mb-3 h-9 w-9 animate-spin rounded-full border-[3px] border-[#701A23] border-t-transparent" />
                  <p className="text-xs text-[#68645E]">Loading Reality Graph…</p>
                </div>
              </div>
            ) : error && !graph ? (
              <div role="alert" className="grid h-full place-items-center p-6 text-center">
                <div>
                  <AlertCircle className="mx-auto mb-3 h-9 w-9 text-[#BE123C]" />
                  <h3 className="font-bold text-[#1A1918]">Graph unavailable</h3>
                  <p className="mx-auto mt-1 max-w-sm text-xs text-[#68645E]">{error}</p>
                  <button
                    type="button"
                    onClick={() => void load(mode, scenarioId)}
                    className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#701A23] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                </div>
              </div>
            ) : !graph || graph.nodes.length === 0 ? (
              <div className="grid h-full place-items-center p-6 text-center">
                <div>
                  <p className="font-bold text-[#1A1918]">No graph data yet</p>
                  <p className="mt-1 text-xs text-[#68645E]">There are no connected nodes for this view.</p>
                </div>
              </div>
            ) : (
              <>
                <Graph2D
                  ref={graphRef}
                  graph={graph}
                  visible={visible}
                  selectedNodeId={selNode}
                  selectedLinkId={selLink}
                  activeNodeIds={activeNodeIds.nodes}
                  activeLinkIds={activeNodeIds.links}
                  zoom={zoomPct / 100}
                  onZoomChange={(z) => setZoomPct(Math.min(400, Math.max(25, Math.round(z * 100))))}
                  onSelectNode={selectNode}
                  onSelectLink={selectLink}
                  onFocusNode={focusNode}
                />

                {switching && (
                  <div className="pointer-events-none absolute left-4 top-4 z-30 inline-flex items-center gap-2 rounded-full border border-[#E6DDD0] bg-white/95 px-3 py-1 text-[11px] font-semibold text-[#701A23] shadow-sm">
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-[#701A23] border-t-transparent" />
                    Updating view…
                  </div>
                )}

                {noMatches && (
                  <div
                    role="status"
                    data-testid="no-results"
                    className="pointer-events-none absolute inset-0 z-30 grid place-items-center"
                  >
                    <div className="rounded-2xl bg-white/95 px-6 py-5 text-center shadow-lg">
                      <SearchX className="mx-auto mb-2 h-6 w-6 text-[#8C867E]" />
                      <p className="text-sm font-bold text-[#1A1918]">No matching nodes</p>
                      <p className="text-xs text-[#68645E]">Try adjusting your filters.</p>
                    </div>
                  </div>
                )}

                {/* Bottom Viewport Dock */}
                <div className="absolute bottom-3 left-3 right-3 z-30 flex justify-end pointer-events-none">
                  <div className="pointer-events-auto max-w-full">
                    <GraphControlsBar
                      zoomPct={zoomPct}
                      isFullscreen={isFullscreen}
                      hasFocus={Boolean(focusedId)}
                      onZoom={zoom}
                      onResetView={clearFocus}
                      onToggleFullscreen={() => void handleToggleFullscreen()}
                    />
                  </div>
                </div>
              </>
            )}
          </main>

          <div className="min-h-0 max-h-[55vh] lg:max-h-none">
            {graph && !loading ? (
              <GraphDetailPanel
                hideActionLink={demo}
                graph={graph}
                node={node}
                link={link}
                stage={stages[finalStageIndex] ?? null}
                stageIndex={finalStageIndex}
                isPlaying={false}
                emphasis={false}
                collapsed={collapsed}
                focusedId={focusedId}
                onSelectNode={selectNode}
                onSelectLink={selectLink}
                onToggleCollapse={toggleCollapse}
                onFocusSubgraph={focusNode}
                onClearFocus={clearFocus}
                onOpenAction={openAction}
              />
            ) : (
              <div className="h-full rounded-2xl border border-[#ECE7DF] bg-white/70" />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function GraphExplorerPage() {
  return (
    <Suspense
      fallback={
        <div className="grid h-screen w-screen place-items-center bg-[#FAF8F5]">
          <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-[#701A23] border-t-transparent" />
        </div>
      }
    >
      <Explorer />
    </Suspense>
  );
}
