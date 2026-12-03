import crypto from 'crypto';
import { injectionSignals, logBlocked, sanitizeUntrusted } from '../ai/guard';
import { StoryCandidate, extractDevelopment, resolveStory } from '../ai/tasks';
import { AppError } from '../lib/errors';
import { embedText, embedTexts } from '../lib/gemini';
import { NewsArticle } from '../lib/news';
import { canonicalUrl, spreadByPublisher, titleKey } from '../lib/ingestPrep';
import { createLogger } from '../lib/logger';
import { env } from '../config/env';
import { corpus } from './corpus';

const log = createLogger('ingest');

// Long enough that a follow-up weeks later still joins its original story instead of starting a new one.
const STORY_LOOKBACK_DAYS = 180;
const STORY_CANDIDATES = 5;
// A development this similar (document vs document) to one already recorded is the same event, reported again.
const SAME_EVENT_SIMILARITY = 0.9;
const MIN_TITLE_LENGTH = 15;
const MAX_CONSECUTIVE_PROVIDER_FAILURES = 3;

export interface IngestStats {
  received: number;
  alreadyKnown: number;
  rejected: number;
  /** Left for the next run because this run reached INGEST_MAX_ARTICLES. */
  deferred: number;
  newStories: number;
  newDevelopments: number;
  corroborations: number;
  noChange: number;
  failed: number;
}

export const emptyStats = (): IngestStats => ({
  received: 0,
  alreadyKnown: 0,
  rejected: 0,
  deferred: 0,
  newStories: 0,
  newDevelopments: 0,
  corroborations: 0,
  noChange: 0,
  failed: 0,
});

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

const shortHash = (text: string): string => crypto.createHash('sha1').update(text).digest('hex').slice(0, 10);

function acceptable(article: NewsArticle): boolean {
  return article.title.length >= MIN_TITLE_LENGTH && article.publishedAt.getTime() <= Date.now() + 60 * 60 * 1000;
}

// Articles are written by strangers and later become part of model prompts. One that tries to give the model
// orders is dropped, and the rest are stored in a cleaned form so nothing downstream handles raw text.
function screened(article: NewsArticle): NewsArticle | null {
  const signals = injectionSignals(`${article.title} ${article.snippet ?? ''} ${article.text ?? ''}`);
  if (signals.length > 0) {
    logBlocked('article', signals);
    return null;
  }
  return {
    ...article,
    title: sanitizeUntrusted(article.title, 300),
    snippet: article.snippet ? sanitizeUntrusted(article.snippet, 700) : null,
    text: article.text ? sanitizeUntrusted(article.text, 3000) : null,
    publisher: sanitizeUntrusted(article.publisher, 80),
  };
}

function findCandidates(vector: number[]): StoryCandidate[] {
  const since = new Date(Date.now() - STORY_LOOKBACK_DAYS * 86_400_000);
  return corpus.matchStories(vector, STORY_CANDIDATES, since);
}

// The original development is always kept so a long story never loses how it started.
function loadHistory(storyId: string) {
  const recent = corpus.developmentsOfStory(storyId, { newestFirst: true, limit: 4 }).reverse();
  const origin = corpus.developmentsOfStory(storyId, { limit: 1 })[0];
  return origin && !recent.some((r) => r.id === origin.id) ? [origin, ...recent] : recent;
}

type Outcome = 'story' | 'development' | 'corroboration' | 'no_change';

