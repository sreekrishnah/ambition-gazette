"use client";

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface GazetteSelectOption {
  value: string;
  label: string;
}

interface GazetteSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: GazetteSelectOption[];
  placeholder?: string;
  variant?: "input" | "pill";
  className?: string;
  menuClassName?: string;
  "aria-label"?: string;
  "data-testid"?: string;
  disabled?: boolean;
}

interface MenuPosition {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

const VIEWPORT_MARGIN = 8;
const TRIGGER_GAP = 6;
const MAX_MENU_HEIGHT = 240;

/**
 * Custom themed dropdown replacing native <select> popups with Ambition Gazette styling.
 * Portaled and viewport-aware so it flips/clamps within screen bounds.
 */
export function GazetteSelect({
  value,
  onChange,
  options,
  placeholder = "Select an option",
  variant = "input",
  className = "",
  menuClassName = "",
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
  disabled = false,
}: GazetteSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const selectedOption = options.find((o) => o.value === value);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const width = Math.min(Math.max(rect.width, 160), vw - VIEWPORT_MARGIN * 2);
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, vw - width - VIEWPORT_MARGIN));

    const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN - TRIGGER_GAP;
    const spaceAbove = rect.top - VIEWPORT_MARGIN - TRIGGER_GAP;
    const measuredHeight = menuRef.current?.scrollHeight ?? Math.min(options.length * 38 + 10, MAX_MENU_HEIGHT);
    const desiredHeight = Math.min(measuredHeight, MAX_MENU_HEIGHT);

    const openUpward = spaceBelow < desiredHeight && spaceAbove > spaceBelow;

    if (openUpward) {
      setMenuPos({
        bottom: vh - rect.top + TRIGGER_GAP,
        left,
        width,
        maxHeight: Math.max(120, Math.min(MAX_MENU_HEIGHT, spaceAbove)),
      });
    } else {
      setMenuPos({
        top: rect.bottom + TRIGGER_GAP,
        left,
        width,
        maxHeight: Math.max(120, Math.min(MAX_MENU_HEIGHT, spaceBelow)),
      });
    }
  }, [options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        const idx = options.findIndex((o) => o.value === value);
        setActiveIndex(idx >= 0 ? idx : 0);
      }
      return next;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        const idx = options.findIndex((o) => o.value === value);
        setActiveIndex(idx >= 0 ? idx : 0);
        setOpen(true);
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(options.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + options.length) % Math.max(options.length, 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const opt = options[activeIndex];
      if (opt) {
        onChange(opt.value);
        setOpen(false);
      }
    }
  };

  const triggerBase =
    variant === "pill"
      ? "inline-flex items-center justify-between gap-2 rounded-full border border-[#E0DAD0] bg-white/95 px-3 py-1.5 text-[10.5px] font-semibold text-[#1A1918] shadow-sm hover:border-[#D5CFC6] focus:outline-none focus:border-[#701A23] focus:ring-1 focus:ring-[#701A23] transition cursor-pointer"
      : "gazette-input flex items-center justify-between gap-2 text-left cursor-pointer";

  return (
    <div className={`relative ${variant === "input" ? "w-full" : "inline-block"}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        data-testid={dataTestId}
        disabled={disabled}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        className={`${triggerBase} ${open && variant === "input" ? "!bg-white !border-[#701A23] ring-1 ring-[#701A23]" : ""} ${
          disabled ? "opacity-60 cursor-not-allowed" : ""
        } ${className}`}
      >
        <span className={`truncate ${selectedOption ? "text-[#1A1918]" : "text-[#8C867E]"}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`shrink-0 text-[#701A23] transition-transform duration-200 ${
            variant === "pill" ? "w-3.5 h-3.5" : "w-4 h-4"
          } ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open &&
        menuPos &&
        typeof document !== "undefined" &&
        createPortal(
          <ul
            ref={menuRef}
            id={listId}
            role="listbox"
            style={{
              position: "fixed",
              top: menuPos.top,
              bottom: menuPos.bottom,
              left: menuPos.left,
              width: menuPos.width,
              maxHeight: menuPos.maxHeight,
            }}
            className={`z-[9999] overflow-y-auto rounded-xl border border-[#E4D9CC] bg-[#FAF8F5] p-1 shadow-xl font-dm-sans animate-pop-in ${menuClassName}`}
          >
            {options.map((opt, index) => {
              const isSelected = opt.value === value;
              const isHighlighted = index === activeIndex;
              return (
                <li
                  key={opt.value}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 cursor-pointer transition-colors ${
                    variant === "pill" ? "text-[11.5px]" : "text-[13px]"
                  } ${
                    isSelected
                      ? "bg-[#701A23] text-white font-semibold"
                      : isHighlighted
                      ? "bg-[#F8EAE7] text-[#1A1918]"
                      : "text-[#1A1918] hover:bg-[#F8EAE7]"
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-white" />}
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </div>
  );
}
