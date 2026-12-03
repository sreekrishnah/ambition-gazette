import { Continuity, isContinuity } from '../domain/types';
import { errors } from '../lib/errors';
import { createLogger } from '../lib/logger';
import { refreshBriefing } from './briefing';
import { StoryRecord, corpus } from './corpus';
import { matchAmbitions } from './graphRetrieval';
import { tracking } from './tracking';
import { getRelate } from '../lib/relate';

const log = createLogger('stories');

// Below this query-vs-document similarity a story is not linked to any ambition on tracking.
const AMBITION_LINK_MIN = 0.55;

export interface TimelineDevelopment {
  id: string;
  dayNumber: number;
  headline: string;
  summary: string | null;
  whatChanged: string;
  previousState: string | null;
  newState: string | null;
  continuity: Continuity | null;
  occurredAt: string;
  worldSignificance: number | null;
  evidenceStrength: string | null;
  sources: Array<{ name: string; url: string; title: string | null }>;
}

export function getStory(storyId: string): StoryRecord {
  const story = corpus.story(storyId);
  if (!story) throw errors.notFound('Story');
  return story;
}

export async function getTimeline(userId: string, storyId: string) {
  const story = getStory(storyId);
  const rows = corpus.developmentsOfStory(storyId);
  const sources = corpus.sourcesOfStory(storyId);

  const developments: TimelineDevelopment[] = rows.map((d, index) => ({
    id: d.id,
    dayNumber: index + 1,
    headline: d.headline,
    summary: d.summary,
    whatChanged: d.whatChanged,
    previousState: d.previousState,
    newState: d.newState,
    continuity: isContinuity(d.continuity) ? d.continuity : null,
    occurredAt: d.occurredAt,
    worldSignificance: d.worldSignificance,
    evidenceStrength: d.evidenceStrength,
    sources: sources
      .filter((s) => s.developmentId === d.id)
      .map((s) => ({ name: s.publisher ?? 'Source', url: s.url, title: s.title })),
  }));

  const tracked = tracking.get(userId, storyId);
  let changeSinceLastSeen: { since: string | null; developments: TimelineDevelopment[] } | null = null;
  if (tracked) {
    const lastSeen = rows.find((d) => d.id === tracked.lastSeenDevelopmentId);
    const sinceTime = lastSeen ? new Date(lastSeen.occurredAt).getTime() : new Date(tracked.trackedAt).getTime();
    changeSinceLastSeen = {
      since: lastSeen ? lastSeen.occurredAt : tracked.trackedAt,
      developments: developments.filter((d) => new Date(d.occurredAt).getTime() > sinceTime),
    };
  }

  return {
    story: { id: story.id, title: story.title, summary: story.summary, category: story.category, geography: story.geography },
    developments,
    tracked: tracked !== null,
    changeSinceLastSeen,
  };
}

// Records that the user has seen everything up to the latest development.
export function markSeen(userId: string, storyId: string): void {
  const latest = corpus.latestDevelopment(storyId);
  if (!latest) return;
  tracking.markSeen(userId, storyId, latest.id);
}

export async function trackStory(userId: string, storyId: string, background = false): Promise<void> {
  const story = getStory(storyId);

  let ambitionId: string | null = null;
  if (story.embedding) {
    const [best] = matchAmbitions(getRelate(), userId, story.embedding, 1);
    if (best && best.similarity >= AMBITION_LINK_MIN) ambitionId = best.id;
  }

  const latest = corpus.latestDevelopment(storyId);
  tracking.track(userId, storyId, { ambitionId, lastSeenDevelopmentId: latest?.id ?? null });
  log.info('story tracked', { userId, storyId, ambitionId });
  await refreshBriefing(userId, { storyId, background });
}

export async function untrackStory(userId: string, storyId: string, background = false): Promise<void> {
  getStory(storyId);
  tracking.untrack(userId, storyId);
  log.info('story untracked', { userId, storyId });
  await refreshBriefing(userId, { storyId, background });
}

export interface TrackedStorySummary {
  id: string;
  storyId: string;
  title: string;
  summary: string | null;
  category: string | null;
  trackedAt: string;
  latestHeadline: string | null;
  latestAt: string | null;
  hasUpdates: boolean;
}

export function listTrackedStories(userId: string): TrackedStorySummary[] {
  const rows = tracking.list(userId);
  const stories = corpus.stories(rows.map((r) => r.storyId));
  const result: TrackedStorySummary[] = [];
  for (const row of rows) {
    const story = stories.get(row.storyId);
    const latest = corpus.latestDevelopment(row.storyId);
    result.push({
      id: row.id,
      storyId: row.storyId,
      title: story?.title ?? '',
      summary: story?.summary ?? null,
      category: story?.category ?? null,
      trackedAt: row.trackedAt,
      latestHeadline: latest?.headline ?? null,
      latestAt: latest?.occurredAt ?? null,
      hasUpdates: latest !== null && latest.id !== row.lastSeenDevelopmentId,
    });
  }
  return result;
}
