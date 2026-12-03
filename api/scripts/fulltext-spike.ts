/**
 * Spike: how many of the stored article URLs give usable full text with no news API? Reads the URLs from the committed store (scratch copy),
 * fetches each, prints a table and the failure reasons. Needs network only.
 *   npm run graph:fulltext
 */
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { fetchFullText, FullTextError } from '../src/lib/fulltext';

useScratchCopy();
const relate = getRelate();
const urls = [...new Set(relate.query<{ u: string }>('MATCH (:Development)-[:CITED_BY]->(s:Source) RETURN s.url AS u').map((r) => r.u))];
closeRelate();

async function main() {
  const reasons: Record<string, number> = {};
  const words: number[] = [];
  const host = (u: string) => new URL(u).hostname.replace(/^www\./, '');
  for (const [i, url] of urls.entries()) {
    try {
      const t = await fetchFullText(url);
      words.push(t.words);
      console.log(`${String(i + 1).padStart(2)} OK    ${String(t.words).padStart(5)} words  ${host(url)}`);
    } catch (err) {
      const reason = err instanceof FullTextError ? err.reason : 'error';
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      console.log(`${String(i + 1).padStart(2)} FAIL  ${reason.padEnd(9)} ${host(url)}  ${err instanceof Error ? err.message.slice(0, 70) : ''}`);
    }
  }
  words.sort((a, b) => a - b);
  console.log(`\n${words.length}/${urls.length} usable (>= 120 words). median ${words[Math.floor(words.length / 2)] ?? 0} words. failures: ${JSON.stringify(reasons)}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
