import { Attention, RelevanceBasis } from './types';

// Pure attention rules. No I/O.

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

const KNOW_BASES: readonly RelevanceBasis[] = ['temporary_interest', 'preference', 'tracked'];

/**
 * Any claim about an assumption (challenge, confirmation or opportunity) counts only when the development is directly
 * linked to the ambition and the model was confident; a weaker claim would turn every adjacent headline into an alarm
 * or a false reassurance.
 */
export function effectiveImpact(
  impact: AssumptionImpact | null | undefined,
  relation: 'direct' | 'indirect' | 'none',
  confidence: number,
): AssumptionImpact | null {
  if (!impact || impact.effect === 'none') return null;
  if (!(relation === 'direct' && confidence >= ATTENTION_THRESHOLDS.challengeConfidence)) return null;
  return impact;
}

export function decideAttention(input: { basis: RelevanceBasis | null; score: number; impact: AssumptionImpact | null }): Attention {
  if (input.impact?.effect === 'challenges') return 'act';
  if (input.impact?.effect === 'opportunity') return 'know';
  if (input.basis && KNOW_BASES.includes(input.basis)) return 'know';
  if (input.basis === 'ambition' && input.score >= ATTENTION_THRESHOLDS.knowScore) return 'know';
  return 'fyi';
}
