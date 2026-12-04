"use client";

import React, { useEffect, useRef, useState, useMemo } from "react";
import { Check, Search, X } from "lucide-react";
import api from "@/lib/api";
import { DEFAULT_VOICE_LANGUAGE, isVoiceLanguage } from "@/lib/languages";

interface GazzySpeechBubbleProps {
  isOpen: boolean;
  onSelectLanguageAndStart: (language: string) => void;
  onClose: () => void;
}

type FlagCode = "GB" | "IN" | "BD" | "ES" | "FR" | "DE" | "CN";

interface LanguageItem {
  id: string; // Backend voice language ID (matches VOICE_LANGUAGES)
  nativeName: string;
  label: string;
  flagCode: FlagCode;
}

const ALL_LANGUAGES: LanguageItem[] = [
  { id: "English", nativeName: "English", label: "English", flagCode: "GB" },
  { id: "Hindi", nativeName: "हिंदी", label: "हिंदी (Hindi)", flagCode: "IN" },
  { id: "Bengali", nativeName: "বাংলা", label: "বাংলা (Bengali)", flagCode: "BD" },
  { id: "Tamil", nativeName: "தமிழ்", label: "தமிழ் (Tamil)", flagCode: "IN" },
  { id: "Telugu", nativeName: "తెలుగు", label: "తెలుగు (Telugu)", flagCode: "IN" },
  { id: "Marathi", nativeName: "मराठी", label: "मराठी (Marathi)", flagCode: "IN" },
  { id: "Malayalam", nativeName: "മലയാളം", label: "മലയാളം (Malayalam)", flagCode: "IN" },
  { id: "Kannada", nativeName: "ಕನ್ನಡ", label: "ಕನ್ನಡ (Kannada)", flagCode: "IN" },
  { id: "Gujarati", nativeName: "ગુજરાતી", label: "ગુજરાતી (Gujarati)", flagCode: "IN" },
  { id: "Spanish", nativeName: "Español", label: "Español (Spanish)", flagCode: "ES" },
  { id: "French", nativeName: "Français", label: "Français (French)", flagCode: "FR" },
  { id: "German", nativeName: "Deutsch", label: "Deutsch (German)", flagCode: "DE" },
  { id: "Mandarin", nativeName: "中文", label: "中文 (Mandarin)", flagCode: "CN" },
];

/**
 * Pixel-crisp inline SVG flags matching official national flag specifications.
 */
function FlagIcon({ code }: { code: FlagCode }) {
  switch (code) {
    case "GB":
      return (
        <svg
          viewBox="0 0 60 36"
          className="w-5 h-3.5 rounded-[2px] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          aria-hidden="true"
        >
          <clipPath id="flag-gb-clip">
            <rect width="60" height="36" rx="2" />
          </clipPath>
          <g clipPath="url(#flag-gb-clip)">
            <rect width="60" height="36" fill="#012169" />
            <path d="M0,0 L60,36 M60,0 L0,36" stroke="#FFFFFF" strokeWidth="6" />
            <path d="M0,0 L60,36 M60,0 L0,36" stroke="#C8102E" strokeWidth="2.5" />
            <path d="M30,0 v36 M0,18 h60" stroke="#FFFFFF" strokeWidth="10" />
            <path d="M30,0 v36 M0,18 h60" stroke="#C8102E" strokeWidth="6" />
          </g>
        </svg>
      );
    case "IN":
      return (
        <svg
          viewBox="0 0 60 36"
          className="w-5 h-3.5 rounded-[2px] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          aria-hidden="true"
        >
          <clipPath id="flag-in-clip">
            <rect width="60" height="36" rx="2" />
          </clipPath>
          <g clipPath="url(#flag-in-clip)">
            <rect width="60" height="12" fill="#FF9933" />
            <rect y="12" width="60" height="12" fill="#FFFFFF" />
            <rect y="24" width="60" height="12" fill="#138808" />
            <circle cx="30" cy="18" r="4.6" fill="none" stroke="#000080" strokeWidth="0.8" />
            <circle cx="30" cy="18" r="1.3" fill="#000080" />
          </g>
        </svg>
      );
    case "BD":
      return (
        <svg
          viewBox="0 0 60 36"
          className="w-5 h-3.5 rounded-[2px] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          aria-hidden="true"
        >
          <clipPath id="flag-bd-clip">
            <rect width="60" height="36" rx="2" />
          </clipPath>
          <g clipPath="url(#flag-bd-clip)">
            <rect width="60" height="36" fill="#006A4E" />
            <circle cx="27" cy="18" r="9.2" fill="#F42A41" />
          </g>
        </svg>
      );
    case "ES":
      return (
        <svg
          viewBox="0 0 60 36"
          className="w-5 h-3.5 rounded-[2px] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          aria-hidden="true"
        >
          <clipPath id="flag-es-clip">
            <rect width="60" height="36" rx="2" />
          </clipPath>
          <g clipPath="url(#flag-es-clip)">
            <rect width="60" height="9" fill="#AA151B" />
            <rect y="9" width="60" height="18" fill="#F1BF00" />
            <rect y="27" width="60" height="9" fill="#AA151B" />
          </g>
        </svg>
      );
    case "FR":
      return (
        <svg
          viewBox="0 0 60 36"
          className="w-5 h-3.5 rounded-[2px] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          aria-hidden="true"
        >
          <clipPath id="flag-fr-clip">
            <rect width="60" height="36" rx="2" />
          </clipPath>
          <g clipPath="url(#flag-fr-clip)">
            <rect width="20" height="36" fill="#002654" />
            <rect x="20" width="20" height="36" fill="#FFFFFF" />
            <rect x="40" width="20" height="36" fill="#CE1126" />
          </g>
        </svg>
      );
    case "DE":
      return (
        <svg
          viewBox="0 0 60 36"
          className="w-5 h-3.5 rounded-[2px] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          aria-hidden="true"
        >
          <clipPath id="flag-de-clip">
            <rect width="60" height="36" rx="2" />
          </clipPath>
          <g clipPath="url(#flag-de-clip)">
            <rect width="60" height="12" fill="#000000" />
            <rect y="12" width="60" height="12" fill="#DD0000" />
            <rect y="24" width="60" height="12" fill="#FFCE00" />
          </g>
        </svg>
      );
    case "CN":
      return (
        <svg
          viewBox="0 0 60 36"
          className="w-5 h-3.5 rounded-[2px] shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          aria-hidden="true"
        >
          <clipPath id="flag-cn-clip">
            <rect width="60" height="36" rx="2" />
          </clipPath>
          <g clipPath="url(#flag-cn-clip)">
            <rect width="60" height="36" fill="#EE1C25" />
            <polygon points="10,4 12,10 7,6 13,6 8,10" fill="#FFFF00" />
          </g>
        </svg>
      );
  }
}

