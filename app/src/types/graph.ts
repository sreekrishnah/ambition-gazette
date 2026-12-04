export type RealityNodeType =
  | 'founder'
  | 'ambition'
  | 'assumption'
  | 'market_factor'
  | 'development'
  | 'source'
  | 'story';

export type RealityLinkType =
  | 'TESTS'
  | 'PURSUES'
  | 'DEPENDS_ON'
  | 'COVERS'
  | 'AFFECTS'
  | 'PROPAGATES_TO'
  | 'CITED_BY'
  | 'PART_OF'
  | 'ANCHORS';

export interface RealityGraphNode {
  id: string;
  type: RealityNodeType;
  label: string;
  sublabel?: string;
  shortLabel?: string;
  status?: string;
  previousStatus?: string;
  isChallenged?: boolean;
  evidenceTier?: string;
  confidence?: number;
  effect?: string;
  changedAt?: string;
  metadata?: Record<string, unknown>;
  stageIndex?: number;
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  __threeObj?: unknown;
}

export interface RealityGraphLink {
  id: string;
  source: string | RealityGraphNode;
  target: string | RealityGraphNode;
  relationship: RealityLinkType;
  confidence?: number;
  transmissionWeight?: number;
  mechanism?: string;
  evidenceTier?: string;
  effect?: string;
  isDirect?: boolean;
  isPropagated?: boolean;
  matchedBy?: "similarity" | "model";
}

export interface GraphTimelineStage {
  id: string;
  label: string;
  sublabel: string;
  description: string;
  nodeIds: string[];
  linkIds: string[];
  activeEffects?: Record<string, string>;
}

export interface GraphDiffSummary {
  baseDate: string;
  currentDate: string;
  newLinksCount: number;
  changedNodesCount: number;
  removedNodesCount: number;
  changedAssumptions: Array<{
    id: string;
    label: string;
    status: string;
    effect: string;
  }>;
}

export interface RealityGraphPayload {
  nodes: RealityGraphNode[];
  links: RealityGraphLink[];
  timestamp: string;
  founderId: string;
  founderName: string;
  mode: 'my_reality' | 'event_impact';
  selectedDevelopmentId?: string;
  timeline: GraphTimelineStage[];
  diff: GraphDiffSummary;
}

export interface RealityGraphResponse {
  success: boolean;
  graph: RealityGraphPayload;
}