async function processArticle(article: NewsArticle, vector: number[], stats: IngestStats): Promise<Outcome> {
  const candidates = findCandidates(vector);
  const resolved = await resolveStory({ title: article.title, snippet: article.snippet, publisher: article.publisher }, candidates);

  // The model may only pick a story it was shown; anything else is treated as a new story.
  const matched = resolved.relationship === 'same_story' ? candidates.find((c) => c.id === resolved.story_id) : undefined;
  let storyId: string;
  let storyTitle: string;
  let storySummary: string | null;
  let isNewStory = false;
  if (matched) {
    storyId = matched.id;
    storyTitle = matched.title;
    storySummary = matched.summary;
  } else {
    const story = corpus.createStory({
      canonicalKey: `${slug(resolved.title)}-${shortHash(resolved.title + article.url)}`,
      title: resolved.title,
      summary: resolved.summary,
      category: resolved.category,
      geography: resolved.geography,
      entities: resolved.entities,
      firstSeenAt: article.publishedAt.toISOString(),
      embedding: await embedText(`${resolved.title}. ${resolved.summary}`, 'document'),
    });
    storyId = story.id;
    storyTitle = story.title;
    storySummary = story.summary;
    isNewStory = true;
    stats.newStories += 1;
  }

  const history = isNewStory ? [] : loadHistory(storyId);
  const extraction = await extractDevelopment({
    storyTitle,
    storySummary,
    history: history.map((h) => ({ occurredAt: h.occurredAt, headline: h.headline, newState: h.newState ?? '' })),
    articles: [
      {
        url: article.url,
        title: article.title,
        snippet: article.snippet,
        text: article.text ?? null,
        publisher: article.publisher,
        publishedAt: article.publishedAt.toISOString(),
      },
    ],
  });

  if (!extraction.is_meaningful_change && !isNewStory) {
    corpus.attachSource(storyId, null, article);
    return 'no_change';
  }

  const developmentVector = await embedText(`${extraction.headline}. ${extraction.what_changed}`, 'document');

  if (!isNewStory) {
    const similar = corpus.closestDevelopment(developmentVector, storyId);
    if (similar && similar.similarity >= SAME_EVENT_SIMILARITY) {
      corpus.attachSource(storyId, similar.id, article);
      return 'corroboration';
    }
  }

  const continuity = isNewStory ? 'new' : extraction.continuity === 'new' ? 'updated' : extraction.continuity;
  const developmentId = corpus.addDevelopment({
    storyId,
    canonicalEventKey: `${slug(storyTitle)}-${shortHash(extraction.headline + article.url)}`,
    headline: extraction.headline,
    summary: extraction.summary,
    developmentType: continuity.toUpperCase(),
    continuity,
    occurredAt: article.publishedAt.toISOString(),
    worldSignificance: extraction.world_significance,
    significanceReason: extraction.significance_reason,
    whatChanged: extraction.what_changed,
    previousState: extraction.previous_state,
    newState: extraction.new_state,
    embedding: developmentVector,
  });
  corpus.attachSource(storyId, developmentId, article);

  // The story now describes its latest state, so later articles are matched against what is current.
  corpus.touchStory(storyId, {
    summary: extraction.new_state,
    lastUpdatedAt: article.publishedAt.toISOString(),
    embedding: await embedText(`${storyTitle}. ${extraction.new_state}`, 'document'),
  });
  return isNewStory ? 'story' : 'development';
}

/**
 * Normalises articles, drops ones already stored, and turns the rest into stories and developments in the Relate graph.
 * Articles are processed oldest first so each one sees the history the earlier ones created.
 * Aborts only when the AI provider keeps failing, so a broken dependency never looks like "no news".
 */
export async function ingestArticles(raw: NewsArticle[], onProgress?: (done: number, total: number) => void): Promise<IngestStats> {
  const stats = emptyStats();
  stats.received = raw.length;

  // One address and one headline per publisher: tracking links and the same story from two feeds count once.
  const unique = new Map<string, NewsArticle>();
  const titles = new Set<string>();
  for (const candidate of raw) {
    const url = canonicalUrl(candidate.url);
    const screenedArticle = url && acceptable(candidate) ? screened(candidate) : null;
    if (!url || !screenedArticle) {
      stats.rejected += 1;
      continue;
    }
    const article = { ...screenedArticle, url };
    if (unique.has(url) || titles.has(titleKey(article))) continue;
    titles.add(titleKey(article));
    unique.set(url, article);
  }
  if (unique.size === 0) return stats;

  const knownUrls = corpus.knownUrls([...unique.keys()]);
  stats.alreadyKnown = knownUrls.size;
  // Model calls are the cost: take at most INGEST_MAX_ARTICLES per run, spread across publishers; the rest are seen again next run.
  const { chosen, deferred } = spreadByPublisher([...unique.values()].filter((a) => !knownUrls.has(a.url)), env.INGEST_MAX_ARTICLES);
  stats.deferred = deferred;
  const fresh = chosen.sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  if (fresh.length === 0) return stats;

  const vectors = await embedTexts(fresh.map((a) => a.title), 'query');
  let consecutiveProviderFailures = 0;

  for (let i = 0; i < fresh.length; i += 1) {
    const article = fresh[i];
    onProgress?.(i, fresh.length);
    try {
      corpus.addSource(article);
      const outcome = await processArticle(article, vectors[i], stats);
      consecutiveProviderFailures = 0;
      if (outcome === 'story' || outcome === 'development') stats.newDevelopments += 1;
      else if (outcome === 'corroboration') stats.corroborations += 1;
      else stats.noChange += 1;
    } catch (err) {
      stats.failed += 1;
      log.error('article ingestion failed', { url: article.url, err });
      // Without its development the article would be skipped forever as "known"; remove it so it is retried.
      corpus.removeSource(article.url);
      const providerDown = err instanceof AppError && (err.code === 'MODEL_UNAVAILABLE' || err.code === 'EMBEDDING_UNAVAILABLE');
      consecutiveProviderFailures = providerDown ? consecutiveProviderFailures + 1 : 0;
      if (consecutiveProviderFailures >= MAX_CONSECUTIVE_PROVIDER_FAILURES) throw err;
    }
  }
  log.info('ingest complete', { ...stats });
  return stats;
}
