import { AssumptionImpact } from './attention';
import { Attention, RelevanceBasis } from './types';

// Relevance decision assembly. No I/O: callers supply what the graph said (standing rules, gate route), the (optional) model
// assessment and a scorer. The numbers (accepted link, score, recency, attention) come from the scorer, which runs in Relate
// (services/graphScoring.ts); this file only assembles the decision and words the explanation.
//
// An item is shown only on grounds that can be explained to the user:
//  - the graph let the event through (a path to an assumption, or a close ambition) and the model found a specific link to an ambition (rule 3), or
//  - the user tracks the story (rule 4).
// What the user said they follow (rules 1 and 2) makes an item eligible for that assessment and ranks it a little
// higher, but is never a reason to show an item by itself. Inferred interests are ignored here, and general world
// importance is handled by the separate must-know pass, which also has to explain itself.
// An explicit rejection at rule 1 or 2 always overrides any boost at an equal or lower rank.

export const THRESHOLDS = {
  // Query-vs-document cosine on this embedding model: related >= 0.62, unrelated <= 0.51. A stated interest is a
  // short phrase, so it must clear a higher bar than that to count as a match.
  memoryMatch: 0.68,
  // A stored development this close to one of the person's ambitions may be assessed. Measured with npm run eval:gate: 0.55 let 40-50% of
  // developments through, 0.6 about 13-16%, and 0.62 would already have dropped 3 of 20 and 9 of 30 briefing items the model accepted.
  ambitionCandidate: 0.6,
  // A factor the development is this close to (cosine against the stored factor vector) may open the path to an assumption. Measured by
  // reading the candidates the path alone adds (SHOW_GRAPH_ONLY=40 npm run eval:gate): at 0.88 with two hops and model-named factors almost all were
  // noise; direct COVERS at 0.90 keeps mostly on-topic ones.
  pathFactorFloor: 0.9,
  ambitionConfidenceMin: 0.5,
  // A development at or above this world significance is considered by the must-know pass.
  generalSignificance: 0.75,
  minSubstringLength: 4,
} as const;

/** A memory that matches a development, as the graph found it (see services/relevanceGraph.ts). */
export interface StandingHit {
  id: string;
  topic: string;
  content: string;
  rule: number;
  effect: 'boost' | 'suppress';
}

/** How the graph decided whether the model may be asked about a development (see services/relevanceGraph.ts). */
export type GateRoute = 'suppressed' | 'path' | 'ambition' | 'follow' | 'tracked' | 'none';

/** What the graph says about one development: the standing-rule ladder and the gate route are resolved there, not here. */
export interface Standing {
  /** The graph's verdict on eligibility: a path to the person's assumptions, a close ambition, an explicit follow, a tracked story, or nothing. */
  route: GateRoute;
  hits: StandingHit[];
  /** The memory whose rejection wins on the ladder, if any. */
  suppressedBy: StandingHit | null;
  /** The best-ranked explicit follow (rank 1 or 2), if any. */
  followedBy: StandingHit | null;
  tracked: boolean;
}

export interface DevelopmentFacts {
  developmentId: string;
  storyId: string;
  storyTitle: string;
  geography: string | null;
  entities: string[];
  text: string;
  worldSignificance: number;
  occurredAt: string;
  publishers: string[];
}

export interface AmbitionCandidate {
  id: string;
  title: string;
  priority: number;
  similarity: number;
}

export interface AmbitionAssessment {
  relation: 'direct' | 'indirect' | 'none';
  confidence: number;
  whyItMatters: string;
  couldChange: string;
  assumptionImpact?: AssumptionImpact | null;
}

/** Inputs to the graph's scoring statement (services/graphScoring.ts). */
export interface ScoreArgs {
  developmentId: string;
  /** The ambition the model assessed, as stored on the node (prefixed amb_). */
  ambitionId: string | null;
  relation: 'direct' | 'indirect' | 'none';
  confidence: number;
  hasReason: boolean;
  /** What the model said about an assumption, or 'none'. */
  impactEffect: 'challenges' | 'supports' | 'opportunity' | 'none';
  /** Rank (1 or 2) of the explicit follow that made the event eligible; 0 if none. */
  followRule: number;
  tracked: boolean;
  atLocation: boolean;
  now: Date;
}

/** The graph's numbers for one decision. */
export interface Scored {
  /** The model's link to the ambition is accepted (relation, confidence, a stated reason). */
  linked: boolean;
  /** The model's claim about an assumption counts (a direct link and enough confidence). */
  impactCounts: boolean;
  /** Null when neither the model's link nor a tracked story gives a ground. */
  score: number | null;
  /** The best-ranked ground: the follow's rank, 3 for an ambition link, 4 for a tracked story. */
  topRule: number | null;
  attention: Attention | null;
}

export type Scorer = (args: ScoreArgs) => Scored;

export interface RelevanceInput {
  scorer: Scorer;
  development: DevelopmentFacts;
  standing: Standing;
  ambition: AmbitionCandidate | null;
  assessment: AmbitionAssessment | null;
  identity: Record<string, string>;
  now: Date;
}

export interface Factor {
  rule: number;
  basis: RelevanceBasis;
  effect: 'boost' | 'suppress';
  detail: string;
}

