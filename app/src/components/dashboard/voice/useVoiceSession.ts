"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import api from "@/lib/api";
import { createLiveSession, LiveSession, VoiceState, TranscriptRole } from "./liveSession";

export type { VoiceState, TranscriptRole } from "./liveSession";

export interface TranscriptItem {
  id: string;
  role: TranscriptRole;
  turn: number;
  text: string;
}

export interface ActiveToolInfo {
  name: string;
  status: "started" | "done" | "error";
  data?: unknown;
}

interface UseVoiceSessionReturn {
  state: VoiceState;
  audioLevel: number;
  userText: string;
  agentText: string;
  transcripts: TranscriptItem[];
  activeTool: ActiveToolInfo | null;
  error: string | null;
  stopSession: () => void;
  // Whole seconds since the call connected; frozen when it ends.
  elapsedSec: number;
  isMuted: boolean;
  toggleMute: () => void;
  isHeld: boolean;
  toggleHold: () => void;
}

const MIN_LEVEL = 0.05;

const ACTIVE_STATES: VoiceState[] = ["listening", "processing", "speaking", "idle"];

export function useVoiceSession(
  isOpen: boolean,
  language: string,
  onToolAction?: (name: string, status: "started" | "done" | "error", data?: unknown) => void
): UseVoiceSessionReturn {
  // null until the session reports a state; the visible state is derived from isOpen meanwhile.
  const [liveState, setState] = useState<VoiceState | null>(null);
  const [audioLevel, setAudioLevel] = useState<number>(MIN_LEVEL);
  // Captions come from Gemini Live's own transcription of the audio, one line per speaker.
  const [userText, setUserText] = useState<string>("");
  const [agentText, setAgentText] = useState<string>("");
  const [transcripts, setTranscripts] = useState<TranscriptItem[]>([]);
  const [activeTool, setActiveTool] = useState<ActiveToolInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isHeld, setIsHeld] = useState<boolean>(false);
  // The timer runs from the first live state to the end of the call. Hold keeps it running.
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [now, setNow] = useState<number>(0);

  const sessionRef = useRef<LiveSession | null>(null);
  const mutedRef = useRef(false);
  const heldRef = useRef(false);
  const onToolRef = useRef(onToolAction);
  // Keep the latest values readable from callbacks and the render loop without writing refs during render.
  useEffect(() => {
    onToolRef.current = onToolAction;
  });

  useEffect(() => {
    if (!isOpen) return;

    // Per-run flag: React StrictMode runs this effect twice in dev, and the first run
    // is cleaned up before its token request resolves, so it never opens a socket.
    let cancelled = false;

    api
      .getWsToken()
      .then(({ token }) => {
        if (cancelled) return;
        const session = createLiveSession(token, language, {
          onState: (next) => {
            setState(next);
            if (next === "stopped" || next === "error") setEndedAt((prev) => prev ?? Date.now());
            else if (next !== "connecting" && ACTIVE_STATES.includes(next)) setStartedAt((prev) => prev ?? Date.now());
          },
          onLevel: (level) => setAudioLevel(Math.max(MIN_LEVEL, level)),
          onTranscript: (role, turn, text) => {
            setTranscripts((prev) => {
              const id = `${role}-${turn}`;
              const idx = prev.findIndex((item) => item.id === id);
              if (idx >= 0) {
                const nextList = [...prev];
                nextList[idx] = { id, role, turn, text };
                return nextList;
              }
              return [...prev, { id, role, turn, text }];
            });

            if (role === "user") {
              // A new user utterance starts a new exchange, so the previous reply is cleared.
              setUserText(text);
              setAgentText("");
            } else {
              setAgentText(text);
            }
          },
          onTool: (name, status, data) => {
            setActiveTool({ name, status, data });
            onToolRef.current?.(name, status, data);
          },
          onError: (message) => setError((prev) => prev ?? message),
        });
        sessionRef.current = session;
        if (mutedRef.current) session.setMuted(true);
        if (heldRef.current) session.setHeld(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Voice session could not be started");
        setState("error");
      });

    return () => {
      cancelled = true;
      sessionRef.current?.end();
      sessionRef.current = null;
      // Reset for the next call so a reopened overlay starts clean.
      mutedRef.current = false;
      heldRef.current = false;
      setIsMuted(false);
      setIsHeld(false);
      setError(null);
      setUserText("");
      setAgentText("");
      setTranscripts([]);
      setActiveTool(null);
      setAudioLevel(MIN_LEVEL);
      setState(null);
      setStartedAt(null);
      setEndedAt(null);
      setNow(0);
    };
  }, [isOpen, language]);

  // Ticks once a second while the call is running; a finished call keeps its last value.
  useEffect(() => {
    if (startedAt === null || endedAt !== null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [startedAt, endedAt]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setIsMuted(next);
    sessionRef.current?.setMuted(next);
  }, []);

  const toggleHold = useCallback(() => {
    const next = !heldRef.current;
    heldRef.current = next;
    setIsHeld(next);
    sessionRef.current?.setHeld(next);
  }, []);

  const stopSession = useCallback(() => {
    sessionRef.current?.end();
    sessionRef.current = null;
    setState("stopped");
    setEndedAt((prev) => prev ?? Date.now());
  }, []);

  const state: VoiceState = liveState ?? (isOpen ? "connecting" : "idle");
  const clock = endedAt ?? Math.max(now, startedAt ?? 0);
  const elapsedSec = startedAt === null ? 0 : Math.max(0, Math.floor((clock - startedAt) / 1000));

  return {
    state,
    audioLevel,
    userText,
    agentText,
    transcripts,
    activeTool,
    error,
    stopSession,
    elapsedSec,
    isMuted,
    toggleMute,
    isHeld,
    toggleHold,
  };
}
