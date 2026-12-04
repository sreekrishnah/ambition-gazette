/**
 * Pure view-model for the Reality Graph Explorer.
 * Maps the API payload (Relate-backed) + the founder's own Action Center commitments into
 * a renderable graph. No fabricated edges: every link is either a Relate relationship from the
 * API or an Action Center commitment record (origin: "action_center"), and is labelled as such.
 */

import { humanizeTimestamps } from "../format";

export type NodeCategory =
  | "founder"
  | "world_event"
  | "market_factor"
  | "assumption"
  | "ambition"
  | "action"
  | "source"
  | "story";

export type StatusKey =
  | "completed" | "holding" | "active" | "in_progress" | "waiting" | "uncertain"
  | "blocked" | "challenged" | "at_risk" | "recommended" | "neutral";

export type Tone = "green" | "blue" | "amber" | "red" | "purple" | "grey";

export const STATUS_META: Record<StatusKey, { label: string; tone: Tone; icon: string }> = {
  completed: { label: "Completed", tone: "green", icon: "✓" },
  holding: { label: "Holding", tone: "green", icon: "✓" },
  active: { label: "Active event", tone: "blue", icon: "●" },
  in_progress: { label: "In progress", tone: "blue", icon: "◔" },
  waiting: { label: "Waiting", tone: "amber", icon: "◷" },
  uncertain: { label: "Uncertain", tone: "amber", icon: "?" },
  blocked: { label: "Blocked", tone: "red", icon: "✕" },
  challenged: { label: "Challenged", tone: "red", icon: "!" },
  at_risk: { label: "At risk", tone: "red", icon: "!" },
  recommended: { label: "Recommended", tone: "purple", icon: "★" },
  neutral: { label: "Evidence", tone: "grey", icon: "•" },
};

export const TONE_HEX: Record<Tone, number> = {
  green: 0x2e9e5b, blue: 0x2f6fdd, amber: 0xd98a00, red: 0xd13b3b, purple: 0x7c3aed, grey: 0x8c867e,
};
export const MAROON_HEX = 0x701a23;

export const CATEGORY_LABEL: Record<NodeCategory, string> = {
  founder: "Founder", world_event: "World event", market_factor: "Market factor", assumption: "Assumption",
  ambition: "Ambition", action: "Action", source: "Source", story: "Story",
};

export const LEVEL_LABEL: Record<number, string> = {
  0: "Founder", 1: "World events", 2: "Direct impact", 3: "Propagation", 4: "Assumptions", 5: "Ambitions", 6: "Actions",
};

// --- API shapes (subset of @/types/graph, kept structural so this file stays dependency-free) ---
export interface ApiNode {
  id: string; type: string; label: string; sublabel?: string; description?: string; shortLabel?: string; status?: string;
  evidenceTier?: string; confidence?: number; effect?: string;
  metadata?: Record<string, unknown>;
}
export interface ApiLink {
  id: string; source: string | { id: string }; target: string | { id: string }; relationship: string;
  confidence?: number; transmissionWeight?: number; mechanism?: string; evidenceTier?: string; effect?: string;
  matchedBy?: "similarity" | "model";
}
export interface ApiStage { id: string; label: string; sublabel: string; description: string; nodeIds: string[]; linkIds: string[] }
export interface ApiGraph {
  nodes: ApiNode[]; links: ApiLink[]; timeline: ApiStage[]; mode: "my_reality" | "event_impact";
  selectedDevelopmentId?: string;
}
export interface ApiCommitment {
  id: string; ambitionId: string; ambitionTitle: string; assumptionId: string | null; developmentId: string | null;
  title: string; expectedOutcome: string | null; rationale: string | null; status: string; priority: string; reviewAt: string | null;
}

