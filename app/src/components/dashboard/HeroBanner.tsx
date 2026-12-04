"use client";

import React from "react";
import Image from "next/image";
import { useClientValue } from "@/hooks/useClientValue";

interface HeroBannerProps {
  fullName: string | null;
}

function greetingFor(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function HeroBanner({ fullName }: HeroBannerProps) {
  // Client-only so server and client markup match.
  const hour = useClientValue(() => new Date().getHours());
  const greeting = hour === null ? "Welcome" : greetingFor(hour);
  const firstName = fullName?.trim().split(/\s+/)[0];

  return (
    <section className="shrink-0 relative w-full rounded-2xl md:rounded-3xl overflow-hidden min-h-[190px] sm:min-h-[220px] md:min-h-[235px] border border-[#ECE7DF] shadow-xs group">
      {/* Background Photography Image */}
      <Image
        src="/images/dashboard/hero-traveler-sunset.jpg"
        alt="Traveler overlooking mountain sunrise"
        fill
        sizes="(max-width: 1024px) 100vw, 1200px)"
        priority
        className="object-cover object-center select-none"
      />

      {/* Deep Cinematic Gradient Overlay for crisp contrast */}
      <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/55 to-transparent z-10 pointer-events-none" />

      {/* Banner Inner Content */}
      <div className="relative z-20 h-full p-4.5 sm:p-6 md:p-8 flex flex-col justify-between">
        {/* Top Subtitle */}
        <div>
          <p className="text-[11.5px] sm:text-[12px] md:text-[13px] font-semibold text-white/90 font-dm-sans">
            {firstName ? `${greeting}, ${firstName}` : greeting}
          </p>

          {/* Main Headline */}
          <h2 className="font-sans font-bold text-[22.5px] min-[400px]:text-[26.5px] sm:text-[30.5px] md:text-[34px] text-white leading-[1.15] mt-1.5 tracking-tight">
            Here&apos;s what changed
            <br />
            for <span className="text-[#DE6A52]">your goal today.</span>
          </h2>


        </div>

        {/* Editorial Quote (Desktop top-right) */}
        <div className="absolute top-6 right-8 max-w-[230px] text-left hidden lg:block select-none">
          <blockquote className="font-sans text-white/90 text-[13px] leading-relaxed italic font-normal">
            We watch the world events
            <br />
            and only tell you
            <br />
            what affects your plan.
          </blockquote>
          <div className="w-full h-[1px] bg-white/25 mt-3" />
        </div>
      </div>
    </section>
  );
}
