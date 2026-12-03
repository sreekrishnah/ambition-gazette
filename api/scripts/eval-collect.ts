// Collects REAL recent articles for the eval ambitions so a person can label them. It labels nothing itself: a model
// grading its own output would make the accuracy number meaningless.
// Usage: npm run eval:collect [-- --days 14] [-- --out eval/candidates.json]
// Then open the output, set "expect" on each case you can judge (see eval/README.md), and run:
//   npm run eval:assumptions -- --file eval/candidates.json
import '../src/config/env';
import { readFileSync, writeFileSync } from 'node:fs';
import { searchFeeds } from '../src/lib/feeds';
import { withFullText } from '../src/lib/fulltext';
import type { NewsArticle } from '../src/lib/news';

interface Ambition {
  title: string;
  queries: string[];
}

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

async function main(): Promise<void> {
  const source = JSON.parse(readFileSync('eval/assumption-cases.json', 'utf8')) as { ambitions: Record<string, Ambition> & Record<string, unknown> };
  const days = Number(arg('days', '14'));
  const seen = new Set<string>();
  const cases: unknown[] = [];

  for (const [key, ambition] of Object.entries(source.ambitions)) {
    const found: NewsArticle[] = [];
    try {
      found.push(...(await withFullText((await searchFeeds(ambition.queries, days)).articles)).articles);
    } catch (err) {
      console.log(`feeds failed for ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
    for (const a of found) {
      if (seen.has(a.url)) continue;
      seen.add(a.url);
      cases.push({
        id: `r${String(cases.length + 1).padStart(3, '0')}`,
        ambition: key,
        tag: 'real',
        source: { url: a.url, publisher: a.publisher },
        development: { headline: a.title, whatChanged: (a.text ?? a.snippet ?? a.title).slice(0, 1500), continuity: null, occurredAt: a.publishedAt.toISOString().slice(0, 10) },
        split: null,
        expect: null,
      });
    }
    console.log(`${key}: ${found.length} articles found`);
  }
  // Ambitions are copied so the output is self-contained and the eval runner can read it directly.
  writeFileSync(arg('out', 'eval/candidates.json'), JSON.stringify({ note: 'UNLABELLED real articles. Set expect and split on each case you can judge.', ambitions: source.ambitions, cases }, null, 2) + '\n');
  console.log(`Wrote ${cases.length} unlabelled cases. Label them, then run the eval on the file.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
