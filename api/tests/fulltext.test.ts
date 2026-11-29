process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractMainText, fetchFullText, FullTextError, isPrivateAddress, MIN_WORDS, withFullText, type FullText } from '../src/lib/fulltext';
import type { NewsArticle } from '../src/lib/news';

const para = (n: number) => `Paragraph ${n}: the regulator confirmed the new rule applies from 1 April and sets a fee of 2.5 percent on large merchants.`;
const page = (body: string, head = '<title>Rule confirmed - Example News</title>') => `<html><head>${head}</head><body>${body}</body></html>`;

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'not-an-ip'])('%s is private or unusable', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });
  it.each(['8.8.8.8', '93.184.216.34', '172.15.0.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('%s is public', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('fetchFullText refuses hostile URLs before any request is made', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    'file:///etc/passwd', 'ftp://example.com/x', 'http://127.0.0.1/admin', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/',
    'http://localhost/', 'http://user:pw@8.8.8.8/', 'http://8.8.8.8:8080/', 'not a url',
  ])('%s', async (url) => {
    const spy = vi.spyOn(globalThis, 'fetch');
    await expect(fetchFullText(url)).rejects.toMatchObject({ reason: expect.stringMatching(/blocked|network/) });
    expect(spy).not.toHaveBeenCalled();
  });

  it('re-checks every redirect: a public URL that redirects to a private address is refused', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/secret' } }));
    await expect(fetchFullText('http://93.184.216.34/start')).rejects.toMatchObject({ reason: 'blocked' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('refuses a non-HTML response, a page that is too small, and a too-short article', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } }));
    await expect(fetchFullText('http://93.184.216.34/a.pdf')).rejects.toMatchObject({ reason: 'type' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(page('<p>Sign in to read the full story and subscribe today for more.</p>'), { status: 200, headers: { 'content-type': 'text/html' } }));
    await expect(fetchFullText('http://93.184.216.34/paywall')).rejects.toMatchObject({ reason: 'too_short' });
  });

  it('reads a normal article', async () => {
    const body = `<article>${Array.from({ length: 12 }, (_, i) => `<p>${para(i)}</p>`).join('')}</article>`;
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(page(body), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }));
    const r = await fetchFullText('http://93.184.216.34/story');
    expect(r.words).toBeGreaterThanOrEqual(MIN_WORDS);
    expect(r.title).toBe('Rule confirmed - Example News');
    expect(r.hash).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('extractMainText', () => {
  it('keeps the article paragraphs and drops navigation, scripts, ads, cookie and subscribe boilerplate', () => {
    const html = page(`
      <nav><p>Home | Markets | Opinion | Sign in to your account today please</p></nav>
      <script>var x = "<p>script text that is long enough to look like a paragraph of real content</p>";</script>
      <article>
        <p>${para(1)}</p>
        <p>Advertisement: buy the thing that is advertised on this long line of ad copy right now</p>
        <p>We use cookies to improve your experience on this site, accept all to continue reading.</p>
        <p>${para(2)}</p><p>${para(2)}</p>
        <p>Short.</p>
      </article>
      <footer><p>All rights reserved. This footer paragraph is long enough to pass the length filter.</p></footer>`);
    const { text } = extractMainText(html);
    expect(text.split('\n\n')).toEqual([para(1), para(2)]); // ads, cookies, nav, footer, script, the duplicate and the stub are gone
  });

  it('prefers the largest <article>, falls back to the whole body, and decodes entities', () => {
    const noArticle = extractMainText(page(`<div><p>Fees rise 2&nbsp;percent &amp; rules tighten for every merchant who processes more than ten lakh in a month.</p></div>`));
    expect(noArticle.text).toBe('Fees rise 2 percent & rules tighten for every merchant who processes more than ten lakh in a month.');
    const two = extractMainText(page(`<article><p>${para(7)}</p></article><article><p>${para(8)}</p><p>${para(9)}</p></article>`));
    expect(two.text).toContain(para(8));
    expect(two.text).not.toContain(para(7));
  });

  it('uses the JSON-LD articleBody when the page builds its text in the browser', () => {
    const body = Array.from({ length: 10 }, (_, i) => para(i)).join(' ');
    const html = page('<div id="app"></div>', `<title>T</title><script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'NewsArticle', articleBody: body }] })}</script>`);
    expect(extractMainText(html).text.split(/\s+/).length).toBeGreaterThanOrEqual(MIN_WORDS);
  });

  it('survives malformed JSON-LD and prefers og:title', () => {
    const html = page(`<p>${para(1)}</p>`, '<meta property="og:title" content="The og title"><title>Other</title><script type="application/ld+json">{not json</script>');
    const r = extractMainText(html);
    expect(r.title).toBe('The og title');
    expect(r.text).toBe(para(1));
  });
});

describe('withFullText', () => {
  const article = (n: number): NewsArticle => ({ url: `https://example.com/${n}`, title: `Title ${n}`, snippet: 'feed description', publisher: 'example.com', publishedAt: new Date(), language: 'en', country: 'IN', imageUrl: null, query: 'q' });
  const full = (url: string): FullText => ({ url, finalUrl: url, title: null, text: 'x'.repeat(5000), words: 800, hash: 'h', fetchedAt: '' });

  it('replaces the feed description with the real opening, adds more text, and keeps the feed description when a page cannot be read', async () => {
    const out = await withFullText([article(1), article(2)], async (url) => { if (url.endsWith('/2')) throw new FullTextError('http', 'blocked'); return full(url); });
    expect(out).toMatchObject({ read: 1, failed: 1 });
    expect(out.articles[0].snippet).toHaveLength(700);
    expect(out.articles[0].text).toHaveLength(3000);
    expect(out.articles[1]).toMatchObject({ snippet: 'feed description' });
    expect(out.articles[1].text).toBeUndefined();
  });

  it('reads at most 40 pages per run, four at a time, and leaves the rest untouched', async () => {
    let active = 0;
    let peak = 0;
    const read = vi.fn(async (url: string) => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 2)); active--; return full(url); });
    const out = await withFullText(Array.from({ length: 55 }, (_, i) => article(i)), read);
    expect(read).toHaveBeenCalledTimes(40);
    expect(peak).toBeLessThanOrEqual(4);
    expect(out.articles).toHaveLength(55);
    expect(out.articles[54].snippet).toBe('feed description');
  });

  it('never throws, even when every page fails', async () => {
    const out = await withFullText([article(1), article(2)], async () => { throw new Error('boom'); });
    expect(out).toMatchObject({ read: 0, failed: 2 });
  });
});
