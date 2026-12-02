import { describe, expect, it } from 'vitest';
import type { NewsArticle } from '../src/lib/news';
import { canonicalUrl, spreadByPublisher, titleKey } from '../src/lib/ingestPrep';

const article = (publisher: string, n: number, hoursAgo = n): NewsArticle => ({
  url: `https://${publisher}/a${n}`,
  title: `Headline number ${n}`,
  snippet: null,
  publisher,
  publishedAt: new Date(Date.UTC(2026, 10, 30) - hoursAgo * 3_600_000),
  language: 'en',
  country: 'IN',
  imageUrl: null,
  query: 'q',
});

describe('canonicalUrl', () => {
  it.each([
    ['https://www.Example.com/a/b/?utm_source=x&id=7#top', 'https://example.com/a/b?id=7'],
    ['http://example.com/a/', 'https://example.com/a'],
    ['https://example.com/a?b=2&a=1&fbclid=zz', 'https://example.com/a?a=1&b=2'],
    ['https://example.com:443/a', 'https://example.com/a'],
    ['  https://example.com/a  ', 'https://example.com/a'],
    ['https://example.com', 'https://example.com'],
  ])('%s -> %s', (raw, expected) => expect(canonicalUrl(raw)).toBe(expected));

  it('keeps parameters that identify the article', () => {
    expect(canonicalUrl('https://example.com/story?id=42&utm_medium=rss')).toBe('https://example.com/story?id=42');
  });

  it.each(['not a url', 'ftp://example.com/a', 'javascript:alert(1)', ''])('rejects %j', (raw) => expect(canonicalUrl(raw)).toBeNull());

  it('gives one address to the same article reached two ways', () => {
    expect(canonicalUrl('https://www.thehindu.com/x/?utm_campaign=a')).toBe(canonicalUrl('http://thehindu.com/x'));
  });
});

describe('titleKey', () => {
  it('ignores case and punctuation but not the publisher', () => {
    const a = { publisher: 'Mint.com', title: 'Govt proposes: net-metering charges!' };
    expect(titleKey(a)).toBe(titleKey({ publisher: 'mint.com', title: 'govt proposes net metering charges' }));
    expect(titleKey(a)).not.toBe(titleKey({ publisher: 'other.com', title: a.title }));
  });
});

describe('spreadByPublisher', () => {
  it('returns everything when under the limit', () => {
    const list = [article('a.com', 1), article('b.com', 2)];
    expect(spreadByPublisher(list, 5)).toEqual({ chosen: list, deferred: 0 });
  });

  it('takes publishers in turn so one outlet cannot use the whole budget', () => {
    const many = Array.from({ length: 10 }, (_, i) => article('chatty.com', i));
    const list = [...many, article('quiet.com', 100, 50), article('rare.com', 101, 60)];
    const { chosen, deferred } = spreadByPublisher(list, 4);
    expect(chosen).toHaveLength(4);
    expect(deferred).toBe(8);
    expect(new Set(chosen.map((a) => a.publisher))).toEqual(new Set(['chatty.com', 'quiet.com', 'rare.com']));
  });

  it('prefers the newest inside a publisher', () => {
    const list = [article('a.com', 1, 10), article('a.com', 2, 1), article('a.com', 3, 5)];
    expect(spreadByPublisher(list, 2).chosen.map((a) => a.url)).toEqual(['https://a.com/a2', 'https://a.com/a3']);
  });

  it('terminates and fills the budget when one publisher has fewer than its turn', () => {
    const list = [article('a.com', 1), article('b.com', 2), article('b.com', 3), article('b.com', 4)];
    expect(spreadByPublisher(list, 3).chosen).toHaveLength(3);
  });
});
