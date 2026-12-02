import { errors } from './errors';
import { createLogger } from './logger';
import type { NewsArticle } from './news';

const log = createLogger('feeds');

/**
 * Where news and notices come from, with no search API: free public RSS feeds (official bodies and publishers) plus the Federal Register's open
 * API. A feed lists the latest items, not history, so coverage grows by running the pipeline regularly; each matched article's full text is then
 * read from its own page (fulltext.ts). Add a feed here to widen coverage. Feeds below were reachable and parsed when added (2026-11-27);
 * publishers change or retire feeds, so a failing one is logged and skipped, never fatal.
 * Google News RSS is deliberately not used: its terms limit it to personal, non-commercial use. Check each publisher's terms before commercial use.
 */
interface RssFeed {
  publisher: string;
  url: string;
  country: string;
  /** Offset to assume when the feed's dates carry none. */
  timezone: string;
}

const IN = { country: 'IN', timezone: '+0530' } as const;
const US = { country: 'US', timezone: '+0000' } as const;
const RSS_FEEDS: RssFeed[] = [
  { publisher: 'rbi.org.in', url: 'https://www.rbi.org.in/pressreleases_rss.xml', ...IN },
  { publisher: 'rbi.org.in', url: 'https://www.rbi.org.in/notifications_rss.xml', ...IN },
  { publisher: 'pib.gov.in', url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3', ...IN },
  { publisher: 'thehindubusinessline.com', url: 'https://www.thehindubusinessline.com/feeder/default.rss', ...IN },
  { publisher: 'thehindubusinessline.com', url: 'https://www.thehindubusinessline.com/economy/feeder/default.rss', ...IN },
  { publisher: 'thehindu.com', url: 'https://www.thehindu.com/business/feeder/default.rss', ...IN },
  { publisher: 'economictimes.indiatimes.com', url: 'https://economictimes.indiatimes.com/rssfeedstopstories.cms', ...IN },
  { publisher: 'economictimes.indiatimes.com', url: 'https://economictimes.indiatimes.com/industry/rssfeeds/13352306.cms', ...IN },
  { publisher: 'livemint.com', url: 'https://www.livemint.com/rss/news', ...IN },
  { publisher: 'livemint.com', url: 'https://www.livemint.com/rss/companies', ...IN },
  { publisher: 'livemint.com', url: 'https://www.livemint.com/rss/industry', ...IN },
  { publisher: 'indianexpress.com', url: 'https://indianexpress.com/section/business/feed/', ...IN },
  { publisher: 'business-standard.com', url: 'https://www.business-standard.com/rss/economy-policy-102.rss', ...IN },
  { publisher: 'business-standard.com', url: 'https://www.business-standard.com/rss/home_page_top_stories.rss', ...IN },
  { publisher: 'hindustantimes.com', url: 'https://www.hindustantimes.com/feeds/rss/business/rssfeed.xml', ...IN },
  { publisher: 'moneycontrol.com', url: 'https://www.moneycontrol.com/rss/business.xml', ...IN },
  { publisher: 'timesofindia.indiatimes.com', url: 'https://timesofindia.indiatimes.com/rssfeeds/1898055.cms', ...IN },
  { publisher: 'pv-magazine-india.com', url: 'https://www.pv-magazine-india.com/feed/', ...IN },
  { publisher: 'pv-magazine.com', url: 'https://www.pv-magazine.com/feed/', ...US },
  { publisher: 'cleantechnica.com', url: 'https://cleantechnica.com/feed/', ...US },
  { publisher: 'techcrunch.com', url: 'https://techcrunch.com/feed/', ...US },
];

const SNIPPET_CHARS = 700;
const FETCH_TIMEOUT_MS = 20_000;
const FEDERAL_REGISTER_PER_QUERY = 5;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(\w+);/g, (m, name: string) => ENTITIES[name] ?? m);
}

/** Plain text from an RSS field: unwraps CDATA, drops markup, decodes entities, collapses whitespace. */
export function plainText(raw: string): string {
  const unwrapped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decode(unwrapped.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export interface RssItem {
  title: string;
  link: string;
  description: string;
  published: string | null;
}

const tag = (block: string, name: string): string | null => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  return m ? m[1] : null;
};

/** Reads the items of an RSS 2.0 document. Items without a title or link are dropped. */
export function parseRssItems(xml: string): RssItem[] {
  const items: RssItem[] = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const block = m[0];
    const title = plainText(tag(block, 'title') ?? '');
    const link = plainText(tag(block, 'link') ?? '');
    if (!title || !link) continue;
    items.push({ title, link, description: plainText(tag(block, 'description') ?? ''), published: plainText(tag(block, 'pubDate') ?? '') || null });
  }
  return items;
}

const STOP_WORDS = new Set(['with', 'from', 'that', 'this', 'have', 'will', 'into', 'over', 'about', 'their', 'news', 'latest']);

/**
 * Whether an official item touches a search query: at least two distinct query words (four letters or more) appear in it.
 * This keeps routine notices (auction schedules, holiday lists) away from the paid model step.
 * shortcut: plain word overlap misses a notice that says the same thing in other words; upgrade to embedding similarity.
 */
