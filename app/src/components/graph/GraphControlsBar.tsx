"use client";

import React from "react";
import {
  Compass,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
} from "lucide-react";

interface Props {
  zoomPct: number;
  isFullscreen: boolean;
  hasFocus: boolean;
  onZoom: (dir: 1 | -1) => void;
  onResetView: () => void;
  onToggleFullscreen: () => void;
}

/**
 * Compact bottom viewport control dock: Reset view, Zoom % + In/Out, and Fullscreen.
 */
export function GraphControlsBar(p: Props) {
  return (
    <div
      className="flex items-center gap-1.5 rounded-full border border-[#E6DDD0] bg-white/95 backdrop-blur-md px-2 py-1.5 shadow-lg font-dm-sans"
      data-testid="controls-bar"
      style={{ transform: "none" }}
    >
      <button
        type="button"
        onClick={p.onResetView}
        aria-label="Reset view to full graph"
        data-testid="reset-camera-btn"
        title="Reset view"
        className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
          p.hasFocus
            ? "border-[#701A23] bg-[#FCF4F3] text-[#701A23]"
            : "border-[#E0DAD0] bg-[#FAF8F5] text-[#524E48] hover:text-[#1A1918]"
        }`}
      >
        <Compass className="h-3 w-3" />
        <span className="hidden sm:inline">Reset</span>
      </button>

      <div className="flex items-center rounded-full border border-[#E0DAD0] bg-[#FAF8F5] px-1 py-0.5">
        <button
          type="button"
          onClick={() => p.onZoom(-1)}
          aria-label="Zoom out"
          data-testid="zoom-out-btn"
          className="p-1 text-[#524E48] hover:text-[#1A1918] cursor-pointer"
        >
          <Minus className="h-3 w-3" />
        </button>
        <span
          data-testid="zoom-pct"
          className="w-10 text-center text-[10.5px] font-semibold tabular-nums text-[#1A1918]"
        >
          {Math.round(p.zoomPct)}%
        </span>
        <button
          type="button"
          onClick={() => p.onZoom(1)}
          aria-label="Zoom in"
          data-testid="zoom-in-btn"
          className="p-1 text-[#524E48] hover:text-[#1A1918] cursor-pointer"
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>

      <button
        type="button"
        onClick={p.onToggleFullscreen}
        aria-label={p.isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
        aria-pressed={p.isFullscreen}
        data-testid="fullscreen-btn"
        className="flex h-7 w-7 items-center justify-center rounded-full border border-[#E0DAD0] bg-[#FAF8F5] text-[#524E48] hover:text-[#1A1918] transition cursor-pointer"
      >
        {p.isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}