export interface ViewNode {
  id: string; label: string; short: string; sublabel?: string; category: NodeCategory; status: StatusKey; level: number;
  description: string; confidence?: number; evidenceTier?: string; effect?: string; url?: string | null;
  publisher?: string | null; commitmentId?: string; priority?: string; reviewAt?: string | null; expectedOutcome?: string | null;
  x: number; z: number;
}
export interface ViewLink {
  id: string; source: string; target: string; relationship: string; label: string; explanation: string;
  confidence?: number; weight?: number; mechanism?: string; evidenceTier?: string; effect?: string;
  matchedBy?: "similarity" | "model";
  origin: "relate" | "action_center";
}
export interface ViewStage { id: string; label: string; sublabel: string; description: string; nodeIds: string[]; linkIds: string[] }
export interface ViewGraph {
  nodes: ViewNode[]; links: ViewLink[]; stages: ViewStage[]; mode: "my_reality" | "event_impact";
  developmentId?: string; recommended: ViewNode | null;
}

const CATEGORY_OF: Record<string, NodeCategory> = {
  founder: "founder", development: "world_event", market_factor: "market_factor", assumption: "assumption",
  ambition: "ambition", source: "source", story: "story",
};

export function mapAssumptionStatus(s?: string): StatusKey {
  const v = (s ?? "").toLowerCase();
  if (v === "challenged" || v === "broken" || v === "invalidated") return "challenged";
  if (v === "holding" || v === "confirmed" || v === "valid") return "holding";
  return "uncertain";
}

export function mapCommitmentStatus(s: string): StatusKey {
  switch (s) {
    case "completed": return "completed";
    case "blocked": return "blocked";
    case "proposed": return "recommended";
    case "accepted": case "scheduled": return "waiting";
    case "in_progress": return "in_progress";
    default: return "waiting";
  }
}

const HIDDEN_COMMITMENT = new Set(["dismissed", "superseded", "expired"]);

const REL_LABEL: Record<string, string> = {
  PURSUES: "pursues", DEPENDS_ON: "depends on", COVERS: "covers", AFFECTS: "affects", PROPAGATES_TO: "propagates to",
  CITED_BY: "is cited by", TESTS: "tests", PART_OF: "is part of", ANCHORS: "anchors", COMMITMENT: "is addressed by",
};

export function explainLink(link: ViewLink, byId: Map<string, ViewNode>): string {
  const s = byId.get(link.source)?.label ?? link.source;
  const t = byId.get(link.target)?.label ?? link.target;
  const sType = byId.get(link.source)?.category;
  let base: string;
  switch (link.relationship) {
    case "AFFECTS": base = `"${s}" directly affects "${t}"${link.effect ? ` (${link.effect})` : ""}.`; break;
    case "PROPAGATES_TO": base = `Pressure on "${s}" transmits to "${t}"${link.weight != null ? ` with weight ${link.weight}` : ""}.`; break;
    case "COVERS":
      base = link.matchedBy === "similarity"
        ? `Suggested, not confirmed: the wording of "${t}" is similar to the market factor "${s}", so it may be exposed to it.`
        : `Assumption coverage: "${t}" is exposed to "${s}"${link.effect ? `, which ${link.effect} it` : ""}.`;
      break;
    case "DEPENDS_ON":
      base = sType === "assumption" ? `The ambition "${t}" depends on the assumption "${s}", so a change to it flows to the ambition.` : `"${s}" depends on "${t}".`; break;
    case "TESTS": base = `The development "${s}" tests the assumption "${t}"${link.effect ? ` and ${link.effect === "challenges" ? "challenges" : link.effect === "supports" ? "supports" : "opens an opportunity for"} it` : ""}${link.confidence != null ? ` (${Math.round(link.confidence * 100)}% confidence)` : ""}.`; break;
    case "CITED_BY": base = `The event is cited by source "${t}".`; break;
    case "PART_OF": base = `The event is part of the story "${t}".`; break;
    case "COMMITMENT": base = `You committed to "${t}" for "${s}" in the Action Center (your own record, not a Relate edge).`; break;
    default: base = `"${s}" ${REL_LABEL[link.relationship] ?? link.relationship.toLowerCase()} "${t}".`;
  }
  return link.mechanism ? `${base} Mechanism: ${link.mechanism}` : base;
}

function idOf(x: string | { id: string }): string { return typeof x === "string" ? x : x.id; }

