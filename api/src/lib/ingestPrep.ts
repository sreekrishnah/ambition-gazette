import type { NewsArticle } from './news';

/** Query parameters that only say who sent the reader, never which article it is. */
const TRACKING = /^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref|ref_src|cmpid|ocid|taid|spm|source|share)$/i;

/**
 * One address per article: https, lower-case host without "www.", no fragment, no tracking parameters, sorted remaining parameters,
 * no trailing slash. Returns null for anything that is not an http(s) address.
 */
export function canonicalUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.protocol = 'https:';
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  if (url.port === '443' || url.port === '80') url.port = '';
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}${url.search}`;
}

/** The same headline from the same publisher, whatever its address or punctuation: one story told twice, not two. */
export const titleKey = (article: Pick<NewsArticle, 'title' | 'publisher'>): string =>
  `${article.publisher.toLowerCase()}|${article.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;

/**
 * At most `max` articles, newest first inside each publisher, taken one publisher at a time in turn, so one chatty feed cannot use the
 * whole budget. The rest are not stored, so the next run sees them again while they are still inside the look-back window.
 */
export function spreadByPublisher(articles: NewsArticle[], max: number): { chosen: NewsArticle[]; deferred: number } {
  if (articles.length <= max) return { chosen: articles, deferred: 0 };
  const queues = new Map<string, NewsArticle[]>();
  for (const a of [...articles].sort((x, y) => y.publishedAt.getTime() - x.publishedAt.getTime())) {
    const queue = queues.get(a.publisher);
    if (queue) queue.push(a);
    else queues.set(a.publisher, [a]);
  }
  const chosen: NewsArticle[] = [];
  while (chosen.length < max) {
    for (const queue of queues.values()) {
      const next = queue.shift();
      if (next && chosen.length < max) chosen.push(next);
    }
  }
  return { chosen, deferred: articles.length - chosen.length };
}
