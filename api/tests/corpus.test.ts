process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import type { NewsArticle } from '../src/lib/news';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema } from '../src/services/graphRetrieval';
import { Corpus, createCorpus, NewDevelopment } from '../src/services/corpus';

/** A unit vector along one axis: different axes are orthogonal (cosine 0), the same axis is identical (cosine 1). */
const axis = (i: number): number[] => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, k) => (k === i ? 1 : 0));
const tilt = (i: number, j: number, w: number): number[] => axis(i).map((x, k) => (k === j ? w : x));

const article = (n: number, publisher = `outlet${n}.com`, title = `Headline number ${n} about solar`): NewsArticle => ({
  url: `https://${publisher}/a${n}`,
  title,
  snippet: 'opening text',
  publisher,
  publishedAt: new Date('2026-11-20T10:00:00Z'),
  language: 'en',
  country: 'IN',
  imageUrl: null,
  query: 'rooftop solar',
});

const dev = (storyId: string, embedding: number[], over: Partial<NewDevelopment> = {}): NewDevelopment => ({
  storyId,
  canonicalEventKey: 'k',
  headline: 'Net metering charges proposed',
  summary: 's',
  developmentType: 'NEW',
  continuity: 'new',
  occurredAt: '2026-11-20T10:00:00.000Z',
  worldSignificance: 0.6,
  significanceReason: 'r',
  whatChanged: 'c',
  previousState: null,
  newState: 'proposed',
  embedding,
  ...over,
});

const story = (embedding: number[], title = 'Net metering', firstSeenAt = '2026-11-20T10:00:00.000Z') => ({
  canonicalKey: `k-${title}`, title, summary: 'summary', category: 'policy', geography: 'IN', entities: ['MNRE'], firstSeenAt, embedding,
});

