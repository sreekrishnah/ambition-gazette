export interface SourceRef {
  publisher: string | null;
  title: string | null;
}

const SAME_STORY_SIMILARITY = 0.7;

// Drops a trailing " - Publisher" or " | Publisher" tag that aggregators add, then reduces the headline to its words.
function words(title: string | null): Set<string> {
  const base = (title ?? '').replace(/\s+[-|–—]\s+[^-|–—]{2,40}$/, '').toLowerCase();
  return new Set(base.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1));
}

function similar(a: Set<string>, b: Set<string>): boolean {
  if (a.size < 4 || b.size < 4) return false;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  return shared / (a.size + b.size - shared) >= SAME_STORY_SIMILARITY;
}

/**
 * How many independent origins reported something. Two sources count once when they are the same publisher or carry
 * a near-identical headline, which is what a wire story reprinted by many outlets looks like.
 * shortcut: a reprint under a rewritten headline still counts as separate; upgrade to comparing article text if that matters.
 */
export function independentSourceCount(sources: SourceRef[]): number {
  const items = sources
    .filter((s) => s.publisher)
    .map((s) => ({ publisher: s.publisher!.toLowerCase(), words: words(s.title) }));
  const root = items.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      if (items[i].publisher === items[j].publisher || similar(items[i].words, items[j].words)) root[find(j)] = find(i);
    }
  }
  return new Set(items.map((_, i) => find(i))).size;
}