export function matchesQuery(text: string, query: string): boolean {
  const words = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !STOP_WORDS.has(w)))];
  if (words.length === 0) return false;
  const haystack = text.toLowerCase();
  return words.filter((w) => haystack.includes(w)).length >= Math.min(2, words.length);
}

function parseDate(value: string | null, timezone: string): Date | null {
  if (!value) return null;
  // Some feeds omit the zone; their documentation says which one they use.
  const zoned = /(GMT|UTC|Z|[+-]\d{4})$/i.test(value) ? value : `${value} ${timezone}`;
  const date = new Date(zoned);
  return Number.isNaN(date.getTime()) ? null : date;
}

const RETRY_DELAY_MS = 500;

/** One retry for what is usually momentary (a network error, a timeout, a 5xx or 429); a 4xx such as a retired feed is final. */
async function fetchText(url: string, retry = true): Promise<string> {
  try {
    const response = await fetch(url, { headers: { 'user-agent': 'AmbitionGazette/1.0' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) throw Object.assign(new Error(`${url} answered ${response.status}`), { transient: response.status >= 500 || response.status === 429 });
    return await response.text();
  } catch (err) {
    const transient = (err as { transient?: boolean }).transient ?? true;
    if (!retry || !transient) throw err;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return fetchText(url, false);
  }
}

/** Items from the official feeds that match at least one query and fall inside the window. */
export function feedArticles(
  feed: RssFeed,
  items: RssItem[],
  queries: string[],
  days: number,
  now = new Date(),
): NewsArticle[] {
  const since = now.getTime() - days * 86_400_000;
  const articles: NewsArticle[] = [];
  for (const item of items) {
    const publishedAt = parseDate(item.published, feed.timezone);
    if (!publishedAt || publishedAt.getTime() < since) continue;
    const query = queries.find((q) => matchesQuery(`${item.title} ${item.description}`, q));
    if (!query) continue;
    articles.push({
      url: item.link,
      title: item.title,
      snippet: item.description.slice(0, SNIPPET_CHARS) || null,
      publisher: feed.publisher,
      publishedAt,
      language: 'en',
      country: feed.country,
      imageUrl: null,
      query,
    });
  }
  return articles;
}

interface FederalRegisterDoc {
  title?: string;
  html_url?: string;
  publication_date?: string;
  abstract?: string | null;
}

async function federalRegister(query: string, days: number): Promise<NewsArticle[]> {
  const url = new URL('https://www.federalregister.gov/api/v1/documents.json');
  url.searchParams.set('conditions[term]', query);
  url.searchParams.set('conditions[publication_date][gte]', new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10));
  url.searchParams.set('order', 'newest');
  url.searchParams.set('per_page', String(FEDERAL_REGISTER_PER_QUERY));
  for (const f of ['title', 'html_url', 'publication_date', 'abstract']) url.searchParams.append('fields[]', f);
  const body = JSON.parse(await fetchText(url.toString())) as { results?: FederalRegisterDoc[] };
  const articles: NewsArticle[] = [];
  for (const doc of body.results ?? []) {
    if (!doc.title || !doc.html_url || !doc.publication_date) continue;
    const text = `${doc.title} ${doc.abstract ?? ''}`;
    if (!matchesQuery(text, query)) continue;
    articles.push({
      url: doc.html_url,
      title: doc.title,
      snippet: doc.abstract ? plainText(doc.abstract).slice(0, SNIPPET_CHARS) : null,
      publisher: 'federalregister.gov',
      publishedAt: new Date(`${doc.publication_date}T00:00:00Z`),
      language: 'en',
      country: 'US',
      imageUrl: null,
      query,
    });
  }
  return articles;
}

/**
 * Articles for a set of queries from every feed and the Federal Register. One source failing never fails the run: it is logged and skipped.
 * Only when every feed failed is there nothing to work with, and that is an error (the network or all publishers are down), not an empty day.
 */
export async function searchFeeds(queries: string[], days: number): Promise<{ articles: NewsArticle[]; errors: string[] }> {
  const found = new Map<string, NewsArticle>();
  const failures: string[] = [];
  let feedFailures = 0;
  const add = (list: NewsArticle[]) => list.forEach((a) => found.has(a.url) || found.set(a.url, a));

  await Promise.all(
    RSS_FEEDS.map(async (feed) => {
      try {
        add(feedArticles(feed, parseRssItems(await fetchText(feed.url)), queries, days));
      } catch (err) {
        failures.push(String(err));
        feedFailures++;
        log.warn('feed failed', { feed: feed.url, err });
      }
    }),
  );
  if (feedFailures === RSS_FEEDS.length) throw errors.source(`Every feed failed: ${failures.slice(0, 3).join(' | ')}`);
  for (const query of queries) {
    try {
      add(await federalRegister(query, days));
    } catch (err) {
      failures.push(String(err));
      log.warn('federal register search failed', { query, err });
    }
  }
  log.info('feeds merged', { found: found.size, failed: failures.length });
  return { articles: [...found.values()], errors: failures };
}
