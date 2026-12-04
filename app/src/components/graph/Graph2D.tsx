"use client";

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { LEVEL_LABEL, STATUS_META, type Tone, type ViewGraph, type ViewNode, type Visibility } from "@/lib/graph/model";

export interface Graph2DHandle {
  resetView(): void;
  focusNode(nodeId: string): void;
}

interface Props {
  graph: ViewGraph;
  visible: Visibility;
  selectedNodeId: string | null;
  selectedLinkId: string | null;
  activeNodeIds: Set<string>;
  activeLinkIds: Set<string>;
  zoom: number;
  onZoomChange?: (zoom: number) => void;
  onSelectNode: (id: string | null) => void;
  onSelectLink: (id: string) => void;
  onFocusNode: (id: string) => void;
}

interface BadgeSpec {
  text: string;
  bg: string;
  textCol: string;
}

interface NodeLayout {
  id: string;
  cx: number;
  cy: number;
  width: number;
  height: number;
  rx: number;
  titleLines: string[];
  subtitle?: string;
  badges: BadgeSpec[];
  borderCol: string;
  glowFilter: string;
  iconType: string;
  explicitKind?: "world" | "ambition" | "alternative";
}

interface LinkLayout {
  id: string;
  source: string;
  target: string;
  path: string;
  color: string;
  markerId: string;
  dashed?: boolean;
  /** Relationship name shown on the line (only for links between neighbouring tiers). */
  label?: string;
  lx: number;
  ly: number;
  /** Long link that skips a tier: drawn faint until one of its cards is selected. */
  faded?: boolean;
}

interface LaneBand {
  y: number;
  height: number;
  odd: boolean;
  /** Tier caption, set on the first lane of each tier only. */
  tier?: { step: number; title: string; hint: string };
}

/** What each tier means, in plain words (keyed by model level). */
const LEVEL_HINT: Record<number, string> = {
  0: "You: whose reality this is",
  1: "What happened, plus its sources",
  2: "Market factors hit first",
  3: "Knock-on effects further down",
  4: "Beliefs your plan relies on",
  5: "Your goals at stake",
  6: "Your commitments in response",
};

const badgeWidth = (text: string) => Math.round(text.length * 5.9 + 14);
const LABEL_COL_W = 200;

interface ViewBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

const TONE_BADGE: Record<Tone, { bg: string; textCol: string }> = {
  green: { bg: "#DCFCE7", textCol: "#16A34A" },
  blue: { bg: "#EFF6FF", textCol: "#2563EB" },
  amber: { bg: "#FEF3C7", textCol: "#B45309" },
  red: { bg: "#FEE2E2", textCol: "#DC2626" },
  purple: { bg: "#F3E8FF", textCol: "#7C3AED" },
  grey: { bg: "#F1F5F9", textCol: "#475569" },
};

// ---------------------------------------------------------------------------
// Text & Node Styling Helpers
// ---------------------------------------------------------------------------