/** Level (1 = world event … 6 = action) derived from node category and the graph's real links. */
export function computeLevels(nodes: ViewNode[], links: ViewLink[]): void {
  const incoming = (id: string, rel: string) => links.some((l) => l.target === id && l.relationship === rel);
  for (const n of nodes) {
    switch (n.category) {
      case "founder": n.level = 0; break;
      case "world_event": case "source": case "story": n.level = 1; break;
      case "market_factor": n.level = incoming(n.id, "PROPAGATES_TO") ? 3 : 2; break;
      case "assumption": n.level = 4; break;
      case "ambition": n.level = 5; break;
      case "action": n.level = 6; break;
    }
  }
}

export const NODE_SPACING_X = 4.2;
export const LEVEL_SPACING_Z = 4.4;

/** Deterministic row-by-level layout coordinates for the graph nodes. */
export function layoutNodes(nodes: ViewNode[]): void {
  const byLevel = new Map<number, ViewNode[]>();
  for (const n of nodes) {
    const arr = byLevel.get(n.level) ?? [];
    arr.push(n);
    byLevel.set(n.level, arr);
  }
  const levels = [...byLevel.keys()].sort((a, b) => a - b);
  const mid = (levels.length - 1) / 2;
  levels.forEach((lvl, li) => {
    const row = byLevel.get(lvl)!;
    row.sort((a, b) => a.id.localeCompare(b.id));
    row.forEach((n, i) => {
      n.x = (i - (row.length - 1) / 2) * NODE_SPACING_X;
      n.z = (li - mid) * LEVEL_SPACING_Z;
    });
  });
}

function cleanShortLabel(raw: string): string {
  return raw.trim();
}