export interface RelevanceDecision {
  show: boolean;
  suppressed: boolean;
  suppressedReason: string | null;
  // The memory row that caused the suppression, so the user can reverse it.
  suppressedMemoryId: string | null;
  basis: RelevanceBasis | null;
  personalRelevance: number;
  factors: Factor[];
  ambitionId: string | null;
  whyItMatters: string | null;
  // Hedged consequence for the linked ambition; null unless an ambition link was established.
  couldChange: string | null;
  attention: Attention | null;
  // Set only when the development bears on one of the user's stated assumptions for the linked ambition.
  assumption: AssumptionImpact | null;
  // True when rule 3 could decide the outcome but no model assessment was supplied yet.
  needsAmbitionAssessment: boolean;
}

const BASIS_BY_RULE: Record<number, RelevanceBasis> = {
  1: 'temporary_interest',
  2: 'preference',
  3: 'ambition',
  4: 'tracked',
  5: 'interest',
  6: 'recent_interest',
  7: 'general',
};

function describe(row: StandingHit): string {
  const topic = row.topic || row.content;
  if (topic.startsWith('story:') || topic.startsWith('development:')) return 'a story or update you marked';
  if (topic.startsWith('source:')) return `the source ${topic.slice(7)}`;
  return `"${topic}"`;
}

function location(identity: Record<string, string>, dev: DevelopmentFacts): boolean {
  const place = identity.location?.toLowerCase();
  const geo = dev.geography?.toLowerCase();
  if (!place || !geo) return false;
  return place.includes(geo) || geo.includes(place);
}

export function decideRelevance(input: RelevanceInput): RelevanceDecision {
  const { development: dev, standing, ambition, assessment, identity, now } = input;
  const trackedStory = standing.tracked;

  const factors: Factor[] = standing.hits.map((h) => ({
    rule: h.rule,
    basis: BASIS_BY_RULE[h.rule],
    effect: h.effect,
    detail: h.effect === 'suppress' ? `You asked to stop seeing ${describe(h)}` : `You asked to follow ${describe(h)}`,
  }));

  // The ladder was resolved in the graph: an explicit rejection beats an explicit follow of equal or lower rank.
  if (standing.suppressedBy) {
    const hit = standing.suppressedBy;
    return {
      show: false,
      suppressed: true,
      suppressedReason: `You asked to stop seeing ${describe(hit)}`,
      suppressedMemoryId: hit.id,
      basis: null,
      personalRelevance: 0,
      factors,
      ambitionId: null,
      whyItMatters: null,
      couldChange: null,
      attention: null,
      assumption: null,
      needsAmbitionAssessment: false,
    };
  }
  const followed = standing.followedBy ? { rule: standing.followedBy.rule, detail: `You asked to follow ${describe(standing.followedBy)}` } : null;

  if (trackedStory) factors.push({ rule: 4, basis: 'tracked', effect: 'boost', detail: 'You are tracking this story' });

  // The graph already decided whether the model may be asked; only a suppression or "none" closes the gate.
  const eligible = standing.route !== 'suppressed' && standing.route !== 'none';
  const needsAmbitionAssessment = eligible && ambition !== null && assessment === null;
  const atLocation = location(identity, dev);

  const none = (): RelevanceDecision => ({
    show: false,
    suppressed: false,
    suppressedReason: null,
    suppressedMemoryId: null,
    basis: null,
    personalRelevance: 0,
    factors,
    ambitionId: null,
    whyItMatters: null,
    couldChange: null,
    attention: null,
    assumption: null,
    needsAmbitionAssessment,
  });

  // Ask the graph for the numbers only when something can ground the item: the model's assessment of an eligible ambition, or a tracked story.
  const assessed = eligible && ambition !== null && assessment !== null ? assessment : null;
  if (!assessed && !trackedStory) return none();
  const scored = input.scorer({
    developmentId: dev.developmentId,
    ambitionId: ambition && assessed ? `amb_${ambition.id}` : null,
    relation: assessed?.relation ?? 'none',
    confidence: assessed?.confidence ?? 0,
    hasReason: (assessed?.whyItMatters.trim().length ?? 0) > 0,
    impactEffect: assessed?.assumptionImpact?.effect ?? 'none',
    followRule: followed?.rule ?? 0,
    tracked: trackedStory,
    atLocation,
    now,
  });
  if (scored.score === null || scored.topRule === null) return none();

  let ambitionWhy: string | null = null;
  let couldChange: string | null = null;
  let assumption: AssumptionImpact | null = null;
  if (scored.linked && assessed && ambition) {
    factors.push({ rule: 3, basis: 'ambition', effect: 'boost', detail: `Linked to your ambition "${ambition.title}" (${assessed.relation})` });
    ambitionWhy = assessed.whyItMatters.trim();
    couldChange = assessed.couldChange.trim() || null;
    assumption = scored.impactCounts ? (assessed.assumptionImpact ?? null) : null;
  }
  if (atLocation) factors.push({ rule: 0, basis: 'general', effect: 'boost', detail: 'Matches your location' });
  const basis = BASIS_BY_RULE[scored.topRule];

  return {
    show: true,
    suppressed: false,
    suppressedReason: null,
    suppressedMemoryId: null,
    basis,
    personalRelevance: Number(scored.score.toFixed(3)),
    factors,
    ambitionId: ambitionWhy ? ambition!.id : null,
    // Always the model's reasoning about this user's goals; the only fallback is the plain fact that a story is tracked.
    whyItMatters: ambitionWhy ?? 'You are tracking this story, and this is its latest development.',
    couldChange,
    attention: scored.attention,
    assumption,
    needsAmbitionAssessment,
  };
}
