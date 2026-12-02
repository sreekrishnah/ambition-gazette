process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedArticles, matchesQuery, parseRssItems, plainText, searchFeeds } from '../src/lib/feeds';

const RBI_LIKE = `<?xml version="1.0"?><rss version="2.0"><channel><title>PRESS RELEASES FROM RBI</title>
<item><title><![CDATA[RBI issues directions on digital lending by regulated entities]]></title>
<description><![CDATA[<table><tr><td><p>The Reserve Bank has issued directions on digital lending &amp; loan partnerships.</p></td></tr></table>]]></description>
<link>https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=1</link><pubDate>Mon, 23 Nov 2026 19:20:00</pubDate></item>
<item><title><![CDATA[RBI to conduct Variable Rate Repo auction]]></title><description><![CDATA[<p>Auction on Wednesday.</p>]]></description>
<link>https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=2</link><pubDate>Mon, 23 Nov 2026 10:00:00</pubDate></item>
<item><title>No link here</title></item>
</channel></rss>`;

const feed = { publisher: 'rbi.org.in', url: 'x', country: 'IN', timezone: '+0530' } as const;
const now = new Date('2026-11-25T00:00:00Z');

describe('parseRssItems', () => {
  it('reads CDATA, strips markup and decodes entities; drops items without a link', () => {
    const items = parseRssItems(RBI_LIKE);
    expect(items).toHaveLength(2);
    expect(items[0].title).toBe('RBI issues directions on digital lending by regulated entities');
    expect(items[0].description).toBe('The Reserve Bank has issued directions on digital lending & loan partnerships.');
  });
  it('plainText handles numeric entities', () => {
    expect(plainText('Price &#8377;100 &#x26; more')).toBe('Price ₹100 & more');
  });
});

describe('matchesQuery', () => {
  it('needs two distinct query words', () => {
    expect(matchesQuery('Directions on digital lending partnerships', 'digital lending guidelines')).toBe(true);
    expect(matchesQuery('Variable Rate Repo auction', 'digital lending guidelines')).toBe(false);
  });
  it('is false for a query with no usable words', () => {
    expect(matchesQuery('anything at all', 'AI IT')).toBe(false);
  });
});

describe('feedArticles', () => {
  it('keeps only matching, in-window items and reads a zone-less date as India time', () => {
    const out = feedArticles(feed, parseRssItems(RBI_LIKE), ['digital lending guidelines'], 7, now);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ publisher: 'rbi.org.in', country: 'IN', query: 'digital lending guidelines' });
    expect(out[0].publishedAt.toISOString()).toBe('2026-11-23T13:50:00.000Z');
  });
  it('drops items older than the window', () => {
    expect(feedArticles(feed, parseRssItems(RBI_LIKE), ['digital lending guidelines'], 1, now)).toHaveLength(0);
  });
});

describe('searchFeeds', () => {
  const rss = (title: string, link: string) => `<?xml version="1.0"?><rss version="2.0"><channel><item><title>${title}</title><description>Details follow.</description><link>${link}</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
  const respond = (xml: (url: string) => string | null) => vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes('federalregister.gov')) return new Response(JSON.stringify({ results: [] }), { status: 200 });
    const body = xml(url);
    return body === null ? new Response('gone', { status: 410 }) : new Response(body, { status: 200 });
  });
  afterEach(() => vi.restoreAllMocks());

  it('finds a matching article in the feeds, once even when several feeds carry it', async () => {
    respond(() => rss('Net metering charges proposed for rooftop solar users', 'https://example.com/a'));
    const { articles, errors: failures } = await searchFeeds(['rooftop solar net metering'], 3);
    expect(articles.map((a) => a.url)).toEqual(['https://example.com/a']);
    expect(failures).toEqual([]);
  });

  it('skips a failing feed and still returns the others', async () => {
    respond((url) => (url.includes('livemint') ? null : rss('Rooftop solar subsidy extended again', `https://example.com/${url.length}`)));
    const { articles, errors: failures } = await searchFeeds(['rooftop solar subsidy'], 3);
    expect(articles.length).toBeGreaterThan(0);
    expect(failures.length).toBeGreaterThan(0);
  });

  it('returns an empty list, not an error, on a day nothing matches', async () => {
    respond(() => rss('Cricket final ends in a thrilling draw', 'https://example.com/c'));
    await expect(searchFeeds(['rooftop solar subsidy'], 3)).resolves.toMatchObject({ articles: [] });
  });

  it('retries a feed once after a momentary failure', async () => {
    let calls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('federalregister.gov')) return new Response(JSON.stringify({ results: [] }), { status: 200 });
      if (String(input).includes('rbi.org.in/pressreleases')) return ++calls === 1 ? new Response('busy', { status: 503 }) : new Response(rss('Rooftop solar subsidy extended again', 'https://example.com/r'), { status: 200 });
      return new Response('gone', { status: 410 });
    });
    const { articles } = await searchFeeds(['rooftop solar subsidy'], 3);
    expect(calls).toBe(2);
    expect(articles.map((a) => a.url)).toEqual(['https://example.com/r']);
  });

  it('does not retry a feed that is gone for good', async () => {
    const spy = respond(() => null);
    await expect(searchFeeds(['rooftop solar subsidy'], 3)).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' });
    expect(spy.mock.calls.filter(([u]) => !String(u).includes('federalregister.gov'))).toHaveLength(21);
  });

  it('is an error only when every feed failed', async () => {
    respond(() => null);
    await expect(searchFeeds(['rooftop solar subsidy'], 3)).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' });
  });
});