export function buildViewGraph(api: ApiGraph, commitments: ApiCommitment[] = []): ViewGraph {
  const nodes: ViewNode[] = api.nodes.map((n) => {
    const category = CATEGORY_OF[n.type] ?? "market_factor";
    let status: StatusKey = "neutral";
    if (category === "world_event") status = "active";
    else if (category === "assumption") status = mapAssumptionStatus(n.status);
    else if (category === "market_factor") status = "waiting";
    const meta = n.metadata ?? {};
    const shortRaw = cleanShortLabel(n.shortLabel ?? n.label);
    return {
      id: n.id, label: n.label, short: shortRaw.length > 44 ? `${shortRaw.slice(0, 41)}…` : shortRaw,
      sublabel: humanizeTimestamps(n.sublabel ?? ""), category, status, level: 1,
      description: humanizeTimestamps(n.description || n.sublabel || ""),
      confidence: n.confidence, evidenceTier: n.evidenceTier, effect: n.effect,
      url: (meta.url as string | null | undefined) ?? null, publisher: (meta.publisher as string | null | undefined) ?? null,
      x: 0, z: 0,
    };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const links: ViewLink[] = api.links
    .filter((l) => byId.has(idOf(l.source)) && byId.has(idOf(l.target)))
    .map((l) => ({
      id: l.id, source: idOf(l.source), target: idOf(l.target), relationship: l.relationship,
      label: REL_LABEL[l.relationship] ?? l.relationship, explanation: "",
      confidence: l.confidence, weight: l.transmissionWeight, mechanism: l.mechanism,
      evidenceTier: l.evidenceTier, effect: l.effect, matchedBy: l.matchedBy, origin: "relate" as const,
    }));

  // Surface link confidence / transmission weight / challenging status on connected nodes when omitted.
  for (const l of links) {
    if (l.relationship === "AFFECTS") {
      const src = byId.get(l.source);
      const tgt = byId.get(l.target);
      if (l.confidence != null) {
        if (src && src.confidence == null) src.confidence = l.confidence;
        if (tgt && tgt.confidence == null) tgt.confidence = l.confidence;
      }
      if (l.effect && src && (src.effect == null || l.effect === "challenges")) {
        src.effect = l.effect;
      }
      if (tgt && tgt.category === "market_factor") {
        if (l.effect === "challenges" && (l.confidence ?? 0) >= 0.85) tgt.status = "blocked";
        else if (l.effect === "supports") tgt.status = "holding";
      }
    } else if (l.relationship === "PROPAGATES_TO" && l.weight != null) {
      const tgt = byId.get(l.target);
      if (tgt && tgt.confidence == null) tgt.confidence = l.weight;
    } else if (l.relationship === "TESTS" && l.confidence != null) {
      const src = byId.get(l.source);
      if (src && src.confidence == null) src.confidence = l.confidence;
    }
  }

  // Ambition risk is derived from real data: at_risk if any connected assumption is challenged, holding if holding.
  for (const n of nodes) {
    if (n.category !== "ambition") continue;
    const connectedAssms = links
      .filter((l) => l.relationship === "DEPENDS_ON" && (l.target === n.id || l.source === n.id))
      .map((l) => (l.source === n.id ? byId.get(l.target) : byId.get(l.source)))
      .filter((x): x is ViewNode => Boolean(x && x.category === "assumption"));
    if (connectedAssms.some((x) => x.status === "challenged")) n.status = "at_risk";
    else if (connectedAssms.some((x) => x.status === "uncertain")) n.status = "uncertain";
    else if (connectedAssms.length > 0) n.status = "holding";
    else n.status = "neutral";
    n.description = n.description || "";
  }

  // Action Center commitments for this event / these ambitions (the founder's own, already tenant-scoped by the API)
  const actionNodes: ViewNode[] = [];
  for (const c of commitments) {
    if (HIDDEN_COMMITMENT.has(c.status)) continue;
    const amb = nodes.find(
      (n) => n.category === "ambition" && (n.id === c.ambitionId || n.id === `amb_${c.ambitionId}` || n.label === c.ambitionTitle),
    );
    const assm = c.assumptionId
      ? nodes.find((n) => n.category === "assumption" && (n.id === c.assumptionId || n.id === `assm_${c.assumptionId}`))
      : undefined;
    const parent = assm ?? amb;
    const eventMatch = api.selectedDevelopmentId && (c.developmentId === api.selectedDevelopmentId || `dev_${c.developmentId}` === api.selectedDevelopmentId);
    if (!parent || (api.mode === "event_impact" && !eventMatch && !amb)) continue;
    const node: ViewNode = {
      id: `action:${c.id}`, label: c.title, short: c.title.length > 38 ? `${c.title.slice(0, 35)}…` : c.title,
      category: "action", status: mapCommitmentStatus(c.status), level: 6, commitmentId: c.id, priority: c.priority,
      reviewAt: c.reviewAt, expectedOutcome: c.expectedOutcome, description: c.rationale ?? c.expectedOutcome ?? "", x: 0, z: 0,
    };
    actionNodes.push(node);
    links.push({
      id: `${parent.id}-COMMITMENT-${node.id}`, source: parent.id, target: node.id, relationship: "COMMITMENT",
      label: REL_LABEL.COMMITMENT, explanation: "", origin: "action_center",
    });
  }
  nodes.push(...actionNodes);
  const all = new Map(nodes.map((n) => [n.id, n]));
  for (const l of links) l.explanation = explainLink(l, all);

  computeLevels(nodes, links);
  layoutNodes(nodes);

  const stages: ViewStage[] = api.timeline.map((s) => ({ ...s }));
  if (actionNodes.length && stages.length) {
    const last = stages[stages.length - 1];
    const aLinks = links.filter((l) => l.origin === "action_center").map((l) => l.id);
    if (api.mode === "event_impact") {
      stages.push({
        id: "actions", label: "Actions", sublabel: `${actionNodes.length} linked in Action Center`,
        description: "Commitments you recorded in the Action Center against the affected ambition or assumption.",
        nodeIds: [...last.nodeIds, ...actionNodes.map((n) => n.id)], linkIds: [...last.linkIds, ...aLinks],
      });
    } else {
      last.nodeIds = [...new Set([...last.nodeIds, ...actionNodes.map((n) => n.id)])];
      last.linkIds = [...new Set([...last.linkIds, ...aLinks])];
    }
  }

  const recommended = actionNodes.find((n) => n.status === "recommended") ?? null;
  return { nodes, links, stages, mode: api.mode, developmentId: api.selectedDevelopmentId, recommended };
}

// --- Selection / traversal helpers ---

export function connectedLinks(graph: ViewGraph, nodeId: string): ViewLink[] {
  return graph.links.filter((l) => l.source === nodeId || l.target === nodeId);
}

export function connectedNodes(graph: ViewGraph, nodeId: string): Array<{ node: ViewNode; link: ViewLink; direction: "in" | "out" }> {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const out: Array<{ node: ViewNode; link: ViewLink; direction: "in" | "out" }> = [];
  for (const l of connectedLinks(graph, nodeId)) {
    const otherId = l.source === nodeId ? l.target : l.source;
    const node = byId.get(otherId);
    if (node) out.push({ node, link: l, direction: l.source === nodeId ? "out" : "in" });
  }
  return out;
}

/** All nodes reachable downstream (along link direction) — used to collapse a branch. */
export function descendants(graph: ViewGraph, nodeId: string): Set<string> {
  const seen = new Set<string>();
  const stack = [nodeId];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const l of graph.links) {
      if (l.source === cur && !seen.has(l.target) && l.relationship !== "CITED_BY" && l.relationship !== "PART_OF") {
        seen.add(l.target);
        stack.push(l.target);
      }
    }
  }
  return seen;
}

