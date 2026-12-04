import { Attention } from './types';

// Attention constants and the check on model output. Which level an item gets is decided in the graph (services/graphScoring.ts),
// which imports ATTENTION_THRESHOLDS from here.

export const ATTENTION_THRESHOLDS = {
  challengeConfidence: 0.6,
  knowScore: 0.7,
} as const;

export type AssumptionEffect = 'challenges' | 'supports' | 'opportunity' | 'none';

export interface AssumptionImpact {
  assumptionId: string;
  effect: AssumptionEffect;
  reason: string;
  // A question about the part of the plan to revisit; AI interpretation, set only for challenges.
  reconsider?: string;
}

export interface ModelImpact {
  assumption_id: string | null;
  direction: 'worsens' | 'improves' | 'none';
  effect: AssumptionEffect;
  reason: string;
}

/**
 * Whether the model's verdict on an assumption is accepted. It needs a known assumption and a reason; a challenge also
 * needs enough confidence and a "worsens" direction, and a "supports" needs "improves", so an extension can never
 * be reported as a threat even when the model's effect label is wrong.
 */
export function impactAccepted(impact: ModelImpact, confidence: number, validIds: string[]): boolean {
  if (impact.effect === 'none' || !impact.assumption_id || !validIds.includes(impact.assumption_id) || !impact.reason.trim()) return false;
  if (impact.effect === 'challenges') return impact.direction === 'worsens' && confidence >= ATTENTION_THRESHOLDS.challengeConfidence;
  if (impact.effect === 'supports') return impact.direction === 'improves';
  return true;
}

export const ATTENTION_RANK: Record<Attention, number> = { act: 0, know: 1, fyi: 2 };