function wrapFullText(text: string, maxCharsPerLine: number): string[] {
  const clean = text.trim().replace(/\s+/g, " ");
  if (!clean) return [""];

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else if (!current) {
      lines.push(word);
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines;
}

function cardSubtitleFor(n: ViewNode): string | undefined {
  const sub = (n.sublabel ?? "").trim();
  if (sub && sub !== n.label.trim()) return sub;
  const desc = n.description.trim();
  if (desc && desc !== n.label.trim() && desc.length <= 54) return desc;
  return undefined;
}

function styleForNode(n: ViewNode): {
  iconType: string;
  borderCol: string;
  glowFilter: string;
  badges: BadgeSpec[];
  subtitle?: string;
} {
  const meta = STATUS_META[n.status] ?? STATUS_META.neutral;
  const badgeColors = TONE_BADGE[meta.tone];

  switch (n.category) {
    case "world_event": {
      const badges: BadgeSpec[] = [{ text: meta.label, ...badgeColors }];
      if (n.confidence != null && n.confidence >= 0.8) {
        badges.push({ text: "High impact", bg: "#FEE2E2", textCol: "#DC2626" });
      }
      return {
        iconType: "globe",
        borderCol: "#FB7185",
        glowFilter: "glow-rose",
        badges,
      };
    }
    case "market_factor": {
      const lower = `${n.label} ${n.short}`.toLowerCase();
      let iconType = "chip";
      if (/packag|foundry|manufactur|\bfab\b|plant|grid|power|datacenter|cloud/.test(lower)) iconType = "factory";
      else if (/cost|price|tariff|battery|lithium|fuel|oil/.test(lower)) iconType = "coins";
      else if (/capacity|inventory|storage|warehouse/.test(lower)) iconType = "box";

      const badgeText = n.confidence != null
        ? `${meta.label} • ${Math.round(n.confidence * 100)}%`
        : meta.label;
      return {
        iconType,
        borderCol: n.confidence != null ? "#7DD3FC" : "#FCD34D",
        glowFilter: n.confidence != null ? "glow-sky" : "glow-amber",
        badges: [{ text: badgeText, ...badgeColors }],
        subtitle: cardSubtitleFor(n),
      };
    }
    case "assumption":
      return {
        iconType: n.status === "holding" ? "coins" : "warning",
        borderCol: n.status === "holding" ? "#86EFAC" : n.status === "challenged" ? "#FDA4AF" : "#FCD34D",
        glowFilter: n.status === "holding" ? "glow-mint" : n.status === "challenged" ? "glow-rose" : "glow-amber",
        badges: [{ text: meta.label, ...badgeColors }],
        subtitle: cardSubtitleFor(n),
      };
    case "ambition":
    case "founder":
      return {
        iconType: "target",
        borderCol: "#E879F9",
        glowFilter: "glow-magenta",
        badges: [
          n.category === "founder"
            ? { text: "You", bg: "#FCE7F3", textCol: "#BE185D" }
            : { text: n.status === "neutral" ? "Ambition" : meta.label, ...badgeColors },
        ],
        subtitle: cardSubtitleFor(n),
      };
    case "action":
      return {
        iconType: n.status === "completed" ? "check" : n.status === "in_progress" ? "clipboard" : "calendar",
        borderCol:
          n.status === "completed"
            ? "#4ADE80"
            : n.status === "in_progress"
              ? "#60A5FA"
              : n.status === "blocked"
                ? "#FB7185"
                : "#FCD34D",
        glowFilter:
          n.status === "completed"
            ? "glow-mint"
            : n.status === "in_progress"
              ? "glow-sky"
              : n.status === "blocked"
                ? "glow-rose"
                : "glow-amber",
        badges: [{ text: meta.label, ...badgeColors }],
        subtitle: cardSubtitleFor(n),
      };
    case "source":
    case "story":
      return {
        iconType: "document",
        borderCol: "#CBD5E1",
        glowFilter: "glow-slate",
        badges: [{ text: n.category === "source" ? "Source" : "Story", bg: "#F1F5F9", textCol: "#475569" }],
        subtitle: n.publisher && n.publisher !== n.label ? n.publisher : cardSubtitleFor(n),
      };
    default:
      return {
        iconType: "chip",
        borderCol: "#CBD5E1",
        glowFilter: "glow-amber",
        badges: [{ text: meta.label, ...badgeColors }],
      };
  }
}

// ---------------------------------------------------------------------------
// SVG Icons Renderer
// ---------------------------------------------------------------------------

function SvgNodeIcon({ type, x, y }: { type: string; x: number; y: number }) {
  switch (type) {
    case "globe":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <circle cx="14" cy="14" r="14" fill="#EFF6FF" />
          <g transform="translate(4, 4)">
            <circle cx="10" cy="10" r="8" fill="none" stroke="#2563EB" strokeWidth="1.5" />
            <ellipse cx="10" cy="10" rx="4" ry="8" fill="none" stroke="#2563EB" strokeWidth="1.2" />
            <line x1="2" y1="10" x2="18" y2="10" stroke="#2563EB" strokeWidth="1.2" />
          </g>
        </g>
      );
    case "chip":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <rect width="26" height="26" rx="6" fill="#FEF3C7" fillOpacity="0.8" />
          <g transform="translate(4, 4)">
            <rect x="3" y="3" width="12" height="12" rx="2" fill="#FDE68A" stroke="#D97706" strokeWidth="1.2" />
            <rect x="6" y="6" width="6" height="6" fill="#D97706" fillOpacity="0.4" />
            <path d="M6 1v2M12 1v2M6 15v2M12 15v2M1 6h2M1 12h2M15 6h2M15 12h2" stroke="#D97706" strokeWidth="1.2" strokeLinecap="round" />
          </g>
        </g>
      );
    case "factory":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <rect width="26" height="26" rx="6" fill="#FEF3C7" fillOpacity="0.8" />
          <g transform="translate(4, 4)">
            <path d="M1 15h16M2 15V8l3 2.5V8l3 2.5V4h7v11" fill="#FDE68A" fillOpacity="0.5" stroke="#D97706" strokeWidth="1.2" strokeLinejoin="round" />
            <line x1="12" y1="7" x2="14" y2="7" stroke="#D97706" strokeWidth="1.2" />
            <line x1="12" y1="10" x2="14" y2="10" stroke="#D97706" strokeWidth="1.2" />
          </g>
        </g>
      );
    case "box":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <rect width="26" height="26" rx="6" fill="#E0F2FE" fillOpacity="0.8" />
          <g transform="translate(5, 5)">
            <path d="M8 1 2 4.5l6 3.5 6-3.5L8 1Z" fill="#FDE68A" stroke="#D97706" strokeWidth="1.2" strokeLinejoin="round" />
            <path d="m2 4.5 6 3.5v7l-6-3.5v-7Z" fill="#D97706" fillOpacity="0.25" stroke="#D97706" strokeWidth="1.2" strokeLinejoin="round" />
            <path d="m14 4.5-6 3.5v7l6-3.5v-7Z" fill="#CA8A04" fillOpacity="0.4" stroke="#D97706" strokeWidth="1.2" strokeLinejoin="round" />
          </g>
        </g>
      );
    case "coins":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <rect width="26" height="26" rx="6" fill="#DCFCE7" fillOpacity="0.8" />
          <g transform="translate(4, 5)">
            <ellipse cx="6" cy="5" rx="5" ry="2" fill="#BBF7D0" stroke="#16A34A" strokeWidth="1.2" />
            <path d="M1 5v3c0 1.1 2.2 2 5 2s5-.9 5-2V5" fill="none" stroke="#16A34A" strokeWidth="1.2" />
            <path d="M1 8v3c0 1.1 2.2 2 5 2s5-.9 5-2V8" fill="none" stroke="#16A34A" strokeWidth="1.2" />
            <ellipse cx="12" cy="9" rx="5" ry="2" fill="#86EFAC" stroke="#16A34A" strokeWidth="1.2" />
            <path d="M7 9v3c0 1.1 2.2 2 5 2s5-.9 5-2V9" fill="none" stroke="#16A34A" strokeWidth="1.2" />
          </g>
        </g>
      );
    case "warning":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <rect width="26" height="26" rx="6" fill="#FEE2E2" fillOpacity="0.8" />
          <g transform="translate(4, 4)">
            <path d="m9 2 7.5 13.5a1.2 1.2 0 0 1-1 1.8H2.5a1.2 1.2 0 0 1-1-1.8L9 2Z" fill="#FEE2E2" stroke="#E11D48" strokeWidth="1.4" strokeLinejoin="round" />
            <line x1="9" y1="7" x2="9" y2="10.5" stroke="#E11D48" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="9" cy="13.2" r="0.9" fill="#E11D48" />
          </g>
        </g>
      );
    case "target":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <circle cx="15" cy="15" r="15" fill="#FCE7F3" fillOpacity="0.9" />
          <g transform="translate(6, 6)">
            <circle cx="9" cy="9" r="8" fill="none" stroke="#BE185D" strokeWidth="1.4" />
            <circle cx="9" cy="9" r="5" fill="none" stroke="#BE185D" strokeWidth="1.2" />
            <circle cx="9" cy="9" r="2" fill="#BE185D" />
          </g>
        </g>
      );
    case "check":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <circle cx="14" cy="14" r="14" fill="#DCFCE7" />
          <g transform="translate(6, 6)">
            <circle cx="8" cy="8" r="7.5" fill="none" stroke="#16A34A" strokeWidth="1.4" />
            <path d="m5 8 2.2 2.2 4.2-4.2" fill="none" stroke="#16A34A" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </g>
      );
    case "clipboard":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <rect width="26" height="26" rx="6" fill="#DBEAFE" fillOpacity="0.8" />
          <g transform="translate(5, 4)">
            <rect x="1.5" y="3" width="13" height="14" rx="1.5" fill="#EFF6FF" stroke="#2563EB" strokeWidth="1.2" />
            <rect x="5" y="1.5" width="6" height="3" rx="1" fill="#2563EB" />
            <line x1="4.5" y1="8" x2="11.5" y2="8" stroke="#2563EB" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="4.5" y1="11" x2="11.5" y2="11" stroke="#2563EB" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="4.5" y1="14" x2="8.5" y2="14" stroke="#2563EB" strokeWidth="1.2" strokeLinecap="round" />
          </g>
        </g>
      );
    case "calendar":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <rect width="26" height="26" rx="6" fill="#FEF3C7" fillOpacity="0.8" />
          <g transform="translate(4, 4)">
            <rect x="1.5" y="3" width="15" height="14" rx="2" fill="#FFFBEB" stroke="#D97706" strokeWidth="1.2" />
            <line x1="5.5" y1="1.5" x2="5.5" y2="4.5" stroke="#D97706" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="12.5" y1="1.5" x2="12.5" y2="4.5" stroke="#D97706" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="1.5" y1="7" x2="16.5" y2="7" stroke="#D97706" strokeWidth="1.2" />
            <circle cx="5" cy="10" r="0.9" fill="#D97706" />
            <circle cx="9" cy="10" r="0.9" fill="#D97706" />
            <circle cx="13" cy="10" r="0.9" fill="#D97706" />
            <circle cx="5" cy="13.5" r="0.9" fill="#D97706" />
            <circle cx="9" cy="13.5" r="0.9" fill="#D97706" />
          </g>
        </g>
      );
    case "document":
      return (
        <g transform={`translate(${x}, ${y})`}>
          <rect width="26" height="26" rx="6" fill="#F1F5F9" />
          <g transform="translate(5, 4)">
            <path d="M3 2h7l4 4v11a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 17V3.5A1.5 1.5 0 0 1 3.5 2Z" fill="#FFFFFF" stroke="#64748B" strokeWidth="1.2" strokeLinejoin="round" />
            <path d="M10 2v4h4" fill="none" stroke="#64748B" strokeWidth="1.2" strokeLinejoin="round" />
            <line x1="4.5" y1="9.5" x2="11.5" y2="9.5" stroke="#64748B" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="4.5" y1="12.5" x2="11.5" y2="12.5" stroke="#64748B" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="4.5" y1="15.5" x2="8.5" y2="15.5" stroke="#64748B" strokeWidth="1.1" strokeLinecap="round" />
          </g>
        </g>
      );
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Dynamic Hierarchical Layout + Auto-Framing
// ---------------------------------------------------------------------------

