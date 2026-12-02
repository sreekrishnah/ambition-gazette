process.env.NODE_ENV = 'test';

import { describe, expect, it, vi } from 'vitest';
import { gdeltArticles, gdeltQuery, parseGdeltDate, searchGdelt, type GdeltDeps } from '../src/lib/gdelt';

const RATE = 'Please limit requests to one every 5 seconds or contact the owner for larger queries.';
const RECORD = {
  url: 'https://www.thehindu.com/news/a1.ece',
  title: ' Dangerous harmonies ',
  seendate: '20261108T093000Z',
  domain: 'www.thehindu.com',
  language: 'English',
  sourcecountry: 'India',
};
const from = new Date('2026-11-05T00:00:00Z');
const to = new Date('2026-11-12T00:00:00Z');

const deps = (replies: string[]): GdeltDeps & { urls: string[] } => {
  const urls: string[] = [];
  return {
    urls,
    fetchText: vi.fn(async (url: string) => {
      urls.push(url);
      const next = replies.shift();
      if (next === undefined) throw new Error('no more replies');
      return next;
    }),
    sleep: vi.fn(async () => undefined),
  };
};

describe('parseGdeltDate', () => {
  it.each([
    ['20261108T093000Z', '2026-11-08T09:30:00.000Z'],
    ['20260101T000000Z', '2026-01-01T00:00:00.000Z'],
  ])('reads %s', (input, iso) => expect(parseGdeltDate(input)?.toISOString()).toBe(iso));
  it.each([[undefined], [''], ['2026-11-08'], ['20261308T093000Z']])('rejects %s', (input) => expect(parseGdeltDate(input)).toBeNull());
});

describe('gdeltQuery', () => {
  it('keeps at most four distinct words of four letters or more and asks for English', () => {
    expect(gdeltQuery('rooftop solar net metering rules India')).toBe('rooftop solar metering rules sourcelang:english');
  });
  it('returns null when nothing usable remains', () => expect(gdeltQuery('a is of')).toBeNull());
});

describe('gdeltArticles', () => {
  it('maps a record and strips www from the publisher', () => {
    const [a] = gdeltArticles({ articles: [RECORD] }, 'rooftop solar');
    expect(a).toMatchObject({ url: RECORD.url, title: 'Dangerous harmonies', publisher: 'thehindu.com', query: 'rooftop solar' });
    expect(a.publishedAt.toISOString()).toBe('2026-11-08T09:30:00.000Z');
  });
  it('drops records without https, a title, a domain or a readable date', () => {
    const bad = [
      { ...RECORD, url: 'http://x.com/a' },
      { ...RECORD, title: ' ' },
      { ...RECORD, domain: undefined },
      { ...RECORD, seendate: 'yesterday' },
    ];
    expect(gdeltArticles({ articles: bad }, 'q')).toEqual([]);
  });
  it('handles a response with no articles key', () => expect(gdeltArticles({}, 'q')).toEqual([]));
});

describe('searchGdelt', () => {
  it('waits out a rate-limit notice and retries the same request', async () => {
    const d = deps([RATE, JSON.stringify({ articles: [RECORD] })]);
    const r = await searchGdelt(['rooftop solar'], from, to, d);
    expect(r.articles).toHaveLength(1);
    expect(r.errors).toEqual([]);
    expect(d.sleep).toHaveBeenCalledWith(5_500); // first retry waits one gap
    expect(d.urls).toHaveLength(2);
  });

  it('puts the window and the English filter in the request', async () => {
    const d = deps([JSON.stringify({ articles: [] })]);
    await searchGdelt(['rooftop solar'], from, to, d);
    const url = new URL(d.urls[0]);
    expect(url.searchParams.get('startdatetime')).toBe('20261105000000');
    expect(url.searchParams.get('enddatetime')).toBe('20261112000000');
    expect(url.searchParams.get('query')).toContain('sourcelang:english');
  });

  it('reports GDELT\'s own error after a rate-limit notice, and goes on to the next query', async () => {
    const d = deps([`${RATE}\n\nParentheses may only be used around OR'd statements.`, JSON.stringify({ articles: [RECORD] })]);
    const r = await searchGdelt(['solar rooftop', 'battery storage'], from, to, d);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('Parentheses may only be used');
    expect(r.articles).toHaveLength(1);
  });

  it('gives up after the retry budget instead of looping', async () => {
    const d = deps([RATE, RATE, RATE, RATE]);
    const r = await searchGdelt(['rooftop solar'], from, to, d);
    expect(r.articles).toEqual([]);
    expect(r.errors).toHaveLength(1);
    expect(d.urls).toHaveLength(4);
  });

  it('merges duplicates by URL and paces separate queries', async () => {
    const reply = JSON.stringify({ articles: [RECORD] });
    const d = deps([reply, reply]);
    const r = await searchGdelt(['rooftop solar', 'solar subsidy'], from, to, d);
    expect(r.articles).toHaveLength(1);
    expect(d.sleep).toHaveBeenCalledTimes(1);
  });

  it('skips a concept with no usable word without sending a request', async () => {
    const d = deps([]);
    expect(await searchGdelt(['a of'], from, to, d)).toEqual({ articles: [], errors: [] });
    expect(d.urls).toHaveLength(0);
  });
});
