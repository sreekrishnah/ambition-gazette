"use client";

import React from "react";
import dynamic from "next/dynamic";
import type { VoiceState } from "./useVoiceSession";
import type { GazzyAnimState } from "@/components/gazzy/GazzyMascot";

export type { GazzyAnimState };

const GazzyMascotDynamic = dynamic(
  () => import("@/components/gazzy/GazzyMascot").then((mod) => mod.GazzyMascot),
  {
    ssr: false,
    loading: () => (
      <div
        className="w-[230px] sm:w-[260px] h-[260px] sm:h-[290px] flex flex-col items-center justify-center select-none"
        aria-hidden="true"
      >
        <div className="w-6 h-6 border-2 border-[#701A23] border-t-transparent rounded-full animate-spin" />
        <span className="text-[9.5px] font-medium text-[#701A23] mt-1.5 font-dm-sans">
          Loading Gazzy...
        </span>
      </div>
    ),
  }
);

interface Gazzy3DCanvasProps {
  state: VoiceState | GazzyAnimState;
  audioLevel?: number;
  className?: string;
  interactive?: boolean;
  onClick?: () => void;
}

export function Gazzy3DCanvas({
  state,
  audioLevel = 0,
  className = "",
  interactive = true,
  onClick,
}: Gazzy3DCanvasProps) {
  return (
    <GazzyMascotDynamic
      state={state}
      audioLevel={audioLevel}
      className={className}
      interactive={interactive}
      onClick={onClick}
    />
  );
}
