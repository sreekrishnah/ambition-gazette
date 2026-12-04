"use client";

import React, { useState, useCallback } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Gazzy3DCanvas, type GazzyAnimState } from "./Gazzy3DCanvas";
import { GazzySpeechBubble } from "./GazzySpeechBubble";
import { GazzyTranscriptCard } from "./GazzyTranscriptCard";
import { useVoiceSession, type VoiceState } from "./useVoiceSession";
import { screenTargetForTool } from "./agentScreenTarget";
import { focusStory } from "@/lib/agentFocus";
import { hasClientSession } from "@/lib/auth";
import { isGazzyForbiddenRoute } from "../AgentProvider";

export interface GazzyCompanionWidgetProps {
  openCallTrigger?: number;
}

export function GazzyCompanionWidget({ openCallTrigger }: GazzyCompanionWidgetProps = {}) {
  const router = useRouter();
  const pathname = usePathname();

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isMounted, setIsMounted] = useState<boolean>(false);

  React.useEffect(() => {
    setIsMounted(true);
    const updateAuth = () => {
      setIsAuthenticated(hasClientSession());
    };
    updateAuth();
    window.addEventListener("focus", updateAuth);
    window.addEventListener("pageshow", updateAuth);
    document.addEventListener("visibilitychange", updateAuth);
    return () => {
      window.removeEventListener("focus", updateAuth);
      window.removeEventListener("pageshow", updateAuth);
      document.removeEventListener("visibilitychange", updateAuth);
    };
  }, [pathname]);

  const isForbidden = isGazzyForbiddenRoute(pathname);

  const [isSessionActive, setIsSessionActive] = useState(false);
  const [selectedLanguage, setSelectedLanguage] = useState<string>("English");
  const [isBubbleOpen, setIsBubbleOpen] = useState(false);
  const [companionAnimState, setCompanionAnimState] = useState<GazzyAnimState | null>(null);

  // React to openCallTrigger without destroying or remounting 3D scene
  React.useEffect(() => {
    if (openCallTrigger && openCallTrigger > 0) {
      if (!isSessionActive && !isBubbleOpen) {
        setIsBubbleOpen(true);
        setCompanionAnimState("language_selection");
      }
    }
  }, [openCallTrigger, isSessionActive, isBubbleOpen]);

  // The screen follows the agent as soon as it starts a tool, using the tool's own arguments.
  const handleToolAction = useCallback(
    (name: string, status: "started" | "done" | "error", data?: unknown) => {
      // The server names the story being discussed; the Today list opens and highlights it.
      if (name === "show_story") {
        const storyId = typeof data === "object" && data !== null ? (data as { storyId?: unknown }).storyId : undefined;
        if (typeof storyId === "string") {
          focusStory(storyId);
          if (window.location.pathname !== "/today") router.push("/today");
        }
        return;
      }
      if (status !== "started") return;
      const target = screenTargetForTool(name, data);
      if (target && target !== `${window.location.pathname}${window.location.search}`) router.push(target);
    },
    [router]
  );

  // Existing Bidi live voice session
  const {
    state: voiceState,
    audioLevel,
    userText,
    agentText,
    transcripts,
    stopSession,
    elapsedSec,
    isMuted,
    toggleMute,
    isHeld,
    toggleHold,
    error,
  } = useVoiceSession(isSessionActive, selectedLanguage, handleToolAction);

  // Dev & testing hook for automated verification of animations and live transcript pill
  const [testOverride, setTestOverride] = useState<{
    active?: boolean;
    userText?: string;
    agentText?: string;
    state?: VoiceState;
    audioLevel?: number;
    isMuted?: boolean;
    isHeld?: boolean;
  } | null>(null);

  React.useEffect(() => {
    if (typeof window !== "undefined") {
      (window as unknown as {
        __TEST_SET_GAZZY_STATE?: (s: GazzyAnimState | null) => void;
        __TEST_SET_NOVA_STATE?: (s: GazzyAnimState | null) => void;
        __TEST_SET_TRANSCRIPT_SESSION?: (data: {
          active: boolean;
          userText?: string;
          agentText?: string;
          state?: VoiceState;
          audioLevel?: number;
          isMuted?: boolean;
          isHeld?: boolean;
        } | null) => void;
      }).__TEST_SET_GAZZY_STATE = (s) => {
        setCompanionAnimState(s);
      };
      (window as unknown as {
        __TEST_SET_NOVA_STATE?: (s: GazzyAnimState | null) => void;
      }).__TEST_SET_NOVA_STATE = (s) => {
        setCompanionAnimState(s);
      };
      (window as unknown as {
        __TEST_SET_TRANSCRIPT_SESSION?: (data: {
          active: boolean;
          userText?: string;
          agentText?: string;
          state?: VoiceState;
          audioLevel?: number;
          isMuted?: boolean;
          isHeld?: boolean;
        } | null) => void;
      }).__TEST_SET_TRANSCRIPT_SESSION = (data) => {
        setTestOverride(data);
      };
    }
  }, []);

  const effectiveIsSessionActive = testOverride?.active !== undefined ? testOverride.active : isSessionActive;
  const effectiveVoiceState = testOverride?.state || voiceState;
  const effectiveAudioLevel = testOverride?.audioLevel !== undefined ? testOverride.audioLevel : audioLevel;
  const effectiveUserText = testOverride?.userText !== undefined ? testOverride.userText : userText;
  const effectiveAgentText = testOverride?.agentText !== undefined ? testOverride.agentText : agentText;
  const effectiveIsMuted = testOverride?.isMuted !== undefined ? testOverride.isMuted : isMuted;
  const effectiveIsHeld = testOverride?.isHeld !== undefined ? testOverride.isHeld : isHeld;

  const handleToggleMute = useCallback(() => {
    if (testOverride) {
      setTestOverride((prev) => (prev ? { ...prev, isMuted: !prev.isMuted } : null));
    }
    toggleMute();
  }, [testOverride, toggleMute]);

  const handleToggleHold = useCallback(() => {
    if (testOverride) {
      setTestOverride((prev) => (prev ? { ...prev, isHeld: !prev.isHeld } : null));
    }
    toggleHold();
  }, [testOverride, toggleHold]);

  // Derive visual 3D mascot state
  // During a call the live voice state always drives the mascot (listening, thinking, speaking). The one-off overrides
  // (connecting, closing, language picker) only apply outside a call; otherwise "connecting", set when the call starts,
  // would keep the mascot idle for the whole conversation and the talking animations would never play.
  const visualState: VoiceState | GazzyAnimState = effectiveIsSessionActive
    ? effectiveVoiceState
    : companionAnimState
    ? companionAnimState
    : isBubbleOpen
    ? "language_selection"
    : "idle";

  // When user clicks the floating 3D Gazzy mascot
  const handleGazzyClick = useCallback(() => {
    if (isSessionActive) {
      // If already speaking, do nothing or acknowledge
      return;
    }

    if (isBubbleOpen) {
      setIsBubbleOpen(false);
      setCompanionAnimState("idle");
    } else {
      setIsBubbleOpen(true);
      setCompanionAnimState("language_selection");
    }
  }, [isSessionActive, isBubbleOpen]);

  // When user picks a language and starts talking
  const handleStartConversation = useCallback((language: string) => {
    setSelectedLanguage(language);
    setIsBubbleOpen(false);
    setCompanionAnimState("connecting");
    setIsSessionActive(true);
  }, []);

  // When session ends: play Thankful gratitude gesture before returning to idle
  const handleEndSession = useCallback(() => {
    stopSession();
    setIsSessionActive(false);
    setCompanionAnimState("closing");
    setTimeout(() => {
      setCompanionAnimState("idle");
    }, 3100);
  }, [stopSession]);

  const handleEndCall = useCallback(() => {
    if (testOverride) {
      setTestOverride(null);
    }
    handleEndSession();
  }, [testOverride, handleEndSession]);

  // If navigating to a restricted page or logging out during active session, stop voice session cleanly
  React.useEffect(() => {
    if (isForbidden || !isAuthenticated) {
      if (isSessionActive) {
        stopSession();
        setIsSessionActive(false);
      }
    }
  }, [isForbidden, isAuthenticated, isSessionActive, stopSession]);

  // Gazzy ONLY comes after user login, and must NEVER be shown on landing page, login, or signup
  if (!isMounted || !isAuthenticated || isForbidden) {
    return null;
  }

  return (
    <div className="select-none pointer-events-auto">
      {/* 1. Speech Bubble Language Selector (Visible above Gazzy before session starts) */}
      <GazzySpeechBubble
        isOpen={isBubbleOpen && !effectiveIsSessionActive}
        onSelectLanguageAndStart={handleStartConversation}
        onClose={() => {
          setIsBubbleOpen(false);
          setCompanionAnimState("idle");
        }}
      />

      {/* 2. Floating Conversation Transcript Card (Visible to Gazzy's left during active session) */}
      {effectiveIsSessionActive && (
        <GazzyTranscriptCard
          state={effectiveVoiceState}
          audioLevel={effectiveAudioLevel}
          transcripts={transcripts}
          userText={effectiveUserText}
          agentText={effectiveAgentText}
          elapsedSec={elapsedSec}
          isMuted={effectiveIsMuted}
          onToggleMute={handleToggleMute}
          isHeld={effectiveIsHeld}
          onToggleHold={handleToggleHold}
          onEnd={handleEndCall}
          error={error}
        />
      )}

      {/* 3. The 3D Gazzy Mascot (Freed from box with ample gesture space and zero rectangular artifact) */}
      <div
        className="fixed -right-6 sm:-right-9 bottom-16 md:bottom-1 z-40 origin-bottom-right scale-[0.6] md:scale-100 flex flex-col items-center pointer-events-none"
        aria-label="Gazzy 3D AI Companion"
      >
        <div className="relative w-[230px] sm:w-[260px] h-[260px] sm:h-[290px] pointer-events-auto">
          <Gazzy3DCanvas
            state={visualState}
            audioLevel={effectiveAudioLevel}
            interactive={!effectiveIsSessionActive}
            onClick={handleGazzyClick}
            className="w-full h-full"
          />
        </div>

        {/* Floating pill tag under Gazzy - ALWAYS VISIBLE */}
        <button
          type="button"
          onClick={handleGazzyClick}
          aria-label="Click to talk with Gazzy"
          className="-mt-3 mb-1 sm:mb-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/95 backdrop-blur-sm border border-[#E8E2D9] text-[#701A23] text-[11px] font-semibold font-dm-sans shadow-md hover:bg-[#FAF8F5] hover:scale-105 active:scale-95 transition cursor-pointer pointer-events-auto z-50"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              effectiveIsSessionActive ? "bg-[#DC2626] animate-ping" : "bg-[#16A34A] animate-pulse"
            }`}
          />
          {effectiveIsSessionActive ? "Speaking with Gazzy" : "Talk with Gazzy"}
        </button>
      </div>
    </div>
  );
}
