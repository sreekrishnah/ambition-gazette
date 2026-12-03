import { createHash } from 'crypto';
import { assessMustKnowEvents } from '../ai/tasks';
import { cleanModelText } from '../ai/guard';
import { THRESHOLDS } from '../domain/relevance';
import { createLogger } from '../lib/logger';
import { Decision, decisions } from './decisions';
import { DevelopmentRecord, EvaluatedDevelopment, UserRelevanceContext } from './relevance';

const log = createLogger('world-events');

// After the personal pass, a few developments may still be unavoidable for any informed person in the user's
// position. They are shown only with a concrete stated effect on this user, never on importance alone.
const MAX_CANDIDATES = 8;
const MAX_PICKS = 3;
const WORLD_EVENT_SCORE = 0.6;

interface StoredWorldEvent {
  key: string;
  mustKnow: boolean;
  why: string;
  couldChange: string;
}

// The judgement depends on who the user is, so it is reused only while the profile is unchanged.
function profileKey(ctx: UserRelevanceContext): string {
  const parts = [
    ctx.reportLanguage,
    JSON.stringify(ctx.identity),
    ...[...ctx.ambitions.values()].map((a) => `${a.id}:${a.updated_at}`).sort(),
  ];
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}

function stored(row: Decision | undefined, key: string): StoredWorldEvent | null {
  const value = row?.reasons.worldEvent as StoredWorldEvent | undefined;
  return value && value.key === key ? value : null;
}

export async function pickMustKnowEvents(
  ctx: UserRelevanceContext,
  devs: DevelopmentRecord[],
  evaluated: EvaluatedDevelopment[],
): Promise<EvaluatedDevelopment[]> {
  const handled = new Set(evaluated.filter((e) => e.decision.show || e.decision.suppressed).map((e) => e.developmentId));
  const candidates = devs
    .filter((d) => (d.worldSignificance ?? 0) >= THRESHOLDS.generalSignificance && !handled.has(d.id))
    .sort((a, b) => (b.worldSignificance ?? 0) - (a.worldSignificance ?? 0))
    .slice(0, MAX_CANDIDATES);
  if (candidates.length === 0 || ctx.ambitions.size === 0) return [];

  const key = profileKey(ctx);
  const rowById = decisions.get(ctx.userId, candidates.map((c) => c.id));
  const results = new Map<string, StoredWorldEvent>();
  const toAsk: DevelopmentRecord[] = [];
  for (const dev of candidates) {
    const cached = stored(rowById.get(dev.id), key);
    if (cached) results.set(dev.id, cached);
    else toAsk.push(dev);
  }

  if (toAsk.length > 0) {
    const verdicts = await assessMustKnowEvents({
      ambitions: [...ctx.ambitions.values()].map((a) => ({ title: a.title, description: a.description, horizon: a.horizon, geography: a.geography })),
      identity: ctx.identity,
      events: toAsk.map((d) => ({ headline: d.headline, whatChanged: d.whatChanged, why: d.significanceReason })),
      language: ctx.reportLanguage,
    });
    for (const verdict of verdicts) {
      const dev = toAsk[verdict.index - 1];
      if (!dev) continue;
      const why = cleanModelText(verdict.why_it_matters, 700);
      // A verdict without a concrete explanation is treated as "not must-know".
      results.set(dev.id, { key, mustKnow: verdict.must_know && why.length > 0, why, couldChange: cleanModelText(verdict.could_change, 300) });
    }
    for (const dev of toAsk) if (!results.has(dev.id)) results.set(dev.id, { key, mustKnow: false, why: '', couldChange: '' });
  }

  const picks = candidates
    .filter((d) => results.get(d.id)?.mustKnow)
    .slice(0, MAX_PICKS);
  const pickedIds = new Set(picks.map((d) => d.id));

  // Remember every verdict so the next run does not ask again, and mark the picked ones as shown.
  for (const dev of candidates) {
    const result = results.get(dev.id) as StoredWorldEvent;
    const picked = pickedIds.has(dev.id);
    const previous = rowById.get(dev.id)?.reasons ?? {};
    decisions.save(ctx.userId, dev.id, {
      reasons: { ...previous, worldEvent: result },
      shown: picked,
      basis: picked ? 'general' : null,
      attention: picked ? 'know' : null,
      personalRelevance: picked ? WORLD_EVENT_SCORE : 0,
    });
  }

  log.info('must-know world events', { userId: ctx.userId, candidates: candidates.length, picked: picks.length });
  return picks.map((dev) => {
    const result = results.get(dev.id) as StoredWorldEvent;
    return {
      developmentId: dev.id,
      storyId: dev.storyId,
      ambitionTitle: null,
      decision: {
        show: true,
        suppressed: false,
        suppressedReason: null,
        suppressedMemoryId: null,
        basis: 'general',
        personalRelevance: WORLD_EVENT_SCORE,
        factors: [{ rule: 7, basis: 'general', effect: 'boost', detail: 'An unavoidable world event with a stated effect on you' }],
        ambitionId: null,
        whyItMatters: result.why,
        couldChange: result.couldChange || null,
        attention: 'know',
        assumption: null,
        needsAmbitionAssessment: false,
      },
      weakChallenge: null,
    };
  });
}