export interface Filters { categories: Set<NodeCategory>; status: StatusKey | "all"; query: string }
export const EMPTY_FILTERS = (): Filters => ({ categories: new Set(), status: "all", query: "" });

export interface Visibility { nodes: Set<string>; links: Set<string>; matches: Set<string> }

export function computeVisibility(
  graph: ViewGraph, opts: { stageIndex: number | null; filters: Filters; collapsed: Set<string> }
): Visibility {
  const stage = opts.stageIndex == null ? null : graph.stages[opts.stageIndex];
  let nodeIds = new Set(graph.nodes.map((n) => n.id));
  if (stage && graph.mode === "event_impact") {
    // action nodes only appear once their stage is reached
    const staged = new Set(stage.nodeIds);
    nodeIds = new Set([...nodeIds].filter((id) => staged.has(id)));
  }
  const hidden = new Set<string>();
  for (const c of opts.collapsed) for (const d of descendants(graph, c)) hidden.add(d);
  nodeIds = new Set([...nodeIds].filter((id) => !hidden.has(id)));

  const { categories, status, query } = opts.filters;
  const q = query.trim().toLowerCase();
  const matches = new Set<string>();
  for (const n of graph.nodes) {
    if (!nodeIds.has(n.id)) continue;
    if (categories.size && !categories.has(n.category)) continue;
    if (status !== "all" && n.status !== status) continue;
    if (q && !`${n.label} ${n.short} ${CATEGORY_LABEL[n.category]}`.toLowerCase().includes(q)) continue;
    matches.add(n.id);
  }
  const filtering = categories.size > 0 || status !== "all" || q.length > 0;
  const shown = filtering ? matches : nodeIds;
  const links = new Set(graph.links.filter((l) => shown.has(l.source) && shown.has(l.target) &&
    (!stage || graph.mode !== "event_impact" || stage.linkIds.includes(l.id))).map((l) => l.id));
  return { nodes: new Set(shown), links, matches };
}

/** Stage sequence from real graph data: only stages that exist for this event. */
export function stageFocus(graph: ViewGraph, index: number): { newNodeIds: string[]; newLinkIds: string[] } {
  const cur = graph.stages[index];
  const prev = graph.stages[index - 1];
  if (!cur) return { newNodeIds: [], newLinkIds: [] };
  const pn = new Set(prev?.nodeIds ?? []);
  const pl = new Set(prev?.linkIds ?? []);
  return { newNodeIds: cur.nodeIds.filter((id) => !pn.has(id)), newLinkIds: cur.linkIds.filter((id) => !pl.has(id)) };
}
