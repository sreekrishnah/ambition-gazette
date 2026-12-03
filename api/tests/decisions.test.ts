process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema } from '../src/services/graphRetrieval';
import { Corpus, createCorpus } from '../src/services/corpus';
import { createDecisions, Decisions } from '../src/services/decisions';

const axis = (i: number): number[] => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, k) => (k === i ? 1 : 0));
const USER = '11111111-1111-4111-8111-111111111111';

describe('decisions (what the system decided for a person lives in the graph)', () => {
  let relate: RelateService;
  let corpus: Corpus;
  let decisions: Decisions;
  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
    corpus = createCorpus(() => relate);
    decisions = createDecisions(() => relate);
  });

  const addStory = (title: string) =>
    corpus.createStory({ canonicalKey: title, title, summary: 's', category: 'policy', geography: 'IN', entities: [], firstSeenAt: '2026-11-01T00:00:00.000Z', embedding: axis(0) }).id;
  const addDev = (storyId: string, headline: string, occurredAt: string) =>
    corpus.addDevelopment({
      storyId, canonicalEventKey: headline, headline, summary: 's', developmentType: 'NEW', continuity: 'new', occurredAt,
      worldSignificance: 0.5, significanceReason: 'r', whatChanged: 'c', previousState: null, newState: 'n', embedding: axis(1),
    });

  it('records a decision as an edge and reads it back', () => {
    const dev = addDev(addStory('A'), 'h', '2026-11-20T00:00:00.000Z');
    decisions.save(USER, dev, { shown: true, attention: 'act', basis: 'ambition', personalRelevance: 0.8, reasons: { factors: [{ detail: 'x' }] } });
    expect(relate.query('MATCH (:Founder)-[s:SAW]->(:Development) RETURN count(s) AS n')[0]).toEqual({ n: 1 });
    expect(decisions.get(USER, [dev]).get(dev)).toMatchObject({ shown: true, attention: 'act', basis: 'ambition', personalRelevance: 0.8, ambitionId: null, worldSignificance: null, reasons: { factors: [{ detail: 'x' }] } });
  });

  it('a later save keeps what the first one recorded', () => {
    const dev = addDev(addStory('A'), 'h', '2026-11-20T00:00:00.000Z');
    decisions.save(USER, dev, { shown: true, reasons: { assessment: { why: 'w' } } });
    decisions.save(USER, dev, { attention: 'know' });
    expect(decisions.get(USER).get(dev)).toMatchObject({ shown: true, attention: 'know', reasons: { assessment: { why: 'w' } } });
    expect(relate.query('MATCH (:Founder)-[s:SAW]->(:Development) RETURN count(s) AS n')[0]).toEqual({ n: 1 });
  });

  it('keeps people apart and refuses a development that is not in the graph', () => {
    const dev = addDev(addStory('A'), 'h', '2026-11-20T00:00:00.000Z');
    decisions.save(USER, dev, { shown: true });
    expect(decisions.get('22222222-2222-4222-8222-222222222222', [dev]).size).toBe(0);
    expect(() => decisions.save(USER, 'missing', { shown: true })).toThrow(/not in the graph/);
  });

  it('the graph picks the briefing: shown only, latest per story, urgent first, own goals before world events', () => {
    const a = addStory('A');
    const b = addStory('B');
    const c = addStory('C');
    const d = addStory('D');
    const aOld = addDev(a, 'a-old', '2026-11-10T00:00:00.000Z');
    const aNew = addDev(a, 'a-new', '2026-11-20T00:00:00.000Z');
    const bDev = addDev(b, 'b', '2026-11-15T00:00:00.000Z');
    const cDev = addDev(c, 'c', '2026-11-16T00:00:00.000Z');
    const dDev = addDev(d, 'd', '2026-11-17T00:00:00.000Z');
    decisions.save(USER, aOld, { shown: true, attention: 'act', basis: 'ambition', personalRelevance: 0.9 });
    decisions.save(USER, aNew, { shown: true, attention: 'know', basis: 'ambition', personalRelevance: 0.7 });
    decisions.save(USER, bDev, { shown: true, attention: 'know', basis: 'general', personalRelevance: 0.95 });
    decisions.save(USER, cDev, { shown: true, attention: 'know', basis: 'ambition', personalRelevance: 0.6 });
    decisions.save(USER, dDev, { shown: false, suppressed: true, attention: 'act', basis: 'ambition', personalRelevance: 1 });
    expect(decisions.briefing(USER, [aOld, aNew, bDev, cDev, dDev])).toEqual([aNew, cDev, bDev]);
    expect(decisions.briefing(USER, [])).toEqual([]);
  });

  it('knows when the first decision was made', () => {
    expect(decisions.firstEvaluatedAt(USER)).toBeNull();
    decisions.save(USER, addDev(addStory('A'), 'h', '2026-11-20T00:00:00.000Z'), { shown: true });
    expect(decisions.firstEvaluatedAt(USER)).toMatch(/^\d{4}-/);
  });
});
