"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Bell, ChevronDown, Layers, Sparkles } from "lucide-react";

export interface ScenarioOption {
  id: string;
  label: string;
  badge: string;
}

export interface GraphAlertItem {
  id: string;
  nodeId: string;
  title: string;
  kind: "challenged" | "at_risk" | "action";
  detail: string;
}

interface Props {
  viewMode: "my_reality" | "event_impact";
  onViewModeChange: (m: "my_reality" | "event_impact") => void;
  selectedScenarioId: string;
  onSelectScenarioId: (id: string) => void;
  scenarios: ScenarioOption[];
  alerts?: GraphAlertItem[];
  onSelectAlertNode?: (nodeId: string) => void;
}

/**
 * Top header bar matching the reference specification:
 * - Left: Title + "A living map of your goal, world events, and actions."
 * - Center/Right: Pill-shaped navigation ("My Reality" / "Event Impact") + Event selector
 * - Far Right: Notification bell (with graph-derived alerts popover)
 * Strictly excludes any founder name or profile card.
 */
export function GraphHeader({
  viewMode,
  onViewModeChange,
  selectedScenarioId,
  onSelectScenarioId,
  scenarios,
  alerts = [],
  onSelectAlertNode,
}: Props) {
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLDivElement>(null);

  const idx = Math.max(0, scenarios.findIndex((s) => s.id === selectedScenarioId));
  const currentScenario = scenarios[idx] ?? scenarios[0];

  useEffect(() => {
    if (!scenarioOpen && !bellOpen) return;

    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (scenarioOpen && dropdownRef.current && !dropdownRef.current.contains(target)) {
        setScenarioOpen(false);
      }
      if (bellOpen && bellRef.current && !bellRef.current.contains(target)) {
        setBellOpen(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setScenarioOpen(false);
        setBellOpen(false);
      }
    };

    document.addEventListener("pointerdown", onPointerDownOutside, true);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDownOutside, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [scenarioOpen, bellOpen]);

  return (
    <header className="z-30 flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 font-dm-sans bg-transparent">
      {/* Left: Mobile Back + Heading & Subtitle */}
      <div className="flex items-center gap-3 min-w-0">
        <Link
          href="/today"
          aria-label="Back to Dashboard"
          className="flex items-center gap-1.5 rounded-full border border-[#E0DAD0] bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-[#1A1918] shadow-2xs hover:bg-[#F2EDE5] hover:border-[#CCC4B8] transition cursor-pointer md:hidden shrink-0"
        >
          <ArrowLeft className="h-3.5 w-3.5 text-[#701A23]" />
          <span>Dashboard</span>
        </Link>
        <div className="flex flex-col min-w-0">
          <h1 className="font-sans text-[20px] sm:text-[23px] font-bold tracking-tight text-[#1A1918] truncate">
            Reality Graph Explorer
          </h1>
          <p className="text-xs text-[#68645E] mt-0.5 truncate">
            A living map of your goal, world events, and actions.
          </p>
        </div>
      </div>

      {/* Right: Mode pill, Event Selector, Notification Bell */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
        {/* Toggle Pill: My Reality vs Event Impact */}
        <div
          role="tablist"
          aria-label="Graph mode"
          className="flex items-center rounded-full border border-[#E0DAD0] bg-white/95 p-1 shadow-2xs"
        >
          <button
            role="tab"
            aria-selected={viewMode === "my_reality"}
            type="button"
            onClick={() => onViewModeChange("my_reality")}
            className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
              viewMode === "my_reality"
                ? "bg-[#701A23] text-white shadow-2xs"
                : "text-[#524E48] hover:text-[#1A1918]"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>My Reality</span>
          </button>
          <button
            role="tab"
            aria-selected={viewMode === "event_impact"}
            type="button"
            onClick={() => onViewModeChange("event_impact")}
            className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
              viewMode === "event_impact"
                ? "bg-[#701A23] text-white shadow-2xs"
                : "text-[#524E48] hover:text-[#1A1918]"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Event Impact</span>
          </button>
        </div>

        {/* Scenario dropdown pill button */}
        {viewMode === "event_impact" && (
          <div ref={dropdownRef} className="relative">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={scenarioOpen}
              onClick={() => setScenarioOpen(!scenarioOpen)}
              data-testid="event-selector"
              className="flex items-center gap-1.5 rounded-full border border-[#E0DAD0] bg-white/95 px-3.5 py-2 text-xs font-semibold text-[#1A1918] shadow-2xs hover:border-[#CCC4B8] transition cursor-pointer max-w-[240px]"
            >
              <span className="truncate">{currentScenario?.label ?? "Select event"}</span>
              <ChevronDown className="h-3.5 w-3.5 text-[#8C867E] shrink-0" />
            </button>
            {scenarioOpen && (
              <ul
                role="listbox"
                className="absolute left-0 md:left-auto md:right-0 z-50 mt-2 w-72 overflow-hidden rounded-2xl border border-[#E8E2D8] bg-white py-1 shadow-xl"
              >
                {scenarios.map((s) => (
                  <li key={s.id} role="option" aria-selected={s.id === selectedScenarioId}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectScenarioId(s.id);
                        setScenarioOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs hover:bg-[#FAF8F5] transition cursor-pointer ${
                        s.id === selectedScenarioId ? "font-bold text-[#701A23] bg-[#FCF4F3]" : "text-[#1A1918]"
                      }`}
                    >
                      <span className="truncate">{s.label}</span>
                      <span className="shrink-0 text-[10.5px] font-medium text-[#8C867E] bg-[#FAF8F5] border border-[#ECE7DF] px-2 py-0.5 rounded-full">
                        {s.badge}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Notification Bell at far right */}
        <div ref={bellRef} className="relative">
          <button
            type="button"
            onClick={() => setBellOpen(!bellOpen)}
            aria-label="Graph notifications"
            aria-expanded={bellOpen}
            data-testid="graph-notifications-btn"
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[#E0DAD0] bg-white/95 text-[#3D3A36] shadow-2xs hover:border-[#CCC4B8] hover:text-[#1A1918] transition cursor-pointer"
          >
            <Bell className="h-4 w-4 stroke-[1.9]" />
            {alerts.length > 0 && (
              <span
                className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#701A23] ring-2 ring-white"
                aria-hidden="true"
              />
            )}
          </button>

          {bellOpen && (
            <div
              role="region"
              aria-label="Graph alerts"
              className="absolute right-0 z-50 mt-2 w-80 rounded-2xl border border-[#E8E2D8] bg-white p-3 shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-[#F0EBE3] pb-2 mb-2 px-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#1A1918]">
                  Reality Alerts
                </span>
                <span className="rounded-full bg-[#FAF8F5] border border-[#ECE7DF] px-2 py-0.5 text-[10px] font-semibold text-[#68645E]">
                  {alerts.length}
                </span>
              </div>
              {alerts.length === 0 ? (
                <p className="px-1 py-3 text-xs text-[#68645E]">
                  No active assumption threats in this view.
                </p>
              ) : (
                <ul className="max-h-64 space-y-1.5 overflow-y-auto">
                  {alerts.map((al) => (
                    <li key={al.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectAlertNode?.(al.nodeId);
                          setBellOpen(false);
                        }}
                        className="w-full rounded-xl border border-[#ECE7DF] bg-[#FAF8F5] px-3 py-2 text-left hover:bg-[#F2EDE5] transition cursor-pointer"
                      >
                        <span
                          className={`inline-block rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                            al.kind === "challenged" || al.kind === "at_risk"
                              ? "bg-[#FEE2E2] text-[#DC2626]"
                              : "bg-[#F3E8FF] text-[#7E22CE]"
                          }`}
                        >
                          {al.kind === "challenged"
                            ? "Challenged assumption"
                            : al.kind === "at_risk"
                            ? "Ambition at risk"
                            : "Action needed"}
                        </span>
                        <p className="mt-1 text-xs font-semibold text-[#1A1918] line-clamp-2">{al.title}</p>
                        {al.detail && (
                          <p className="mt-0.5 text-[10.5px] text-[#68645E] line-clamp-1">{al.detail}</p>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
