"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { GazzyCompanionWidget } from "./voice/GazzyCompanionWidget";
import { hasClientSession } from "@/lib/auth";

interface AgentCallContextValue {
  openCall: () => void;
}

const AgentCallContext = createContext<AgentCallContextValue | null>(null);

/**
 * Route check:
 * Gazzy 3D avatar is ONLY visible on:
 * - Today ("/today", "/dashboard")
 * - My Plan ("/ambitions", "/my-ambitions")
 * - History ("/agent")
 * - Next Steps ("/actions")
 * Gazzy is strictly NOT shown on any other page.
 */
const ALLOWED_GAZZY_ROUTES = new Set([
  "/today",
  "/dashboard",
  "/ambitions",
  "/my-ambitions",
  "/agent",
  "/actions",
]);

export function isGazzyAllowedRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const clean = pathname.replace(/\/+$/, "") || "/";
  return ALLOWED_GAZZY_ROUTES.has(clean);
}

export function isGazzyForbiddenRoute(pathname: string | null | undefined): boolean {
  return !isGazzyAllowedRoute(pathname);
}

/** Owns the persistent 3D Gazzy companion and conversation context. */
export function AgentProvider({ children }: { children: React.ReactNode }) {
  const [callTrigger, setCallTrigger] = useState(0);
  const openCall = useCallback(() => setCallTrigger((prev) => prev + 1), []);
  const value = useMemo(() => ({ openCall }), [openCall]);

  const pathname = usePathname();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isMounted, setIsMounted] = useState<boolean>(false);

  useEffect(() => {
    setIsMounted(true);
    const updateAuth = () => {
      setIsAuthenticated(hasClientSession());
    };

    updateAuth();

    // Re-verify session status on window focus, pageshow (bfcache), and visibility changes
    window.addEventListener("focus", updateAuth);
    window.addEventListener("pageshow", updateAuth);
    document.addEventListener("visibilitychange", updateAuth);

    return () => {
      window.removeEventListener("focus", updateAuth);
      window.removeEventListener("pageshow", updateAuth);
      document.removeEventListener("visibilitychange", updateAuth);
    };
  }, [pathname]);

  // Gazzy ONLY comes after user login, and only on today, myplan, history, and next step pages
  const shouldRenderGazzy = isMounted && isAuthenticated && isGazzyAllowedRoute(pathname);

  return (
    <AgentCallContext.Provider value={value}>
      {children}
      {shouldRenderGazzy && <GazzyCompanionWidget openCallTrigger={callTrigger} />}
    </AgentCallContext.Provider>
  );
}

export function useAgentCall(): AgentCallContextValue {
  const ctx = useContext(AgentCallContext);
  if (!ctx) throw new Error("useAgentCall must be used inside AgentProvider.");
  return ctx;
}
