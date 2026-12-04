"use client";

import React from "react";
import { Search, X } from "lucide-react";
import { GazetteSelect } from "@/components/common/GazetteSelect";
import { CATEGORY_LABEL, STATUS_META, type Filters, type NodeCategory, type StatusKey } from "@/lib/graph/model";

interface Props {
  filters: Filters;
  categories: NodeCategory[];
  statuses: StatusKey[];
  onChange: (f: Filters) => void;
}

export function GraphFilterBar({ filters, categories, statuses, onChange }: Props) {
  const toggle = (c: NodeCategory) => {
    const next = new Set(filters.categories);
    if (next.has(c)) next.delete(c); else next.add(c);
    onChange({ ...filters, categories: next });
  };
  const active = filters.categories.size > 0 || filters.status !== "all" || filters.query !== "";
  return (
    <div className="flex flex-wrap items-center gap-2 font-dm-sans" data-testid="filter-bar">
      <label className="flex items-center gap-1.5 rounded-full border border-[#E0DAD0] bg-white/95 px-3 py-1.5 shadow-sm">
        <Search className="h-3.5 w-3.5 text-[#8C867E]" />
        <input value={filters.query} onChange={(e) => onChange({ ...filters, query: e.target.value })} placeholder="Search nodes" aria-label="Search nodes" data-testid="node-search"
          className="w-36 bg-transparent text-xs outline-none placeholder:text-[#8C867E]" />
      </label>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by category">
        {categories.map((c) => (
          <button key={c} type="button" aria-pressed={filters.categories.has(c)} data-testid={`filter-${c}`} onClick={() => toggle(c)}
            className={`rounded-full border px-2.5 py-1 text-[10.5px] font-semibold cursor-pointer ${filters.categories.has(c) ? "border-[#701A23] bg-[#701A23] text-white" : "border-[#E0DAD0] bg-white/95 text-[#3D3A36]"}`}>{CATEGORY_LABEL[c]}</button>
        ))}
      </div>
      <GazetteSelect
        variant="pill"
        value={filters.status}
        onChange={(v) => onChange({ ...filters, status: v as StatusKey | "all" })}
        aria-label="Filter by status"
        data-testid="status-filter"
        options={[
          { value: "all", label: "All statuses" },
          ...statuses.map((s) => ({ value: s, label: STATUS_META[s].label })),
        ]}
      />
      {active && <button type="button" onClick={() => onChange({ categories: new Set(), status: "all", query: "" })} className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#701A23]"><X className="h-3 w-3" />Clear</button>}
    </div>
  );
}
