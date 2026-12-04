import { beforeEach, describe, expect, it } from 'vitest';
import { ScoreArgs } from '../src/domain/relevance';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { scoreInGraph } from '../src/services/graphScoring';

const NOW = new Date('2026-12-04T12:00:00.000Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

describe('score, recency and attention computed inside Relate', () => {
  let relate: RelateService;
  const dev = (id: string, ageDays: number) => relate.executeWrite('MERGE (d:Development {id: $id}) SET d.occurredAt = $at', { id: `dev_${id}`, at: daysAgo(ageDays) });
  const score = (extra: Partial<ScoreArgs> = {}) =>
    scoreInGraph(relate, {
      developmentId: 'fresh',
      ambitionId: 'amb_p1',
      relation: 'direct',
      confidence: 0.8,
      hasReason: true,
      impactEffect: 'none',
      followRule: 0,
      tracked: false,
      atLocation: false,
      now: NOW,
      ...extra,
    });

  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    dev('fresh', 0.5);
    dev('week', 5);
    dev('month', 20);
    dev('old', 90);
    relate.executeWrite("MERGE (:Ambition {id: 'amb_p1', priorityRank: 1}) MERGE (:Ambition {id: 'amb_p2', priorityRank: 2}) MERGE (:Ambition {id: 'amb_p3', priorityRank: 3})");
  });

  it('accepts a link only with a relation, enough confidence and a stated reason', () => {
    expect(score().linked).toBe(true);
    expect(score({ relation: 'none' }).linked).toBe(false);
    expect(score({ confidence: 0.4 }).linked).toBe(false);
    expect(score({ hasReason: false }).linked).toBe(false);
    expect(score({ ambitionId: null }).linked).toBe(false);
    expect(score({ relation: 'none' }).score).toBeNull();
  });

  it('counts a claim about an assumption only on a direct link with enough confidence, whatever its effect', () => {
    for (const effect of ['challenges', 'supports', 'opportunity'] as const) {
      expect(score({ impactEffect: effect }).impactCounts).toBe(true);
      expect(score({ impactEffect: effect, relation: 'indirect' }).impactCounts).toBe(false);
      expect(score({ impactEffect: effect, confidence: 0.55 }).impactCounts).toBe(false);
    }
    expect(score({ impactEffect: 'none' }).impactCounts).toBe(false);
  });

  it('scores by confidence and the ambition priority, lifted a little by an explicit follow', () => {
    expect(score().score).toBeCloseTo(0.5 + 0.4 * 0.8, 6);
    expect(score({ ambitionId: 'amb_p2' }).score).toBeCloseTo(0.5 + 0.4 * 0.8 * 0.92, 6);
    expect(score({ ambitionId: 'amb_p3' }).score).toBeCloseTo(0.5 + 0.4 * 0.8 * 0.84, 6);
    expect(score({ followRule: 2 }).score).toBeCloseTo(0.5 + 0.4 * 0.8 + 0.05, 6);
    expect(score({ followRule: 2 }).topRule).toBe(2);
    expect(score().topRule).toBe(3);
  });

  it('fades the score with age', () => {
    const base = 0.5 + 0.4 * 0.8;
    expect(score({ developmentId: 'week' }).score).toBeCloseTo(base * 0.92, 6);
    expect(score({ developmentId: 'month' }).score).toBeCloseTo(base * 0.8, 6);
    expect(score({ developmentId: 'old' }).score).toBeCloseTo(base * 0.65, 6);
    expect(score({ atLocation: true }).score).toBeCloseTo((base + 0.04) * 1, 6);
  });

  it('gives a tracked story 0.8 as its own ground, and rank 4 when nothing else grounds the item', () => {
    const tracked = score({ relation: 'none', ambitionId: null, tracked: true });
    expect(tracked).toMatchObject({ linked: false, topRule: 4, attention: 'know' });
    expect(tracked.score).toBeCloseTo(0.8, 6);
  });

  it('puts a challenged assumption first, an opportunity as worth knowing, and a confirmation in the background', () => {
    expect(score({ impactEffect: 'challenges' }).attention).toBe('act');
    expect(score({ impactEffect: 'opportunity', confidence: 0.6, ambitionId: 'amb_p3' }).attention).toBe('know');
    expect(score({ impactEffect: 'supports', confidence: 0.6, ambitionId: 'amb_p3', developmentId: 'month' }).attention).toBe('fyi');
  });

  it('treats a strong ambition link or an explicit interest as worth knowing, and a weak link as background', () => {
    expect(score().attention).toBe('know'); // 0.82
    expect(score({ confidence: 0.55, ambitionId: 'amb_p3', developmentId: 'month' }).attention).toBe('fyi');
    expect(score({ confidence: 0.55, followRule: 2, ambitionId: 'amb_p3', developmentId: 'month' }).attention).toBe('know');
  });
});