describe('corpus (the news lives in Relate as a graph)', () => {
  let relate: RelateService;
  let corpus: Corpus;
  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
    corpus = createCorpus(() => relate);
  });

  describe('articles', () => {
    it('stores an article once and reports its address as known', () => {
      const a = article(1);
      expect(corpus.addSource(a)).toBe(corpus.addSource(a));
      expect(relate.query('MATCH (x:Source) RETURN count(x) AS n')[0]).toEqual({ n: 1 });
      expect([...corpus.knownUrls([a.url, 'https://other.com/x'])]).toEqual([a.url]);
    });

    it('knownUrls of an empty list is empty', () => expect(corpus.knownUrls([]).size).toBe(0));

    it('removing an article makes it unknown again, so it is retried', () => {
      const a = article(1);
      corpus.addSource(a);
      corpus.removeSource(a.url);
      expect(corpus.knownUrls([a.url]).size).toBe(0);
    });
  });

  describe('stories and similarity', () => {
    it('keeps a story with its entities and reads it back by plain uuid', () => {
      const s = corpus.createStory(story(axis(0)));
      expect(corpus.story(s.id)).toMatchObject({ id: s.id, title: 'Net metering', entities: ['MNRE'], status: 'active', category: 'policy' });
      expect(relate.query('MATCH (x:Story) RETURN x.id AS id')[0]).toEqual({ id: `story_${s.id}` });
    });

    it('returns the closest stories first with their latest state, and drops stale ones', () => {
      const near = corpus.createStory(story(axis(0), 'Near'));
      corpus.createStory(story(axis(5), 'Far'));
      corpus.createStory(story(axis(0), 'Old', '2026-01-05T00:00:00.000Z'));
      corpus.addDevelopment(dev(near.id, axis(0), { occurredAt: '2026-11-18T00:00:00.000Z', newState: 'proposed' }));
      corpus.addDevelopment(dev(near.id, axis(0), { occurredAt: '2026-11-22T00:00:00.000Z', newState: 'adopted' }));
      corpus.touchStory(near.id, { summary: 'adopted', lastUpdatedAt: '2026-11-22T00:00:00.000Z', embedding: axis(0) });
      const hits = corpus.matchStories(tilt(0, 5, 0.1), 5, new Date('2026-06-01'));
      expect(hits[0]).toMatchObject({ id: near.id, title: 'Near', latestState: 'adopted' });
      expect(hits.map((h) => h.title)).not.toContain('Old');
    });

    it('respects the limit', () => {
      for (let i = 0; i < 4; i++) corpus.createStory(story(tilt(0, i + 1, 0.05 * (i + 1)), `S${i}`));
      expect(corpus.matchStories(axis(0), 2, new Date('2026-01-01'))).toHaveLength(2);
    });

    it('a story with no development has no latest state', () => {
      corpus.createStory(story(axis(0)));
      expect(corpus.matchStories(axis(0), 1, new Date('2026-01-01'))[0].latestState).toBeNull();
    });
  });

  describe('developments', () => {
    it('reports plain cosine: 1 for the same meaning, 0 for unrelated, 0.707 for a 45 degree tilt', () => {
      const s = corpus.createStory(story(axis(0)));
      corpus.addDevelopment(dev(s.id, axis(0)));
      expect(corpus.closestDevelopment(axis(0), s.id)?.similarity).toBeCloseTo(1, 3);
      expect(corpus.closestDevelopment(axis(1), s.id)?.similarity).toBeCloseTo(0, 3);
      expect(corpus.closestDevelopment(tilt(0, 1, 1), s.id)?.similarity).toBeCloseTo(1 / Math.SQRT2, 2);
    });

    it('looks only inside the given story', () => {
      const a = corpus.createStory(story(axis(0), 'A'));
      const b = corpus.createStory(story(axis(1), 'B'));
      corpus.addDevelopment(dev(b.id, axis(0)));
      expect(corpus.closestDevelopment(axis(0), a.id)).toBeNull();
    });

    it('lists a story oldest first, or newest first with a limit', () => {
      const s = corpus.createStory(story(axis(0)));
      for (const [i, at] of ['2026-11-18', '2026-11-20', '2026-11-22'].entries()) corpus.addDevelopment(dev(s.id, axis(0), { headline: `h${i}`, occurredAt: `${at}T00:00:00.000Z` }));
      expect(corpus.developmentsOfStory(s.id).map((d) => d.headline)).toEqual(['h0', 'h1', 'h2']);
      expect(corpus.developmentsOfStory(s.id, { newestFirst: true, limit: 2 }).map((d) => d.headline)).toEqual(['h2', 'h1']);
      expect(corpus.latestDevelopment(s.id)?.headline).toBe('h2');
      expect(corpus.developmentsOfStory(s.id)[0].embedding).toBeNull();
    });

    it('filters by time, ids and story, newest first, with the story attached', () => {
      const s = corpus.createStory(story(axis(0), 'Policy'));
      const t = corpus.createStory(story(axis(1), 'Other'));
      const old = corpus.addDevelopment(dev(s.id, axis(0), { headline: 'old', occurredAt: '2026-11-01T00:00:00.000Z' }));
      const fresh = corpus.addDevelopment(dev(s.id, axis(0), { headline: 'fresh', occurredAt: '2026-11-25T00:00:00.000Z' }));
      corpus.addDevelopment(dev(t.id, axis(1), { headline: 'elsewhere', occurredAt: '2026-11-26T00:00:00.000Z' }));
      expect(corpus.developments({ since: new Date('2026-11-10') }).map((d) => d.headline)).toEqual(['elsewhere', 'fresh']);
      expect(corpus.developments({ until: new Date('2026-11-10') }).map((d) => d.headline)).toEqual(['old']);
      expect(corpus.developments({ ids: [fresh] })[0]).toMatchObject({ id: fresh, storyId: s.id, story: { title: 'Policy' } });
      expect(corpus.developments({ storyId: s.id }).map((d) => d.id)).toEqual([fresh, old]);
      expect(corpus.developments({ limit: 1 })).toHaveLength(1);
    });
  });

  describe('sources and independence', () => {
    it('counts distinct publishers as independent and the same publisher once', () => {
      const s = corpus.createStory(story(axis(0)));
      const d = corpus.addDevelopment(dev(s.id, axis(0)));
      for (const a of [
        article(1, 'thehindu.com', 'Govt proposes net metering charges for rooftop solar users'),
        article(2, 'thehindu.com', 'Another look at the net metering proposal this week for homes'),
        article(3, 'livemint.com', 'Why distribution companies want rooftop solar customers to pay more'),
      ]) {
        corpus.addSource(a);
        corpus.attachSource(s.id, d, a);
      }
      const [view] = corpus.developments({ ids: [d] });
      expect(view).toMatchObject({ sourceCount: 3, independentSourceCount: 2, evidenceStrength: 'corroborated' });
      expect(view.sources).toHaveLength(3);
    });

    it('attaching the same article twice does not double count', () => {
      const s = corpus.createStory(story(axis(0)));
      const d = corpus.addDevelopment(dev(s.id, axis(0)));
      const a = article(1);
      corpus.addSource(a);
      corpus.attachSource(s.id, d, a);
      corpus.attachSource(s.id, d, a);
      expect(corpus.sourcesOfDevelopments([d]).get(d)).toHaveLength(1);
    });

    it('an article with no development is linked to its story only', () => {
      const s = corpus.createStory(story(axis(0)));
      const a = article(1);
      corpus.addSource(a);
      corpus.attachSource(s.id, null, a);
      expect(corpus.sourcesOfStory(s.id)).toMatchObject([{ url: a.url, developmentId: null, storyId: s.id }]);
      expect(relate.query('MATCH (:Development)-[:CITED_BY]->(:Source) RETURN count(*) AS n')[0]).toEqual({ n: 0 });
    });

    it('lists story articles with the development each backs', () => {
      const s = corpus.createStory(story(axis(0)));
      const d = corpus.addDevelopment(dev(s.id, axis(0)));
      const a = article(1);
      corpus.addSource(a);
      corpus.attachSource(s.id, d, a);
      expect(corpus.sourcesOfStory(s.id)[0]).toMatchObject({ developmentId: d, publisher: a.publisher, title: a.title });
    });
  });

  describe('input checks (fail fast)', () => {
    it.each([
      ['createStory', (c: Corpus) => c.createStory(story([1, 2, 3]))],
      ['addDevelopment', (c: Corpus) => c.addDevelopment(dev('x', [1]))],
      ['matchStories', (c: Corpus) => c.matchStories([1, 2], 1, new Date())],
      ['closestDevelopment', (c: Corpus) => c.closestDevelopment([1], 'x')],
    ])('%s rejects a vector of the wrong size', (_name, call) => {
      expect(() => call(corpus)).toThrow(/dimensions/);
    });

    it('is safe against Cypher in text fields (parameterized)', () => {
      const a = article(1, 'x.com', "Title') DETACH DELETE (n) //");
      corpus.addSource(a);
      expect(corpus.knownUrls([a.url]).size).toBe(1);
    });
  });
});