/**
 * GazzySpeechBubble / Language Selection Modal:
 * Renders cleanly to the left of the 3D companion mascot in the bottom-right corner.
 * Features real-time search, national flags, native font rendering, and seamless session launching.
 */
export function GazzySpeechBubble({
  isOpen,
  onSelectLanguageAndStart,
  onClose,
}: GazzySpeechBubbleProps) {
  const [selected, setSelected] = useState<string>(DEFAULT_VOICE_LANGUAGE);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const modalRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Fetch saved default language from user profile
  useEffect(() => {
    let active = true;
    api
      .getAmbitions()
      .then((res) => {
        const saved = res.profile?.bidiLanguage;
        if (active && isVoiceLanguage(saved)) setSelected(saved);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Keyboard navigation & outside click handlers
  useEffect(() => {
    if (!isOpen) {
      setSearchQuery("");
      return;
    }

    // Auto-focus search input when opened
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };

    const onPointerDownOutside = (e: PointerEvent) => {
      if (modalRef.current && !modalRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDownOutside);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDownOutside);
    };
  }, [isOpen, onClose]);

  // Filter languages based on user query
  const filteredLanguages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ALL_LANGUAGES;
    return ALL_LANGUAGES.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        item.nativeName.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  if (!isOpen) return null;

  const handleLanguageClick = (langId: string) => {
    setSelected(langId);
    // Smooth micro-delay to show visual selection feedback before starting call
    setTimeout(() => {
      onSelectLanguageAndStart(langId);
    }, 120);
  };

  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      aria-label="Select Language"
      className="fixed right-[108px] md:right-[156px] bottom-16 md:bottom-6 z-50 w-[275px] sm:w-[305px] max-w-[calc(100vw-124px)] md:max-w-[calc(100vw-172px)] bg-white rounded-2xl border border-stone-200/90 shadow-[0_16px_50px_rgba(26,25,24,0.16)] p-3.5 sm:p-4 font-dm-sans animate-in fade-in slide-in-from-right-3 duration-200 select-none"
    >
      {/* 1. Header with Title and Close button */}
      <div className="flex items-center justify-between pl-1 pr-0.5 pb-1">
        <h3 className="text-[15px] font-bold text-[#1A1918] tracking-tight">
          Select Language
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close language selector"
          className="p-1 rounded-md text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 2. Search input */}
      <div className="relative mt-2">
        <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search language..."
          className="w-full pl-9 pr-3 py-2 text-[12px] bg-white border border-stone-200 rounded-xl placeholder:text-stone-400 text-stone-800 focus:outline-none focus:ring-1 focus:ring-[#701A23] focus:border-[#701A23] transition"
        />
      </div>

      {/* 3. Language List */}
      <div
        role="radiogroup"
        aria-label="Available languages"
        className="mt-2.5 space-y-0.5 max-h-[250px] overflow-y-auto pr-0.5 overscroll-contain"
        style={{
          scrollbarWidth: "thin",
          scrollbarColor: "#D6D3D1 transparent",
        }}
      >
        {filteredLanguages.length === 0 ? (
          <div className="py-6 text-center text-xs text-stone-400">
            No languages found
          </div>
        ) : (
          filteredLanguages.map((item) => {
            const isSelected = selected === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => handleLanguageClick(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                  isSelected
                    ? "bg-[#FBF1F1] text-[#1A1918]"
                    : "hover:bg-stone-50 text-stone-700"
                }`}
              >
                {/* Left side: Flag and Language Label */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <FlagIcon code={item.flagCode} />
                  <span
                    className={`text-[12px] truncate ${
                      isSelected ? "font-semibold text-[#1A1918]" : "font-medium text-stone-700"
                    }`}
                  >
                    {item.label}
                  </span>
                </div>

                {/* Right side: Checkmark for active selection */}
                {isSelected && (
                  <Check
                    className="w-4 h-4 text-[#701A23] shrink-0 ml-2"
                    strokeWidth={2.6}
                  />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
