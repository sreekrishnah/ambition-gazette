"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Home, Target, LogOut, History, ListChecks, Network } from "lucide-react";
import { logoutUser } from "@/app/actions";
import { clearClientSession } from "@/lib/auth";
import { LogoutConfirmModal } from "@/components/dashboard/LogoutConfirmModal";

type NavKey = "home" | "ambitions" | "agent" | "graph" | "actions";

interface DashboardSidebarProps {
  activeNav?: NavKey;
}

// Plain, everyday names. Graph Explorer (/graph) is the 3D Reality Graph.
// `short` is the one-word label for the phone's bottom bar, where six items share 375 px.
const NAV: Array<{ key: NavKey; href: string; label: string; short: string; Icon: typeof Home }> = [
  { key: "home", href: "/today", label: "Today", short: "Today", Icon: Home },
  { key: "ambitions", href: "/ambitions", label: "My Plan", short: "Plan", Icon: Target },
  { key: "actions", href: "/actions", label: "Next Steps", short: "Steps", Icon: ListChecks },
  { key: "agent", href: "/agent", label: "Voice Recaps", short: "Recaps", Icon: History },
  { key: "graph", href: "/graph", label: "Graph Explorer", short: "Graph", Icon: Network },
];

export function DashboardSidebar({ activeNav = "home" }: DashboardSidebarProps) {
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleConfirmLogout = async () => {
    setIsLoggingOut(true);
    try {
      await logoutUser();
    } catch (err: unknown) {
      console.error("Logout error:", err);
    } finally {
      clearClientSession();
      window.location.replace("/login");
    }
  };

  const logo = (
    <Link href="/today" className="flex items-center justify-center group">
      <Image
        src="/images/logo.png"
        alt="Ambition Gazette"
        width={170}
        height={75}
        className="w-[130px] md:w-[160px] h-auto max-h-[58px] object-contain mix-blend-multiply transition-transform group-hover:scale-[1.02]"
        priority
      />
    </Link>
  );

  return (
    <>
      {/* Phone: top bar and bottom tabs */}
      <header className="md:hidden w-full bg-[#FAF8F5] border-b border-[#ECE7DF] px-4 py-2.5 flex items-center sticky top-0 z-30">
        {logo}
      </header>

      <nav
        aria-label="Main menu"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#FAF8F5]/95 backdrop-blur-md border-t border-[#ECE7DF] px-2 py-1.5 flex items-center justify-around shadow-[0_-2px_8px_rgba(0,0,0,0.03)]"
      >
        {NAV.map(({ key, href, label, short, Icon }) => (
          <Link
            key={key}
            href={href}
            aria-label={label}
            aria-current={activeNav === key ? "page" : undefined}
            className={`flex flex-col items-center justify-center py-1 px-1 rounded-lg min-w-0 flex-1 transition ${
              activeNav === key ? "text-[#701A23] font-semibold" : "text-[#68645E] hover:text-[#1A1918]"
            }`}
          >
            <Icon className="w-5 h-5" />
            <span className="text-[10.5px] mt-0.5 font-dm-sans">{short}</span>
          </Link>
        ))}
        <button
          onClick={() => setShowLogoutConfirm(true)}
          type="button"
          className="flex flex-col items-center justify-center py-1 px-1 rounded-lg min-w-0 flex-1 text-[#68645E] hover:text-[#701A23] transition cursor-pointer"
          aria-label="Sign out"
        >
          <LogOut className="w-5 h-5" />
          <span className="text-[10.5px] mt-0.5 font-dm-sans">Sign out</span>
        </button>
      </nav>

      {/* Desktop: side menu */}
      <aside className="hidden md:flex w-[220px] lg:w-[230px] shrink-0 border-r border-[#ECE7DF] bg-[#FAF8F5] px-5 py-5 flex-col justify-between h-full overflow-y-auto z-30">
        <div>
          <div className="w-full flex justify-center items-center">{logo}</div>
          <nav className="mt-3.5 space-y-1.5 font-dm-sans" aria-label="Main menu">
            {NAV.map(({ key, href, label, Icon }) => (
              <Link
                key={key}
                href={href}
                aria-current={activeNav === key ? "page" : undefined}
                className={`flex items-center gap-3.5 px-3.5 py-2.5 rounded-xl text-[13px] transition ${
                  activeNav === key
                    ? "bg-[#F8EAE7] text-[#701A23] font-semibold"
                    : "text-[#524E48] hover:text-[#1A1918] hover:bg-[#F2EDE5]/60 font-medium"
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
                <span>{label}</span>
              </Link>
            ))}
          </nav>
        </div>

        <div className="pt-3 border-t border-[#ECE7DF] mt-auto font-dm-sans">
          <button
            type="button"
            onClick={() => setShowLogoutConfirm(true)}
            className="w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-xl text-[#524E48] hover:text-[#701A23] hover:bg-[#F8EAE7]/70 font-medium text-[13px] transition text-left cursor-pointer"
          >
            <LogOut className="w-[18px] h-[18px]" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <LogoutConfirmModal
        isOpen={showLogoutConfirm}
        isLoggingOut={isLoggingOut}
        onClose={() => {
          if (!isLoggingOut) setShowLogoutConfirm(false);
        }}
        onConfirm={handleConfirmLogout}
      />
    </>
  );
}
