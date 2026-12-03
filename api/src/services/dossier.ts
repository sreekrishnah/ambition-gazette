import { corpus } from './corpus';
import { BriefingItem } from './briefing';

// The voice briefing and its written script are both built from the same stories and their recent history.
export const DOSSIER_ITEMS = 8;
const HISTORY_PER_STORY = 3;

export interface HistoryEntry {
  occurredAt: string;
  headline: string;
  whatChanged: string;
  continuity: string | null;
}

// Earlier developments of each story, newest first, so the story can be told as it evolved.
export async function loadStoryHistory(items: BriefingItem[]): Promise<Record<string, HistoryEntry[]>> {
  const storyIds = [...new Set(items.map((i) => i.storyId))];
  if (storyIds.length === 0) return {};
  const rows = storyIds.flatMap((id) => corpus.developmentsOfStory(id, { newestFirst: true, limit: HISTORY_PER_STORY + 3 }));
  // The development a chapter is about is the chapter itself, not its history.
  const chapterDevelopmentIds = new Set(items.map((i) => i.developmentId));
  const history: Record<string, HistoryEntry[]> = {};
  for (const row of rows) {
    if (chapterDevelopmentIds.has(row.id)) continue;
    const list = (history[row.storyId] ??= []);
    if (list.length >= HISTORY_PER_STORY) continue;
    list.push({ occurredAt: row.occurredAt, headline: row.headline, whatChanged: row.whatChanged, continuity: row.continuity });
  }
  return history;
}
