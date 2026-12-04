"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";

interface GazetteDateTimePickerProps {
  value: string; // "YYYY-MM-DDTHH:mm" or ""
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
}

interface PopoverPosition {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

const VIEWPORT_MARGIN = 8;
const TRIGGER_GAP = 6;
const ESTIMATED_POPOVER_HEIGHT = 305;

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseLocalValue(val: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(val);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: Number(m[2]) - 1,
    day: Number(m[3]),
    hour: Number(m[4]),
    minute: Number(m[5]),
  };
}

function formatDisplay(val: string): string {
  const parsed = parseLocalValue(val);
  if (!parsed) return "";
  const monthShort = MONTHS[parsed.month]?.slice(0, 3) ?? "";
  return `${pad2(parsed.day)} ${monthShort} ${parsed.year}, ${pad2(parsed.hour)}:${pad2(parsed.minute)}`;
}

function buildValue(year: number, month: number, day: number, hour: number, minute: number): string {
  return `${year}-${pad2(month + 1)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}`;
}

/**
 * Custom themed Date & Time picker replacing native <input type="datetime-local">.
 * Portaled and viewport-aware so it flips/clamps within screen bounds.
 */
export function GazetteDateTimePicker({
  value,
  onChange,
  placeholder = "Select date & time",
  className = "",
  "aria-label": ariaLabel = "Select date and time",
}: GazetteDateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<PopoverPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const hourListRef = useRef<HTMLDivElement>(null);
  const minuteListRef = useRef<HTMLDivElement>(null);

  const now = useMemo(() => new Date(), []);
  const parsed = useMemo(() => parseLocalValue(value), [value]);

  const [viewYear, setViewYear] = useState<number>(() => parsed?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => parsed?.month ?? now.getMonth());

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const preferredWidth = vw < 640 ? 312 : 336;
    const width = Math.min(preferredWidth, vw - VIEWPORT_MARGIN * 2);
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, vw - width - VIEWPORT_MARGIN));

    const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN - TRIGGER_GAP;
    const spaceAbove = rect.top - VIEWPORT_MARGIN - TRIGGER_GAP;
    const neededHeight = popoverRef.current?.offsetHeight || ESTIMATED_POPOVER_HEIGHT;

    const openUpward = spaceBelow < neededHeight && spaceAbove > spaceBelow;

    if (openUpward) {
      setPopoverPos({
        bottom: vh - rect.top + TRIGGER_GAP,
        left,
        width,
        maxHeight: Math.max(200, spaceAbove),
      });
    } else {
      setPopoverPos({
        top: rect.bottom + TRIGGER_GAP,
        left,
        width,
        maxHeight: Math.max(200, spaceBelow),
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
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

  // Scroll active hour/minute into view when opening
  useEffect(() => {
    if (!open || !popoverPos) return;
    const scrollToSelected = (el: HTMLDivElement | null) => {
      if (!el) return;
      const active = el.querySelector<HTMLElement>("[data-selected='true']");
      if (active) {
        el.scrollTop = active.offsetTop - el.clientHeight / 2 + active.clientHeight / 2;
      }
    };
    requestAnimationFrame(() => {
      scrollToSelected(hourListRef.current);
      scrollToSelected(minuteListRef.current);
    });
  }, [open, popoverPos]);

  const calendarDays = useMemo(() => {
    const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells: Array<{ year: number; month: number; day: number; inMonth: boolean }> = [];

    for (let i = firstDayOfWeek - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      const prevMonth = viewMonth === 0 ? 11 : viewMonth - 1;
      const prevYear = viewMonth === 0 ? viewYear - 1 : viewYear;
      cells.push({ year: prevYear, month: prevMonth, day: d, inMonth: false });
    }

    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ year: viewYear, month: viewMonth, day: d, inMonth: true });
    }

    const remaining = 42 - cells.length;
    for (let d = 1; d <= remaining; d++) {
      const nextMonth = viewMonth === 11 ? 0 : viewMonth + 1;
      const nextYear = viewMonth === 11 ? viewYear + 1 : viewYear;
      cells.push({ year: nextYear, month: nextMonth, day: d, inMonth: false });
    }

    return cells;
  }, [viewYear, viewMonth]);

  const selectedHour = parsed?.hour ?? now.getHours();
  const selectedMinute = parsed?.minute ?? now.getMinutes();

  const selectDate = (year: number, month: number, day: number) => {
    onChange(buildValue(year, month, day, selectedHour, selectedMinute));
    setViewYear(year);
    setViewMonth(month);
  };

  const selectTime = (hour: number, minute: number) => {
    const y = parsed?.year ?? viewYear;
    const m = parsed?.month ?? viewMonth;
    const d = parsed?.day ?? now.getDate();
    onChange(buildValue(y, m, d, hour, minute));
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const displayText = formatDisplay(value);

  return (
    <div className="relative w-full">
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => {
          if (!open && parsed) {
            setViewYear(parsed.year);
            setViewMonth(parsed.month);
          }
          setOpen((prev) => !prev);
        }}
        className={`gazette-input flex items-center justify-between gap-2 text-left cursor-pointer ${
          open ? "!bg-white !border-[#701A23] ring-1 ring-[#701A23]" : ""
        } ${className}`}
      >
        <span className={`truncate ${displayText ? "text-[#1A1918]" : "text-[#8C867E]"}`}>
          {displayText || placeholder}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {value && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear date and time"
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange("");
                }
              }}
              className="p-0.5 rounded-full text-[#8C867E] hover:text-[#701A23] hover:bg-[#F8EAE7] transition"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <Calendar className="w-4 h-4 text-[#701A23]" />
        </span>
      </button>

      {open &&
        popoverPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: "fixed",
              top: popoverPos.top,
              bottom: popoverPos.bottom,
              left: popoverPos.left,
              width: popoverPos.width,
              maxHeight: popoverPos.maxHeight,
            }}
            className="z-[9999] overflow-y-auto rounded-2xl border border-[#E4D9CC] bg-[#FAF8F5] p-3.5 shadow-2xl animate-pop-in font-dm-sans"
          >
            <div className="flex gap-3">
              {/* Calendar Grid */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-[12.5px] font-bold text-[#1A1918]">
                    {MONTHS[viewMonth]} {viewYear}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={prevMonth}
                      aria-label="Previous month"
                      className="p-1 rounded-lg text-[#68645E] hover:text-[#701A23] hover:bg-[#F8EAE7] transition cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={nextMonth}
                      aria-label="Next month"
                      className="p-1 rounded-lg text-[#68645E] hover:text-[#701A23] hover:bg-[#F8EAE7] transition cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
                  {WEEKDAYS.map((w) => (
                    <span key={w} className="text-[10.5px] font-semibold text-[#8C867E] py-1">
                      {w}
                    </span>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-0.5 text-center">
                  {calendarDays.map((cell) => {
                    const isSelected =
                      parsed !== null &&
                      parsed.year === cell.year &&
                      parsed.month === cell.month &&
                      parsed.day === cell.day;
                    const isToday =
                      now.getFullYear() === cell.year &&
                      now.getMonth() === cell.month &&
                      now.getDate() === cell.day;

                    return (
                      <button
                        key={`${cell.year}-${cell.month}-${cell.day}`}
                        type="button"
                        onClick={() => selectDate(cell.year, cell.month, cell.day)}
                        className={`h-7 w-7 mx-auto rounded-lg text-[11.5px] flex items-center justify-center transition cursor-pointer ${
                          isSelected
                            ? "bg-[#701A23] text-white font-semibold shadow-xs"
                            : isToday
                            ? "border border-[#701A23] text-[#701A23] font-semibold hover:bg-[#F8EAE7]"
                            : cell.inMonth
                            ? "text-[#1A1918] hover:bg-[#F8EAE7]"
                            : "text-[#948E85]/60 hover:bg-[#F2EDE5]"
                        }`}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Time Columns */}
              <div className="flex gap-1.5 border-l border-[#E8E2D8] pl-2.5">
                <div
                  ref={hourListRef}
                  className="h-[214px] w-10 overflow-y-auto pr-0.5 space-y-0.5"
                  aria-label="Hours"
                >
                  {Array.from({ length: 24 }, (_, h) => {
                    const active = selectedHour === h;
                    return (
                      <button
                        key={h}
                        type="button"
                        data-selected={active}
                        onClick={() => selectTime(h, selectedMinute)}
                        className={`w-full py-1 rounded-lg text-[11.5px] font-medium transition cursor-pointer ${
                          active
                            ? "bg-[#701A23] text-white font-semibold"
                            : "text-[#1A1918] hover:bg-[#F8EAE7]"
                        }`}
                      >
                        {pad2(h)}
                      </button>
                    );
                  })}
                </div>
                <div
                  ref={minuteListRef}
                  className="h-[214px] w-10 overflow-y-auto pr-0.5 space-y-0.5"
                  aria-label="Minutes"
                >
                  {Array.from({ length: 60 }, (_, m) => {
                    const active = selectedMinute === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        data-selected={active}
                        onClick={() => selectTime(selectedHour, m)}
                        className={`w-full py-1 rounded-lg text-[11.5px] font-medium transition cursor-pointer ${
                          active
                            ? "bg-[#701A23] text-white font-semibold"
                            : "text-[#1A1918] hover:bg-[#F8EAE7]"
                        }`}
                      >
                        {pad2(m)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-[#E8E2D8] flex items-center justify-between text-[11.5px]">
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg text-[#68645E] hover:text-[#701A23] hover:bg-[#F8EAE7] font-medium transition cursor-pointer"
              >
                Clear
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const t = new Date();
                    onChange(buildValue(t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()));
                    setViewYear(t.getFullYear());
                    setViewMonth(t.getMonth());
                  }}
                  className="px-2.5 py-1 rounded-lg text-[#701A23] hover:bg-[#F8EAE7] font-semibold transition cursor-pointer"
                >
                  Now
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-3 py-1 rounded-full bg-[#701A23] hover:bg-[#58141B] text-white font-semibold transition cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
