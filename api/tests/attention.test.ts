import { describe, expect, it } from 'vitest';
import { DevelopmentFacts, RelevanceInput, decideRelevance as decide } from '../src/domain/relevance';
import { withScorer } from './fixtures/graphScorer';

const decideRelevance = (i: Omit<RelevanceInput, 'scorer'>) => decide(withScorer(i));

const challenge = { assumptionId: 'a1', effect: 'challenges' as const, reason: 'Subsidy removed' };

const dev: DevelopmentFacts = {
  developmentId: 'd1',
  storyId: 's1',
  storyTitle: 'Subsidy removed',
  geography: 'India',
  entities: [],
  text: 'Subsidy removed',
  worldSignificance: 0.3,
  occurredAt: new Date().toISOString(),
  publishers: ['example.com'],
};

describe('decideRelevance with assumptions', () => {
  const base: Omit<RelevanceInput, 'scorer'> = {
    development: dev,
    standing: { route: 'path', hits: [], suppressedBy: null, followedBy: null, tracked: false },
    ambition: { id: 'amb', title: 'Solar startup', priority: 1, similarity: 0.8 },
    assessment: { relation: 'direct', confidence: 0.9, whyItMatters: 'It affects pricing.', couldChange: 'This could raise costs.', assumptionImpact: challenge },
    identity: {},
    now: new Date(),
  };

  it('marks a direct, confident challenge as act and exposes the assumption', () => {
    const result = decideRelevance(base);
    expect(result.attention).toBe('act');
    expect(result.assumption?.assumptionId).toBe('a1');
  });

  it('never claims an assumption impact without an ambition link', () => {
    const result = decideRelevance({ ...base, assessment: { ...base.assessment!, relation: 'none' } });
    expect(result.assumption).toBeNull();
    expect(result.attention).toBeNull();
  });
});