function computeDynamicLayout(graph: ViewGraph, visible: Visibility): {
  nodeLayouts: NodeLayout[];
  linkLayouts: LinkLayout[];
  lanes: LaneBand[];
  baseBox: ViewBoxRect;
  labelX: number;
} {
  const visibleNodes = graph.nodes.filter((n) => visible.nodes.has(n.id));
  if (visibleNodes.length === 0) {
    return { nodeLayouts: [], linkLayouts: [], lanes: [], baseBox: { x: 0, y: 0, width: 920, height: 540 }, labelX: 0 };
  }

  // 1. Measure every visible card so full headline text wraps cleanly without truncation or overflow
  const draftById = new Map<string, NodeLayout & { level: number; category: ViewNode["category"] }>();
  for (const n of visibleNodes) {
    const styled = styleForNode(n);
    const titleLines = wrapFullText(n.label || n.short, 32);
    const titleW = Math.max(...titleLines.map((line) => line.length * 7.5));
    const subW = styled.subtitle ? styled.subtitle.length * 6 : 0;
    const badgesW = styled.badges.reduce((acc, b, idx) => acc + badgeWidth(b.text) + (idx > 0 ? 6 : 0), 0);
    const width = Math.max(240, Math.min(400, Math.ceil(Math.max(titleW, subW, badgesW) + 80)));
    const height = 32 + titleLines.length * 16 + (styled.subtitle ? 16 : 0);

    draftById.set(n.id, {
      id: n.id,
      cx: 0,
      cy: 0,
      width,
      height,
      rx: Math.min(24, Math.round(height / 2)),
      titleLines,
      subtitle: styled.subtitle,
      badges: styled.badges,
      borderCol: styled.borderCol,
      glowFilter: styled.glowFilter,
      iconType: styled.iconType,
      level: n.level,
      category: n.category,
    });
  }

  // 2. Group nodes by level and order cleanly (evidence flanks world_event; causal nodes sorted by parent barycenter)
  const levels = [...new Set(visibleNodes.map((n) => n.level))].sort((a, b) => a - b);
  const visibleLinks = graph.links.filter(
    (l) => visible.links.has(l.id) && draftById.has(l.source) && draftById.has(l.target)
  );

  const subRows: Array<Array<NodeLayout & { level: number; category: ViewNode["category"] }>> = [];
  const placedCx = new Map<string, number>();

  for (const lvl of levels) {
    const rowNodes = [...draftById.values()].filter((n) => n.level === lvl);
    const causal = rowNodes.filter((n) => n.category !== "source" && n.category !== "story");
    const evidence = rowNodes.filter((n) => n.category === "source" || n.category === "story");

    // Sort causal nodes by average cx of already-placed upstream nodes to minimize edge crossings
    causal.sort((a, b) => {
      const avgParentX = (id: string) => {
        const xs = visibleLinks
          .filter((l) => l.target === id && placedCx.has(l.source))
          .map((l) => placedCx.get(l.source)!);
        return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0;
      };
      return avgParentX(a.id) - avgParentX(b.id);
    });

    // Arrange evidence around causal node when on the same level (e.g. [source, world_event, story])
    let ordered: typeof rowNodes;
    if (causal.length === 1 && evidence.length >= 1) {
      const leftEv = evidence.filter((_, i) => i % 2 === 0);
      const rightEv = evidence.filter((_, i) => i % 2 === 1);
      ordered = [...leftEv, ...causal, ...rightEv];
    } else {
      ordered = [...causal, ...evidence];
    }

    // Wrap wide rows into sub-rows capped at ~1220px so graphs stay well-proportioned
    const GAP_X = 36;
    const MAX_ROW_W = 1500;
    const rowStartIdx = subRows.length;
    let bucket: typeof rowNodes = [];
    let bucketW = 0;

    for (const card of ordered) {
      const nextW = bucket.length === 0 ? card.width : bucketW + GAP_X + card.width;
      if (bucket.length > 0 && (nextW > MAX_ROW_W || bucket.length >= 4)) {
        subRows.push(bucket);
        bucket = [card];
        bucketW = card.width;
      } else {
        bucket.push(card);
        bucketW = nextW;
      }
    }
    if (bucket.length > 0) subRows.push(bucket);

    // Assign temporary cx for downstream barycenter ordering
    for (const row of subRows.slice(rowStartIdx)) {
      const totalW = row.reduce((s, c) => s + c.width, 0) + (row.length - 1) * GAP_X;
      let cursor = -totalW / 2;
      for (const c of row) {
        const cx = cursor + c.width / 2;
        placedCx.set(c.id, cx);
        cursor += c.width + GAP_X;
      }
    }
  }

  // 3. Assign final x, y positions and matching horizontal zebra bands
  const GAP_X = 36;
  const lanes: LaneBand[] = [];
  let yCursor = 0;
  let prevLevel: number | null = null;
  let tierIdx = -1;

  subRows.forEach((row) => {
    const level = row[0].level;
    const firstOfTier = level !== prevLevel;
    if (firstOfTier) tierIdx += 1;
    prevLevel = level;
    const rowMaxH = Math.max(...row.map((c) => c.height));
    const laneH = rowMaxH + 60; // room for the relationship labels between tiers
    const cy = yCursor + laneH / 2;

    const totalW = row.reduce((s, c) => s + c.width, 0) + (row.length - 1) * GAP_X;
    let xCursor = -totalW / 2;
    for (const card of row) {
      card.cx = xCursor + card.width / 2;
      card.cy = cy;
      xCursor += card.width + GAP_X;
    }

    lanes.push({
      y: yCursor,
      height: laneH,
      odd: tierIdx % 2 === 1,
      tier: firstOfTier ? { step: tierIdx + 1, title: LEVEL_LABEL[level] ?? "Other", hint: LEVEL_HINT[level] ?? "" } : undefined,
    });
    yCursor += laneH;
  });

  // 4. Build dynamic curved links with anchor spreading and side-routing for multi-lane skip/anchor edges
  const nodeById = new Map<string, NodeLayout>(draftById);
  const allPlaced = Array.from(nodeById.values());
  const graphMinX = Math.min(...allPlaced.map((n) => n.cx - n.width / 2));
  const graphMaxX = Math.max(...allPlaced.map((n) => n.cx + n.width / 2));

  const hasIntermediateRow = (y1: number, y2: number) => {
    const lo = Math.min(y1, y2) + 8;
    const hi = Math.max(y1, y2) - 8;
    return allPlaced.some((n) => n.cy > lo && n.cy < hi);
  };

  const outgoingByNode = new Map<string, typeof visibleLinks>();
  const incomingByNode = new Map<string, typeof visibleLinks>();

  for (const l of visibleLinks) {
    const s = nodeById.get(l.source);
    const t = nodeById.get(l.target);
    if (!s || !t) continue;
    if (l.relationship === "ANCHORS" || Math.abs(s.cy - t.cy) < 4 || hasIntermediateRow(s.cy, t.cy)) continue;
    const outList = outgoingByNode.get(l.source) ?? [];
    outList.push(l);
    outgoingByNode.set(l.source, outList);

    const inList = incomingByNode.get(l.target) ?? [];
    inList.push(l);
    incomingByNode.set(l.target, inList);
  }

  for (const list of outgoingByNode.values()) {
    list.sort((a, b) => (nodeById.get(a.target)?.cx ?? 0) - (nodeById.get(b.target)?.cx ?? 0));
  }
  for (const list of incomingByNode.values()) {
    list.sort((a, b) => (nodeById.get(a.source)?.cx ?? 0) - (nodeById.get(b.source)?.cx ?? 0));
  }

  let leftGutterIdx = 0;
  let rightGutterIdx = 0;
  let extraLeftMargin = 0;
  let extraRightMargin = 0;

  const linkLayouts: LinkLayout[] = [];
  for (const l of visibleLinks) {
    const s = nodeById.get(l.source);
    const t = nodeById.get(l.target);
    if (!s || !t) continue;

    let color = "#7C3AED";
    let markerId = "arr-purple";
    let dashed = false;

    if (l.relationship === "CITED_BY" || l.relationship === "PART_OF" || l.relationship === "ANCHORS") {
      color = "#94A3B8";
      markerId = "arr-slate";
      dashed = true;
    } else if (l.relationship === "COMMITMENT") {
      const targetNode = visibleNodes.find((vn) => vn.id === l.target);
      if (targetNode?.status === "completed") {
        color = "#22C55E";
        markerId = "arr-green";
      } else if (targetNode?.status === "in_progress") {
        color = "#3B82F6";
        markerId = "arr-blue";
      } else {
        color = "#F59E0B";
        markerId = "arr-amber";
      }
    }

    let d: string;
    let label: string | undefined;
    let lx = 0;
    let ly = 0;
    let faded = false;
    if (Math.abs(s.cy - t.cy) < 4) {
      // Same horizontal lane: connect side-to-side cleanly
      const goRight = t.cx >= s.cx;
      const sx = goRight ? s.cx + s.width / 2 : s.cx - s.width / 2;
      const tx = goRight ? t.cx - t.width / 2 - 1.5 : t.cx + t.width / 2 + 1.5;
      const midX = (sx + tx) / 2;
      d = `M ${sx} ${s.cy} C ${midX} ${s.cy}, ${midX} ${t.cy}, ${tx} ${t.cy}`;
    } else if (l.relationship === "ANCHORS" || hasIntermediateRow(s.cy, t.cy)) {
      // Route long-span / anchor loop edges around the outer margin so they never cut through intermediate cards
      faded = true;
      const useLeft = l.relationship === "ANCHORS" || (s.cx + t.cx) / 2 <= 0;
      if (useLeft) {
        const offset = 38 + leftGutterIdx * 22;
        leftGutterIdx += 1;
        extraLeftMargin = Math.max(extraLeftMargin, offset + 12);
        const gutterX = graphMinX - offset;
        const sx = s.cx - s.width / 2;
        const tx = t.cx - t.width / 2 - 1.5;
        d = `M ${sx} ${s.cy} C ${gutterX} ${s.cy}, ${gutterX} ${t.cy}, ${tx} ${t.cy}`;
      } else {
        const offset = 38 + rightGutterIdx * 22;
        rightGutterIdx += 1;
        extraRightMargin = Math.max(extraRightMargin, offset + 12);
        const gutterX = graphMaxX + offset;
        const sx = s.cx + s.width / 2;
        const tx = t.cx + t.width / 2 + 1.5;
        d = `M ${sx} ${s.cy} C ${gutterX} ${s.cy}, ${gutterX} ${t.cy}, ${tx} ${t.cy}`;
      }
    } else {
      const outGroup = outgoingByNode.get(l.source) ?? [l];
      const inGroup = incomingByNode.get(l.target) ?? [l];
      const outIdx = outGroup.indexOf(l);
      const inIdx = inGroup.indexOf(l);

      const outSpread = Math.min(48, s.width * 0.22);
      const inSpread = Math.min(48, t.width * 0.22);
      const sxOffset = outGroup.length > 1 ? ((outIdx / (outGroup.length - 1)) - 0.5) * outSpread * 2 : 0;
      const txOffset = inGroup.length > 1 ? ((inIdx / (inGroup.length - 1)) - 0.5) * inSpread * 2 : 0;

      const sx = s.cx + sxOffset;
      const tx = t.cx + txOffset;
      const downward = t.cy > s.cy;
      const sy = downward ? s.cy + s.height / 2 : s.cy - s.height / 2;
      const ty = downward ? t.cy - t.height / 2 - 1.5 : t.cy + t.height / 2 + 1.5;

      const midY = (sy + ty) / 2;
      d = Math.abs(sx - tx) < 3 ? `M ${sx} ${sy} L ${tx} ${ty}` : `M ${sx} ${sy} C ${sx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`;
      label = l.label;
      lx = (sx + tx) / 2;
      ly = midY;
    }

    linkLayouts.push({ id: l.id, source: l.source, target: l.target, path: d, color, markerId, dashed, label, lx, ly, faded });
  }

  // 5. Auto-frame baseBox around all visible nodes (and any side-routed arcs) with balanced padding
  const nodeLayouts = allPlaced;
  const labelX = graphMinX - extraLeftMargin - LABEL_COL_W;
  const minX = labelX - 10;
  const maxX = graphMaxX + extraRightMargin;
  const minY = Math.min(...nodeLayouts.map((n) => n.cy - n.height / 2));
  const maxY = Math.max(...nodeLayouts.map((n) => n.cy + n.height / 2));

  const padX = 56;
  const padTop = 36;
  const padBottom = 64; // Clearance for the compact bottom viewport controls dock
  const contentW = maxX - minX + padX * 2;
  const contentH = maxY - minY + padTop + padBottom;

  const frameW = Math.max(880, contentW);
  const frameH = Math.max(480, contentH);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY - padTop + maxY + padBottom) / 2;

  return {
    nodeLayouts,
    linkLayouts,
    lanes,
    labelX,
    baseBox: {
      x: centerX - frameW / 2,
      y: centerY - frameH / 2,
      width: frameW,
      height: frameH,
    },
  };
}

