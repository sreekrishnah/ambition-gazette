import { createLogger } from './logger';
import type { NewsArticle } from './news';

const log = createLogger('gdelt');

/**
 * GDELT DOC 2.0: a free, keyless index of news articles from thousands of publishers, searchable back about three months.
 * It returns metadata only (url, title, domain, language, country, the time GDELT first saw the article), so the real text
 * still comes from the publisher's own page (fulltext.ts). It is how history before our own feeds started is filled in.
 * Limits we respect: one request per 5 seconds, at most 250 records per request.
 * `publishedAt` is GDELT's `seendate`: when it first saw the article, normally within hours of publication, not the publisher's own stamp.
 */
const ENDPOINT = 'https://api.gdeltproject.org/api/v2/doc/doc';
const MIN_GAP_MS = 5_500;
const RATE_LIMIT_RETRIES = 3;
const MAX_RECORDS = 250;
const MAX_TERMS = 4;
const FETCH_TIMEOUT_MS = 30_000;

interface GdeltRecord {
  url?: string;
  title?: string;
  seendate?: string;
  domain?: string;
  language?: string;
  sourcecountry?: string;
  socialimage?: string;
}

/** "20261108T093000Z" to a Date, or null when it is not in GDELT's format. */
export function parseGdeltDate(value: string | undefined): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value ?? '');
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  // Date.UTC rolls an impossible month or day over into the next one, so check the date round-trips.
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

const toGdeltTime = (d: Date): string => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);

/**
 * Our search concept as a GDELT query: its first few words of four letters or more (GDELT ANDs them), English only.
 * Returns null when no usable word remains, so a query is never sent empty.
 */
export function gdeltQuery(concept: string): string | null {
  const words = [...new Set(concept.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4))].slice(0, MAX_TERMS);
  return words.length === 0 ? null : `${words.join(' ')} sourcelang:english`;
}

/** The articles in a GDELT response. Records without an https URL, a title or a readable date are dropped, never guessed. */
export function gdeltArticles(body: { articles?: GdeltRecord[] }, query: string): NewsArticle[] {
  const out: NewsArticle[] = [];
  for (const r of body.articles ?? []) {
    const publishedAt = parseGdeltDate(r.seendate);
    if (!r.url?.startsWith('https://') || !r.title?.trim() || !r.domain || !publishedAt) continue;
    out.push({
      url: r.url,
      title: r.title.trim(),
      snippet: null,
      publisher: r.domain.replace(/^www\./, ''),
      publishedAt,
      language: 'en',
      country: null,
      imageUrl: r.socialimage || null,
      query,
    });
  }
  return out;
}

export interface GdeltDeps {
  fetchText: (url: string) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
}

const defaultDeps: GdeltDeps = {
  fetchText: async (url) => {
    const response = await fetch(url, { headers: { 'user-agent': 'AmbitionGazette/1.0' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    // 429 is a rate limit like the plain-text notice: report it as that, so request() waits and retries.
    if (response.status === 429) return 'Please limit requests to one every 5 seconds';
    if (!response.ok) throw new Error(`gdelt answered ${response.status}`);
    return response.text();
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** One GDELT request. A rate-limit reply (plain text, not JSON) is waited out and retried; any other plain-text reply is GDELT's error message. */
async function request(url: string, deps: GdeltDeps): Promise<{ articles?: GdeltRecord[] }> {
  for (let attempt = 0; ; attempt++) {
    const text = (await deps.fetchText(url)).trim();
    if (text.startsWith('{')) return JSON.parse(text) as { articles?: GdeltRecord[] };
    if (text === '') return {};
    // A reply may be the rate-limit notice, GDELT's own error, or both; only a notice on its own is worth retrying.
    const message = text.split('\n').map((l) => l.trim()).filter((l) => l && !/^Please limit requests/i.test(l)).pop();
    if (!message && attempt < RATE_LIMIT_RETRIES) {
      await deps.sleep(MIN_GAP_MS * (attempt + 1));
      continue;
    }
    throw new Error(`gdelt: ${message ?? 'rate limited'}`);
  }
}

/**
 * Real, dated articles for the queries between two instants. Requests run one at a time, 5.5 s apart. One failing query is logged and skipped,
 * never fatal: the daily run still has its feeds.
 */
export async function searchGdelt(
  concepts: string[],
  from: Date,
  to: Date,
  deps: GdeltDeps = defaultDeps,
): Promise<{ articles: NewsArticle[]; errors: string[] }> {
  const found = new Map<string, NewsArticle>();
  const errors: string[] = [];
  let first = true;
  for (const concept of concepts) {
    const q = gdeltQuery(concept);
    if (!q) continue;
    if (!first) await deps.sleep(MIN_GAP_MS);
    first = false;
    const url = new URL(ENDPOINT);
    url.searchParams.set('query', q);
    url.searchParams.set('mode', 'artlist');
    url.searchParams.set('format', 'json');
    url.searchParams.set('sort', 'datedesc');
    url.searchParams.set('maxrecords', String(MAX_RECORDS));
    url.searchParams.set('startdatetime', toGdeltTime(from));
    url.searchParams.set('enddatetime', toGdeltTime(to));
    try {
      for (const a of gdeltArticles(await request(url.toString(), deps), concept)) found.has(a.url) || found.set(a.url, a);
    } catch (err) {
      errors.push(String(err));
      log.warn('gdelt query failed', { concept, err });
    }
  }
  log.info('gdelt merged', { found: found.size, failed: errors.length });
  return { articles: [...found.values()], errors };
}
