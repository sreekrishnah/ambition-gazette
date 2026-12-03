import { CoverageEntry, FeedbackEntry, Lens, buildLens } from '../domain/lens';
import { RelevanceBasis, isAttention } from '../domain/types';
import { briefingWindow } from '../config/env';
import { corpus } from './corpus';
import { decisions } from './decisions';
import { tracking } from './tracking';

const FEEDBACK_LIMIT = 20;

export function getLens(userId: string): Lens {
  const window = briefingWindow();
  const feedbackRows = tracking.feedbackSince(userId, window.since, FEEDBACK_LIMIT);

  const inWindow = new Map(corpus.developments({ since: window.since, until: window.until, limit: 5000 }).map((d) => [d.id, d]));
  const coverage: CoverageEntry[] = [...decisions.get(userId).values()].flatMap((r): CoverageEntry[] => {
    const dev = inWindow.get(r.developmentId);
    return dev
      ? [
          {
            developmentId: r.developmentId,
            storyId: dev.storyId,
            storyTitle: dev.story?.title ?? '',
            headline: dev.headline,
            occurredAt: dev.occurredAt,
            worldSignificance: dev.worldSignificance,
            personalRelevance: r.personalRelevance,
            shown: r.shown,
            suppressed: r.suppressed,
            suppressedReason: r.suppressedReason,
            suppressedMemoryId: (r.reasons.suppressedMemoryId as string | null | undefined) ?? null,
            basis: r.basis as RelevanceBasis | null,
            attention: isAttention(r.attention) ? r.attention : null,
          },
        ]
      : [];
  });

  const feedback: FeedbackEntry[] = feedbackRows.map((f) => ({
    id: f.id,
    createdAt: f.createdAt,
    feedbackType: f.type,
    storyTitle: corpus.story(f.storyId)?.title ?? null,
    reason: f.reason,
  }));

  return buildLens(coverage, feedback);
}