// ---------------------------------------------------------------------------
// Graph2D Viewport & Main Component
// ---------------------------------------------------------------------------

const Graph2DInner = forwardRef<Graph2DHandle, Props>(function Graph2DInner(
  {
    graph,
    visible,
    selectedNodeId,
    selectedLinkId,
    activeNodeIds,
    activeLinkIds,
    zoom,
    onZoomChange,
    onSelectNode,
    onSelectLink,
    onFocusNode,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
  }>({ active: false, moved: false, startClientX: 0, startClientY: 0, startPanX: 0, startPanY: 0 });
  const activePointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    lastMidX: number;
    lastMidY: number;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const { nodeLayouts, linkLayouts, lanes, labelX, baseBox } = useMemo(() => {
    return computeDynamicLayout(graph, visible);
  }, [graph, visible]);

  const safeZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
  const curW = baseBox.width / safeZoom;
  const curH = baseBox.height / safeZoom;
  const curX = baseBox.x + (baseBox.width - curW) / 2 - pan.x;
  const curY = baseBox.y + (baseBox.height - curH) / 2 - pan.y;

  // Keep latest view metrics in a ref for non-passive wheel and multi-touch pinch handlers
  const viewStateRef = useRef({ zoom: safeZoom, pan, baseBox, curX, curY, curW, curH, onZoomChange });
  useEffect(() => {
    viewStateRef.current = { zoom: safeZoom, pan, baseBox, curX, curY, curW, curH, onZoomChange };
  }, [safeZoom, pan, baseBox, curX, curY, curW, curH, onZoomChange]);

  useImperativeHandle(
    ref,
    () => ({
      resetView: () => {
        setPan({ x: 0, y: 0 });
        onZoomChange?.(1);
      },
      focusNode: (nodeId: string) => {
        const hit = nodeLayouts.find((nl) => nl.id === nodeId);
        if (!hit) return;
        const cx = baseBox.x + baseBox.width / 2;
        const cy = baseBox.y + baseBox.height / 2;
        setPan({ x: cx - hit.cx, y: cy - hit.cy });
        onZoomChange?.(1.35);
      },
    }),
    [nodeLayouts, baseBox, onZoomChange],
  );

  const zoomAtClientPoint = (nextZoomRaw: number, clientX: number, clientY: number, extraPanDxPx = 0, extraPanDyPx = 0) => {
    const el = containerRef.current;
    if (!el) return;
    const { zoom: z, pan: p, baseBox: box, curX: vx, curY: vy, curW: vw, curH: vh, onZoomChange: notifyZoom } =
      viewStateRef.current;

    const svgEl = svgRef.current;
    const rect = svgEl?.getBoundingClientRect() ?? el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoomRaw));
    const scale = Math.min(rect.width / vw, rect.height / vh);

    // Apply optional midpoint translation (in pixels) before zooming around the focal point
    const shiftedVx = vx - extraPanDxPx / scale;
    const shiftedVy = vy - extraPanDyPx / scale;

    const renderedW = vw * scale;
    const renderedH = vh * scale;
    const offsetX = rect.left + (rect.width - renderedW) / 2;
    const offsetY = rect.top + (rect.height - renderedH) / 2;
    const svgPtX = shiftedVx + (clientX - offsetX) / scale;
    const svgPtY = shiftedVy + (clientY - offsetY) / scale;

    const nextW = box.width / nextZoom;
    const nextH = box.height / nextZoom;
    const nextScale = Math.min(rect.width / nextW, rect.height / nextH);
    const nextRenderedW = nextW * nextScale;
    const nextRenderedH = nextH * nextScale;
    const nextOffsetX = rect.left + (rect.width - nextRenderedW) / 2;
    const nextOffsetY = rect.top + (rect.height - nextRenderedH) / 2;

    const nextVx = svgPtX - (clientX - nextOffsetX) / nextScale;
    const nextVy = svgPtY - (clientY - nextOffsetY) / nextScale;

    const nextPanX = box.x + (box.width - nextW) / 2 - nextVx;
    const nextPanY = box.y + (box.height - nextH) / 2 - nextVy;
    const clampedPan = {
      x: Number.isFinite(nextPanX) ? nextPanX : p.x,
      y: Number.isFinite(nextPanY) ? nextPanY : p.y,
    };

    // Update ref immediately so rapid wheel / pinch events chain smoothly before React commits
    viewStateRef.current.zoom = nextZoom;
    viewStateRef.current.pan = clampedPan;
    viewStateRef.current.curW = nextW;
    viewStateRef.current.curH = nextH;
    viewStateRef.current.curX = nextVx;
    viewStateRef.current.curY = nextVy;

    setPan(clampedPan);
    if (Math.abs(nextZoom - z) >= 0.0005) {
      notifyZoom?.(nextZoom);
    }
  };
  const zoomAtRef = useRef(zoomAtClientPoint);
  useEffect(() => {
    zoomAtRef.current = zoomAtClientPoint;
  });

  // Smooth cursor-centered mouse wheel / trackpad zoom
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { zoom: z } = viewStateRef.current;
      const factor = Math.exp(-e.deltaY * 0.0018);
      zoomAtRef.current(z * factor, e.clientX, e.clientY);
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    suppressClickRef.current = false;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 1) {
      pinchRef.current = null;
      dragRef.current = {
        active: true,
        moved: false,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: viewStateRef.current.pan.x,
        startPanY: viewStateRef.current.pan.y,
      };
    } else if (activePointersRef.current.size >= 2) {
      for (const pid of activePointersRef.current.keys()) {
        try {
          e.currentTarget.setPointerCapture(pid);
        } catch {
          /* ignore */
        }
      }
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchRef.current = {
        startDist: dist,
        startZoom: viewStateRef.current.zoom,
        lastMidX: (pts[0].x + pts[1].x) / 2,
        lastMidY: (pts[0].y + pts[1].y) / 2,
      };
      dragRef.current.active = false;
      dragRef.current.moved = true;
      suppressClickRef.current = true;
      setIsPanning(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size >= 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const dxMid = midX - pinchRef.current.lastMidX;
      const dyMid = midY - pinchRef.current.lastMidY;
      pinchRef.current.lastMidX = midX;
      pinchRef.current.lastMidY = midY;

      const nextZoom = pinchRef.current.startZoom * (dist / pinchRef.current.startDist);
      zoomAtClientPoint(nextZoom, midX, midY, dxMid, dyMid);
      return;
    }

    const drag = dragRef.current;
    if (!drag.active) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      setIsPanning(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    if (!drag.moved) return;

    const rect = svgRef.current?.getBoundingClientRect() ?? containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const scale = Math.min(rect.width / curW, rect.height / curH);
    setPan({
      x: drag.startPanX + dx / scale,
      y: drag.startPanY + dy / scale,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasPinching = activePointersRef.current.size >= 2 || pinchRef.current !== null;
    activePointersRef.current.delete(e.pointerId);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }

    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    if (activePointersRef.current.size === 1) {
      const [remaining] = Array.from(activePointersRef.current.values());
      dragRef.current = {
        active: true,
        moved: true,
        startClientX: remaining.x,
        startClientY: remaining.y,
        startPanX: viewStateRef.current.pan.x,
        startPanY: viewStateRef.current.pan.y,
      };
      suppressClickRef.current = true;
      return;
    }

    if (dragRef.current.moved || wasPinching) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 80);
    }
    dragRef.current.active = false;
    dragRef.current.moved = false;
    setIsPanning(false);
  };

  const handleContainerClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onSelectNode(null);
  };

  const handleContainerDoubleClick = () => {
    setPan({ x: 0, y: 0 });
    onZoomChange?.(1);
  };

  const staged = activeNodeIds.size > 0;
  const bandLeft = Math.min(baseBox.x, curX) - 2000;
  const bandWidth = Math.max(baseBox.width, curW) + 4000;

  return (
    <div
      ref={containerRef}
      className={`absolute inset-0 overflow-hidden bg-[#FAF7F2] font-dm-sans select-none touch-none ${
        isPanning ? "cursor-grabbing" : "cursor-grab"
      }`}
      data-testid="graph-2d"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onClick={handleContainerClick}
      onDoubleClick={handleContainerDoubleClick}
    >
      <svg
        ref={svgRef}
        viewBox={`${curX} ${curY} ${curW} ${curH}`}
        preserveAspectRatio="xMidYMid meet"
        className="block h-full w-full"
        role="img"
        aria-label="Reality graph 2D view"
      >
        <defs>
          {/* Multi-layered soft glow filters */}
          <filter id="glow-rose" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="0" stdDeviation="4.5" floodColor="#F472B6" floodOpacity="0.45" />
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodColor="#000000" floodOpacity="0.04" />
          </filter>
          <filter id="glow-amber" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#F59E0B" floodOpacity="0.38" />
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodColor="#000000" floodOpacity="0.04" />
          </filter>
          <filter id="glow-sky" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#38BDF8" floodOpacity="0.40" />
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodColor="#000000" floodOpacity="0.04" />
          </filter>
          <filter id="glow-mint" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#22C55E" floodOpacity="0.35" />
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodColor="#000000" floodOpacity="0.04" />
          </filter>
          <filter id="glow-magenta" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="0" stdDeviation="5.5" floodColor="#D946EF" floodOpacity="0.42" />
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodColor="#000000" floodOpacity="0.04" />
          </filter>
          <filter id="glow-slate" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="1" stdDeviation="3" floodColor="#64748B" floodOpacity="0.22" />
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodColor="#000000" floodOpacity="0.04" />
          </filter>

          {/* Custom Arrowhead Markers */}
          <marker id="arr-purple" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M 1 1.5 L 9.5 5 L 1 8.5 z" fill="#7C3AED" />
          </marker>
          <marker id="arr-green" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M 1 1.5 L 9.5 5 L 1 8.5 z" fill="#22C55E" />
          </marker>
          <marker id="arr-blue" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M 1 1.5 L 9.5 5 L 1 8.5 z" fill="#3B82F6" />
          </marker>
          <marker id="arr-amber" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M 1 1.5 L 9.5 5 L 1 8.5 z" fill="#F59E0B" />
          </marker>
          <marker id="arr-slate" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M 1 1.5 L 9.5 5 L 1 8.5 z" fill="#94A3B8" />
          </marker>

          {/* Per-node text clip paths (applied on un-transformed <g> in root SVG coordinates) */}
          {nodeLayouts.map((n) => (
            <clipPath key={`clip-${n.id}`} id={`clip-2d-${n.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`}>
              <rect
                x={n.cx - n.width / 2 + 42}
                y={n.cy - n.height / 2 + 1}
                width={Math.max(40, n.width - 52)}
                height={n.height - 2}
              />
            </clipPath>
          ))}
        </defs>

        {/* Alternating soft horizontal zebra stripes/lane bands */}
        <g className="pointer-events-none">
          {lanes.map((lane, i) => (
            <rect
              key={i}
              x={bandLeft}
              y={lane.y}
              width={bandWidth}
              height={lane.height}
              fill={lane.odd ? "#FFFFFF" : "#FAF7F2"}
              fillOpacity={lane.odd ? 0.75 : 1}
            />
          ))}
        </g>

        {/* Tier captions: what each horizontal band means */}
        <g className="pointer-events-none">
          {lanes.map((lane, i) =>
            lane.tier ? (
              <g key={i} transform={`translate(${labelX}, ${lane.y + lane.height / 2})`}>
                <circle cx="12" cy="0" r="12" fill="#701A23" />
                <text x="12" y="0.5" fontFamily="DM Sans, sans-serif" fontSize="12" fontWeight="700" fill="#FFFFFF" textAnchor="middle" dominantBaseline="middle">
                  {lane.tier.step}
                </text>
                <text x="32" y="-8" fontFamily="DM Sans, sans-serif" fontSize="13" fontWeight="700" fill="#0F172A" dominantBaseline="middle">
                  {lane.tier.title}
                </text>
                <text x="32" y="9" fontFamily="DM Sans, sans-serif" fontSize="10.5" fill="#64748B" dominantBaseline="middle">
                  {lane.tier.hint}
                </text>
              </g>
            ) : null,
          )}
        </g>

        {/* Connector Links Layer */}
        {linkLayouts.map((l) => {
          const sel = l.id === selectedLinkId;
          const touched = selectedNodeId != null && (l.source === selectedNodeId || l.target === selectedNodeId);
          const hot = activeLinkIds.has(l.id) || touched;
          return (
            <g
              key={l.id}
              data-testid={`link-${l.id}`}
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                onSelectLink(l.id);
              }}
            >
              <path d={l.path} fill="none" stroke="transparent" strokeWidth={16} />
              <path
                d={l.path}
                fill="none"
                stroke={sel ? "#701A23" : l.color}
                strokeWidth={sel || hot ? 3 : 2}
                strokeDasharray={l.dashed ? "4 4" : undefined}
                strokeLinecap="butt"
                strokeLinejoin="round"
                markerEnd={`url(#${l.markerId})`}
                opacity={(staged || l.faded) && !hot && !sel ? (l.faded ? 0.28 : 0.35) : 1}
                className="transition-all duration-150"
              />
              {l.label && (
                <g transform={`translate(${l.lx}, ${l.ly})`} className="pointer-events-none">
                  <rect x={-(l.label.length * 2.9 + 7)} y="-8" width={l.label.length * 5.8 + 14} height="16" rx="8" fill="#FFFFFF" stroke={l.color} strokeWidth="1" />
                  <text fontFamily="DM Sans, sans-serif" fontSize="10" fontWeight="600" fill="#334155" textAnchor="middle" dominantBaseline="middle">
                    {l.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Node Cards Layer */}
        {nodeLayouts.map((n) => {
          const sel = n.id === selectedNodeId;
          const hot = activeNodeIds.has(n.id);
          const x0 = n.cx - n.width / 2;
          const y0 = n.cy - n.height / 2;
          const clipId = `clip-2d-${n.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

          return (
            <g
              key={n.id}
              data-testid={`node-${n.id}`}
              data-node-id={n.id}
              role="button"
              tabIndex={0}
              aria-label={n.titleLines.join(" ")}
              onClick={(e) => {
                e.stopPropagation();
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                onSelectNode(n.id);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onFocusNode(n.id);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") onSelectNode(n.id);
              }}
              className="cursor-pointer outline-none transition-all duration-150"
              opacity={staged && !hot && !sel ? 0.45 : 1}
            >
              {/* Base Card Pill */}
              <rect
                x={x0}
                y={y0}
                width={n.width}
                height={n.height}
                rx={n.rx}
                ry={n.rx}
                fill="#FFFFFF"
                stroke={sel ? "#701A23" : n.borderCol}
                strokeWidth={sel ? 2.8 : 1.5}
                filter={`url(#${n.glowFilter})`}
              />

              {/* Left Icon */}
              <SvgNodeIcon
                type={n.iconType}
                x={x0 + 12}
                y={y0 + (n.height - 26) / 2}
              />

              {/* Card Text & Badges (clipPath sits on un-transformed <g> so coordinates match root SVG space) */}
              <g clipPath={`url(#${clipId})`}>
                {n.explicitKind === "world" ? (
                  <g transform={`translate(${x0 + 48}, ${y0 + 18})`}>
                    <text x="0" y="0" fontFamily="DM Sans, sans-serif" fontSize="13" fontWeight="700" fill="#0F172A" dominantBaseline="middle">
                      {n.titleLines[0]}
                    </text>
                    <g transform="translate(0, 15)">
                      <rect x="0" y="-7" width="68" height="15" rx="7.5" fill="#EFF6FF" />
                      <text x="34" y="0.5" fontFamily="DM Sans, sans-serif" fontSize="9.5" fontWeight="600" fill="#2563EB" textAnchor="middle" dominantBaseline="middle">
                        Active event
                      </text>
                      <rect x="74" y="-7" width="65" height="15" rx="7.5" fill="#FEE2E2" />
                      <text x="106.5" y="0.5" fontFamily="DM Sans, sans-serif" fontSize="9.5" fontWeight="600" fill="#DC2626" textAnchor="middle" dominantBaseline="middle">
                        High impact
                      </text>
                    </g>
                  </g>
                ) : n.explicitKind === "ambition" ? (
                  <g transform={`translate(${x0 + 48}, ${y0 + 17})`}>
                    <text x="0" y="0" fontFamily="DM Sans, sans-serif" fontSize="12.5" fontWeight="700" fill="#0F172A" dominantBaseline="middle">
                      {n.titleLines[0]}
                    </text>
                    <text x="0" y="14" fontFamily="DM Sans, sans-serif" fontSize="10" fontWeight="400" fill="#64748B" dominantBaseline="middle">
                      {n.subtitle}
                    </text>
                    <g transform="translate(0, 28)">
                      <rect x="0" y="-6.5" width="48" height="14" rx="7" fill="#FEE2E2" />
                      <text x="24" y="0.5" fontFamily="DM Sans, sans-serif" fontSize="9" fontWeight="600" fill="#DC2626" textAnchor="middle" dominantBaseline="middle">
                        At risk
                      </text>
                    </g>
                  </g>
                ) : n.explicitKind === "alternative" ? (
                  <g transform={`translate(${x0 + 45}, ${y0 + 15})`}>
                    <text x="0" y="0" fontFamily="DM Sans, sans-serif" fontSize="11" fontWeight="700" fill="#0F172A" dominantBaseline="middle">
                      {n.titleLines[0]}
                    </text>
                    <text x="0" y="12" fontFamily="DM Sans, sans-serif" fontSize="11" fontWeight="700" fill="#0F172A" dominantBaseline="middle">
                      {n.titleLines[1]}
                    </text>
                    <text x="0" y="23" fontFamily="DM Sans, sans-serif" fontSize="9" fontWeight="400" fill="#64748B" dominantBaseline="middle">
                      {n.subtitle}
                    </text>
                    <g transform="translate(0, 33)">
                      <rect x="0" y="-6" width="66" height="13" rx="6.5" fill="#DBEAFE" />
                      <text x="33" y="0.5" fontFamily="DM Sans, sans-serif" fontSize="9" fontWeight="600" fill="#2563EB" textAnchor="middle" dominantBaseline="middle">
                        In progress
                      </text>
                    </g>
                  </g>
                ) : (
                  <g transform={`translate(${x0 + 44}, ${y0 + 23})`}>
                    {n.titleLines.map((line, lineIdx) => (
                      <text
                        key={lineIdx}
                        x="0"
                        y={lineIdx * 16}
                        fontFamily="DM Sans, sans-serif"
                        fontSize="13"
                        fontWeight="700"
                        fill="#0F172A"
                        dominantBaseline="middle"
                      >
                        {line}
                      </text>
                    ))}

                    {n.subtitle && (
                      <text
                        x="0"
                        y={n.titleLines.length * 16}
                        fontFamily="DM Sans, sans-serif"
                        fontSize="10.5"
                        fontWeight="400"
                        fill="#64748B"
                        dominantBaseline="middle"
                      >
                        {n.subtitle}
                      </text>
                    )}
                  </g>
                )}
              </g>

              {/* Status pill sits on the card's top edge, left-aligned with the text */}
              <g transform={`translate(${x0 + 44}, ${y0})`}>
                {(() => {
                  let xOffset = 0;
                  return n.badges.map((b, i) => {
                    const bw = badgeWidth(b.text);
                    const currentX = xOffset;
                    xOffset += bw + 6;
                    return (
                      <g key={i} transform={`translate(${currentX}, 0)`}>
                        <rect x="0" y="-8" width={bw} height="16" rx="8" fill={b.bg} stroke={b.textCol} strokeOpacity="0.35" />
                        <text x={bw / 2} y="0.5" fontFamily="DM Sans, sans-serif" fontSize="10" fontWeight="600" fill={b.textCol} textAnchor="middle" dominantBaseline="middle">
                          {b.text}
                        </text>
                      </g>
                    );
                  });
                })()}
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
});

const LEGEND_AUTO_CLOSE_MS = 4000;
const LEGEND_LINES: Array<[color: string, style: "solid" | "dashed", text: string, faint?: boolean]> = [
  ["#7C3AED", "solid", "causal link (label says how)"],
  ["#94A3B8", "dashed", "evidence / source"],
  ["#F59E0B", "solid", "your action (Action Center)"],
  ["#7C3AED", "solid", "skips a tier; select a card to light it up", true],
];

/** "How to read this" card: open on arrival, closes 4s after the pointer leaves; the (i) button reopens it. */
function GraphLegend() {
  const [open, setOpen] = useState(true);
  const timer = useRef<number | null>(null);

  const cancelClose = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const scheduleClose = () => {
    cancelClose();
    timer.current = window.setTimeout(() => setOpen(false), LEGEND_AUTO_CLOSE_MS);
  };

  useEffect(() => {
    timer.current = window.setTimeout(() => setOpen(false), LEGEND_AUTO_CLOSE_MS);
    return cancelClose;
  }, []);

  // Keep pointer/click/wheel from reaching the canvas underneath (pan, deselect, zoom).
  const isolate = { onPointerDown: (e: React.SyntheticEvent) => e.stopPropagation(), onClick: (e: React.SyntheticEvent) => e.stopPropagation(), onDoubleClick: (e: React.SyntheticEvent) => e.stopPropagation() };

  return (
    <div className="absolute right-3 top-3 z-10 flex flex-col items-end gap-2" {...isolate}>
      <button
        type="button"
        aria-label="How to read this graph"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          scheduleClose();
        }}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-sm font-bold italic text-[#701A23] shadow-sm ring-1 ring-black/10 hover:bg-[#FCF4F3]"
      >
        i
      </button>
      {open && (
        <div
          role="note"
          onPointerEnter={cancelClose}
          onPointerLeave={scheduleClose}
          className="w-72 rounded-xl bg-white/95 px-3 py-2 text-[11px] leading-5 text-slate-600 shadow-md ring-1 ring-black/5"
        >
          <p className="font-semibold text-slate-800">How to read this</p>
          <p>Top to bottom: what happened, what it hits, your response.</p>
          {LEGEND_LINES.map(([color, style, text, faint]) => (
            <p key={text} className="flex items-center gap-2">
              <span className="inline-block w-6 shrink-0 border-t-2" style={{ borderColor: color, borderTopStyle: style, opacity: faint ? 0.3 : 1 }} />
              {text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

export const Graph2D = forwardRef<Graph2DHandle, Props>(function Graph2D(props, ref) {
  const graphKey = `${props.graph.mode}:${props.graph.developmentId ?? ""}:${props.graph.nodes[0]?.id ?? ""}:${props.graph.nodes.length}`;
  return (
    <>
      <Graph2DInner ref={ref} key={graphKey} {...props} />
      <GraphLegend />
    </>
  );
});
