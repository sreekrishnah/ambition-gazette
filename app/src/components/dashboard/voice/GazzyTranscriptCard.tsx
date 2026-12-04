"use client";

import React, { useEffect, useRef } from "react";
import type { VoiceState, TranscriptItem } from "./useVoiceSession";

export interface GazzyTranscriptCardProps {
  state: VoiceState;
  audioLevel: number;
  transcripts: TranscriptItem[];
  userText: string;
  agentText: string;
  elapsedSec?: number;
  isMuted?: boolean;
  onToggleMute?: () => void;
  isHeld?: boolean;
  onToggleHold?: () => void;
  onEnd?: () => void;
  error?: string | null;
}

type ActiveSpeaker = "YOU" | "GAZZY";

/**
 * GazzyTranscriptCard:
 * Floating conversation card positioned next to the 3D Gazzy avatar.
 * Displays a scrollable live transcript that auto-scrolls as AI/user speech streams in,
 * along with animated waveform and call controls.
 */
export function GazzyTranscriptCard({
  state,
  audioLevel = 0,
  userText,
  agentText,
  transcripts,
  isMuted = false,
  onToggleMute,
  isHeld = false,
  onToggleHold,
  onEnd,
  error,
}: GazzyTranscriptCardProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);
  const prevTurnCountRef = useRef(0);

  const trimmedUser = userText.trim();
  const trimmedAgent = agentText.trim();

  let speaker: ActiveSpeaker = "YOU";
  let displayText = "Listening to you...";
  if (state === "speaking" || trimmedAgent.length > 0) {
    speaker = "GAZZY";
    displayText = trimmedAgent || "Speaking...";
  } else if (trimmedUser.length > 0) {
    speaker = "YOU";
    displayText = trimmedUser;
  } else if (transcripts.length > 0) {
    const last = transcripts[transcripts.length - 1];
    speaker = last.role === "user" ? "YOU" : "GAZZY";
    displayText = last.text;
  }

  // Keep transcript scrolled to the latest speech unless the user manually scrolled up to read earlier lines.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (transcripts.length !== prevTurnCountRef.current) {
      prevTurnCountRef.current = transcripts.length;
      autoScrollRef.current = true;
    }
    if (autoScrollRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [transcripts, displayText, speaker]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    autoScrollRef.current = distanceFromBottom < 24;
  };

  // Is the current active speaker actively producing speech audio?
  const isSpeaking =
    (speaker === "GAZZY" && state === "speaking") ||
    (speaker === "YOU" && state === "listening" && (audioLevel > 0.03 || userText.length > 0));

  const level = Math.min(Math.max(audioLevel, 0), 1);

  // 5 Waveform bars
  const barHeights = isSpeaking
    ? [
        Math.max(4, Math.min(14, 5 + level * 10)),
        Math.max(6, Math.min(18, 8 + level * 14)),
        Math.max(8, Math.min(22, 12 + level * 18)),
        Math.max(5, Math.min(16, 7 + level * 12)),
        Math.max(4, Math.min(14, 5 + level * 10)),
      ]
    : [6, 10, 14, 9, 6];

  return (
    <aside
      aria-label="Live conversation transcript"
      className="fixed right-[108px] md:right-[156px] bottom-16 md:bottom-10 z-40 w-[275px] sm:w-[305px] max-w-[calc(100vw-124px)] md:max-w-[calc(100vw-172px)] bg-[#FAF7F2] rounded-[24px] border border-[#701A23]/30 shadow-[0_10px_30px_rgba(112,26,35,0.09),0_2px_8px_rgba(0,0,0,0.04)] px-4 py-3 font-dm-sans animate-in fade-in slide-in-from-right-3 duration-200 pointer-events-auto"
    >
      {/* Top Row: Avatar + Speaker Label + Divider + Audio Waveform */}
      <div className="flex items-center justify-between select-none">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-full bg-[#F5E6E8] flex items-center justify-center shrink-0">
            {speaker === "YOU" ? (
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-[#701A23]" aria-hidden="true">
                <circle cx="12" cy="7" r="4" />
                <path d="M4 21v-2a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v2" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-[#701A23]" aria-hidden="true">
                <path d="M12 2l2.4 6.9 6.6 2.1-5.1 4.5 1.5 7-6-3.8-6 3.8 1.5-7-5.1-4.5 6.6-2.1z" />
              </svg>
            )}
          </div>

          <span className="text-[12px] font-bold text-[#701A23] tracking-wider uppercase">
            {speaker}
          </span>
        </div>

        <div className="flex items-center gap-2 pr-1">
          <div className="h-3.5 w-[1px] bg-stone-300/70" aria-hidden="true" />
          <div className="flex items-center gap-[2.5px] h-5" aria-label={isSpeaking ? "Speaking" : "Quiet"}>
            {barHeights.map((h, i) => (
              <span
                key={i}
                className="w-[2.5px] rounded-full bg-[#701A23] transition-all duration-75"
                style={{
                  height: `${h}px`,
                  opacity: isSpeaking ? 0.9 : 0.45,
                }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Scrollable Transcript Content */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        tabIndex={0}
        aria-live="polite"
        className="mt-2 max-h-[128px] sm:max-h-[160px] overflow-y-auto overscroll-contain touch-pan-y pr-1.5 pl-1 space-y-2 select-text focus:outline-none"
        style={{
          scrollbarWidth: "thin",
          scrollbarColor: "#D6C5C7 transparent",
        }}
      >
        {error ? (
          <p className="text-[12px] text-[#B42318] leading-relaxed">{error}</p>
        ) : transcripts.length > 0 ? (
          transcripts.map((item) => {
            const isAgent = item.role !== "user";
            return (
              <div key={item.id} className="text-[12px] leading-relaxed text-[#2C2725]">
                {transcripts.length > 1 && (
                  <span
                    className={`mr-1.5 text-[10.5px] font-bold uppercase tracking-wide ${
                      isAgent ? "text-[#701A23]" : "text-[#68645E]"
                    }`}
                  >
                    {isAgent ? "Gazzy:" : "You:"}
                  </span>
                )}
                <span className="whitespace-pre-wrap break-words">{item.text}</span>
              </div>
            );
          })
        ) : (
          <p className="text-[12px] text-[#2C2725] leading-relaxed whitespace-pre-wrap break-words">
            {displayText}
          </p>
        )}
      </div>

      {/* Action Controls: Mute, Hold, End Call */}
      <div className="mt-2.5 pt-2 border-t border-[#701A23]/12 flex items-center justify-between gap-1.5 select-none">
        <button
          type="button"
          onClick={onToggleMute}
          aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
          aria-pressed={isMuted}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1 px-2 rounded-full text-[10.5px] font-semibold transition cursor-pointer active:scale-95 ${
            isMuted
              ? "bg-[#FEE2E2] text-[#991B1B] border border-[#F87171]/40 hover:bg-[#FCA5A5]/60"
              : "bg-[#701A23]/5 text-[#701A23] border border-[#701A23]/15 hover:bg-[#701A23]/10"
          }`}
        >
          {isMuted ? (
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true">
              <path d="M19 11h-2a4.98 4.98 0 0 1-.95 2.92l1.46 1.46C18.42 14.07 19 12.61 19 11zm-5.71 5.71L12 17a6.99 6.99 0 0 1-7-6H3a8.98 8.98 0 0 0 8 7.92V21h2v-2.08c1.07-.15 2.07-.54 2.95-1.12l-2.66-2.09zM4.27 3L3 4.27l6.01 6.01V11a3 3 0 0 0 5.12 2.12l4.6 4.6 1.27-1.27L4.27 3zM15 5a3 3 0 0 0-5.74-.95L15 9.79V5z" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true">
              <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z" />
            </svg>
          )}
          <span>{isMuted ? "Unmute" : "Mute"}</span>
        </button>

        <button
          type="button"
          onClick={onToggleHold}
          aria-label={isHeld ? "Resume call" : "Hold call"}
          aria-pressed={isHeld}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1 px-2 rounded-full text-[10.5px] font-semibold transition cursor-pointer active:scale-95 ${
            isHeld
              ? "bg-[#FEF3C7] text-[#92400E] border border-[#FCD34D] hover:bg-[#FDE68A]"
              : "bg-[#701A23]/5 text-[#701A23] border border-[#701A23]/15 hover:bg-[#701A23]/10"
          }`}
        >
          {isHeld ? (
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true">
              <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
            </svg>
          )}
          <span>{isHeld ? "Resume" : "Hold"}</span>
        </button>

        <button
          type="button"
          onClick={onEnd}
          aria-label="End call"
          className="flex-1 flex items-center justify-center gap-1.5 py-1 px-2 rounded-full text-[10.5px] font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] active:scale-95 shadow-sm transition cursor-pointer"
        >
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true">
            <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.28 8.76 7.42 7 12 7s8.72 1.76 11.71 4.67c.39.39.39 1.02 0 1.41l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28-.79-.74-1.69-1.36-2.67-1.85-.33-.16-.56-.5-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z" />
          </svg>
          <span>End</span>
        </button>
      </div>
    </aside>
  );
}
