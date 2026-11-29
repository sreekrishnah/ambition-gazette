import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import { plainText } from './feeds';
import type { NewsArticle } from './news';

/**
 * Full article text from a public URL, with no news API: fetch the page, keep the paragraphs of the main content, drop everything else.
 * The URL can come from a feed or from a user, so it is treated as hostile: only http(s) on ports 80/443, every address the name resolves to
 * must be public, redirects are followed by hand and re-checked, and the body is capped in size and time.
 *
 * shortcut: a regex extractor, not a real readability engine. It handles ordinary article pages; it will miss text inside scripts or unusual
 * markup, and a pages that renders in the browser only yields nothing. Upgrade to a readability library if the spike's success rate is too low.
 * shortcut: the name is resolved here and again by fetch, so a DNS-rebinding attacker could swap the address between the two; pin the address if this
 * ever runs in a multi-tenant host.
 */

const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 15_000;
const MAX_TEXT_CHARS = 20_000;
/** Below this many words a page is a stub, a paywall or a block page, not an article. */
export const MIN_WORDS = 120;

export interface FullText {
  url: string;
  finalUrl: string;
  title: string | null;
  text: string;
  words: number;
  /** SHA-1 of the text, so a copy of the article can be recognised without storing it. */
  hash: string;
  fetchedAt: string;
}

export class FullTextError extends Error {
  constructor(readonly reason: 'blocked' | 'http' | 'type' | 'too_large' | 'too_short' | 'network', message: string) {
    super(message);
  }
}

/** True for loopback, private, link-local, carrier-grade NAT, multicast and unspecified addresses (v4 and v6, including v4-mapped v6). */
export function isPrivateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
  }
  return true; // not an address we understand: refuse
}

async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new FullTextError('blocked', 'Not a valid URL.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FullTextError('blocked', 'Only http and https URLs are allowed.');
  if (url.username || url.password) throw new FullTextError('blocked', 'URLs with credentials are not allowed.');
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (port !== '80' && port !== '443') throw new FullTextError('blocked', 'Only ports 80 and 443 are allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => { throw new FullTextError('network', 'Could not resolve the host.'); })).map((a) => a.address);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new FullTextError('blocked', 'That address is not public.');
  return url;
}

async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) { await reader.cancel(); throw new FullTextError('too_large', 'The page is too large.'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchHtml(raw: string): Promise<{ html: string; finalUrl: string }> {
  let current = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicUrl(current);
    let response: Response;
    try {
      response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': 'AmbitionGazette/1.0 (research reader)', accept: 'text/html,application/xhtml+xml' } });
    } catch {
      throw new FullTextError('network', 'The page could not be fetched.');
    }
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) { current = new URL(response.headers.get('location')!, url).toString(); continue; }
    if (!response.ok) throw new FullTextError('http', `The site answered ${response.status}.`);
    if (!/html|xml/i.test(response.headers.get('content-type') ?? '')) throw new FullTextError('type', 'The page is not HTML.');
    return { html: await readCapped(response), finalUrl: url.toString() };
  }
  throw new FullTextError('network', 'Too many redirects.');
}

const BOILERPLATE = /^(advertisement|sponsored|subscribe|sign up|sign in|log in|follow us|share this|read more|also read|related:|click here|all rights reserved|copyright|©|cookie|we use cookies|accept all|newsletter)/i;

const strip = (html: string, tags: string[]): string => tags.reduce((h, t) => h.replace(new RegExp(`<${t}[\\s>][\\s\\S]*?</${t}>`, 'gi'), ' '), html);
const largest = (html: string, tag: string): string | null => {
  const blocks = [...html.matchAll(new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`, 'gi'))].map((m) => m[0]);
  return blocks.length ? blocks.reduce((a, b) => (b.length > a.length ? b : a)) : null;
};

/** The article body some publishers embed as structured data (schema.org NewsArticle.articleBody), which survives pages that build their text in the browser. */
function jsonLdBody(html: string): string {
  let best = '';
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const stack: unknown[] = [JSON.parse(m[1])];
      while (stack.length) {
        const node = stack.pop();
        if (Array.isArray(node)) stack.push(...node);
        else if (node && typeof node === 'object') {
          const body = (node as Record<string, unknown>).articleBody;
          if (typeof body === 'string' && body.length > best.length) best = body;
          stack.push(...Object.values(node as Record<string, unknown>).filter((v) => v && typeof v === 'object'));
        }
      }
    } catch { /* not valid JSON: ignore this block */ }
  }
  return plainText(best);
}

/** The title and paragraphs of the main content of an HTML page. Pure, so it is testable without a network. */
export function extractMainText(html: string): { title: string | null; text: string } {
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html) ?? /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(html);
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = plainText(og?.[1] ?? titleTag?.[1] ?? '') || null;
  const cleaned = strip(html.replace(/<!--[\s\S]*?-->/g, ' '), ['script', 'style', 'noscript', 'svg', 'iframe', 'form', 'nav', 'header', 'footer', 'aside', 'figure']);
  const scope = largest(cleaned, 'article') ?? largest(cleaned, 'main') ?? cleaned;
  const paragraphs: string[] = [];
  for (const m of scope.matchAll(/<p[\s>][\s\S]*?<\/p>/gi)) {
    const p = plainText(m[0]);
    if (p.length >= 40 && !BOILERPLATE.test(p) && p !== paragraphs[paragraphs.length - 1]) paragraphs.push(p);
  }
  const fromParagraphs = paragraphs.join('\n\n');
  const fromJsonLd = jsonLdBody(html);
  return { title, text: (fromJsonLd.length > fromParagraphs.length ? fromJsonLd : fromParagraphs).slice(0, MAX_TEXT_CHARS) };
}

/** Fetches a public page and returns its main text. Throws FullTextError (with a reason) when there is nothing usable. */
export async function fetchFullText(url: string): Promise<FullText> {
  const { html, finalUrl } = await fetchHtml(url);
  const { title, text } = extractMainText(html);
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < MIN_WORDS) throw new FullTextError('too_short', `Only ${words} words of text were found; the page may be paywalled, blocked or rendered in the browser.`);
  return { url, finalUrl, title, text, words, hash: crypto.createHash('sha1').update(text).digest('hex'), fetchedAt: new Date().toISOString() };
}

const SNIPPET_CHARS = 700;
const TEXT_CHARS = 3_000;
/** Pages read per run: each is a network fetch, so a busy day cannot make a run last forever. The rest keep their feed description. */
const MAX_PER_RUN = 40;
const CONCURRENCY = 4;

/**
 * Gives each article the opening of its real text (`snippet`, 700 characters) and more of it for the model (`text`, 3000), read from its own page.
 * A page that cannot be read (blocked, paywalled, not HTML, too short) keeps the feed's description and never fails the run.
 */
export async function withFullText(
  articles: NewsArticle[],
  read: (url: string) => Promise<FullText> = fetchFullText,
): Promise<{ articles: NewsArticle[]; read: number; failed: number }> {
  const out = [...articles];
  const todo = out.slice(0, MAX_PER_RUN).map((_, i) => i);
  let ok = 0;
  let failed = 0;
  const worker = async (): Promise<void> => {
    for (let i = todo.shift(); i !== undefined; i = todo.shift()) {
      try {
        const page = await read(out[i].url);
        out[i] = { ...out[i], snippet: page.text.slice(0, SNIPPET_CHARS), text: page.text.slice(0, TEXT_CHARS) };
        ok++;
      } catch {
        failed++; // keeps the feed description; the reason (blocked, paywall, not HTML) is not needed to carry on
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return { articles: out, read: ok, failed };
}
