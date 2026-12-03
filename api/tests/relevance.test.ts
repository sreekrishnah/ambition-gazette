import { describe, expect, it } from 'vitest';
import { DevelopmentFacts, RelevanceInput, Standing, StandingHit, decideRelevance } from '../src/domain/relevance';

const dev: DevelopmentFacts = {
  developmentId: 'd1',
  storyId: 's1',
  storyTitle: 'Solar subsidy narrowed',
  geography: 'India',
  entities: [],
  text: 'Solar subsidy narrowed for commercial users',
  worldSignificance: 0.3,
  occurredAt: new Date().toISOString(),
  publishers: ['example.com'],
};

const hit = (effect: StandingHit['effect'], rule: number, id = 'm1'): StandingHit => ({ id, topic: 'solar subsidy', content: 'solar subsidy', rule, effect });
const standing = (extra: Partial<Standing> = {}): Standing => ({ hits: [], suppressedBy: null, followedBy: null, tracked: false, ...extra });
const follows = standing({ hits: [hit('boost', 2)], followedBy: hit('boost', 2) });

function input(extra: Partial<RelevanceInput> = {}): RelevanceInput {
  return { development: dev, standing: standing(), ambition: null, assessment: null, identity: {}, now: new Date(), ...extra };
}

describe('decideRelevance', () => {
  const ambition = { id: 'a1', title: 'Launch solar startup', priority: 1, similarity: 0.7 };
  const linked = { relation: 'direct' as const, confidence: 0.8, whyItMatters: 'Storage rules could change how you price solar for small clients.', couldChange: 'This could shift your margins.' };

  it('does not show an item merely because it matches something the user follows', () => {
    const result = decideRelevance(input({ standing: follows }));
    expect(result.show).toBe(false);
    expect(result.whyItMatters).toBeNull();
  });

  it('asks the model about a followed topic, then shows it with the model reasoning and not the stored memory', () => {
    const asked = decideRelevance(input({ standing: follows, ambition }));
    expect(asked.needsAmbitionAssessment).toBe(true);
    const shown = decideRelevance(input({ standing: follows, ambition, assessment: linked }));
    expect(shown.show).toBe(true);
    expect(shown.whyItMatters).toBe(linked.whyItMatters);
    expect(shown.whyItMatters).not.toContain('You asked to follow');
    expect(shown.basis).toBe('preference');
  });

  it('never shows an item without an explanation, even when the model calls it related', () => {
    const noReason = { ...linked, whyItMatters: '   ' };
    expect(decideRelevance(input({ ambition, assessment: noReason })).show).toBe(false);
  });

  it('does not show an item on world significance alone', () => {
    const big = { ...dev, worldSignificance: 0.95 };
    expect(decideRelevance({ ...input(), development: big }).show).toBe(false);
  });

  it('shows a tracked story, explaining it plainly when the model finds no further link', () => {
    const tracked = decideRelevance(input({ standing: standing({ tracked: true }), ambition, assessment: { relation: 'none', confidence: 0.9, whyItMatters: '', couldChange: '' } }));
    expect(tracked.show).toBe(true);
    expect(tracked.basis).toBe('tracked');
    expect(tracked.whyItMatters).toContain('tracking');
  });

  it('hides an item the graph says the person asked to stop seeing, and names the memory to reverse', () => {
    const rejection = hit('suppress', 2, 'm2');
    const result = decideRelevance(input({ standing: standing({ hits: [hit('boost', 2), rejection], suppressedBy: rejection, followedBy: hit('boost', 2) }) }));
    expect(result.show).toBe(false);
    expect(result.suppressed).toBe(true);
    expect(result.suppressedReason).toContain('stop seeing');
    expect(result.suppressedMemoryId).toBe('m2');
  });

  it('never invents an ambition link when the model says there is none', () => {
    const result = decideRelevance(
      input({
        ambition: { id: 'a1', title: 'Launch solar startup', priority: 1, similarity: 0.7 },
        assessment: { relation: 'none', confidence: 0.9, whyItMatters: '', couldChange: '' },
      }),
    );
    expect(result.show).toBe(false);
    expect(result.ambitionId).toBeNull();
  });

  it('carries the hedged consequence only when an ambition link is established', () => {
    const ambition = { id: 'a1', title: 'Launch solar startup', priority: 1, similarity: 0.7 };
    const linked = decideRelevance(
      input({ ambition, assessment: { relation: 'direct', confidence: 0.8, whyItMatters: 'Matters.', couldChange: 'This could raise your costs.' } }),
    );
    expect(linked.couldChange).toBe('This could raise your costs.');
    const unlinked = decideRelevance(input({ standing: follows }));
    expect(unlinked.couldChange).toBeNull();
  });

  it('asks for a model assessment whenever an ambition is a plausible match', () => {
    const ambition = { id: 'a1', title: 'Launch solar startup', priority: 1, similarity: 0.7 };
    expect(decideRelevance(input({ ambition })).needsAmbitionAssessment).toBe(true);
    expect(decideRelevance(input({ ambition: { ...ambition, similarity: 0.2 } })).needsAmbitionAssessment).toBe(false);
  });

  it('does not ask the model about a middling text match with no graph path (the 0.55 floor let half of all events through)', () => {
    const ambition = { id: 'a1', title: 'Launch solar startup', priority: 1, similarity: 0.57 };
    expect(decideRelevance(input({ ambition })).needsAmbitionAssessment).toBe(false);
  });

  it('asks the model when the graph links the event to an assumption, even if the text match is weak', () => {
    const ambition = { id: 'a1', title: 'Launch solar startup', priority: 1, similarity: 0.3 };
    expect(decideRelevance(input({ ambition, graphReach: true })).needsAmbitionAssessment).toBe(true);
  });
});
