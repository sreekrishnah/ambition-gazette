import { assessRelevance } from '../ai/tasks';
import { AssumptionImpact, impactAccepted } from '../domain/attention';
import { AmbitionAssessment, AmbitionCandidate, DevelopmentFacts, RelevanceDecision, decideRelevance } from '../domain/relevance';
import { independentSourceCount } from '../domain/sources';
import { MemoryRow } from '../domain/types';
import { createLogger } from '../lib/logger';
import { DevelopmentView, corpus } from './corpus';
import { decisions } from './decisions';
import { findExposure, matchAmbitions } from './graphRetrieval';
import { liveFounderId } from './graphSync';
import { readStanding } from './relevanceGraph';
import { getRelate } from '../lib/relate';
import { supabase, unwrapMaybe } from '../lib/supabase';
import { AssumptionRow, assumptionsKey, listAssumptions, recordSignal, retractSignals } from './assumptions';
import { listActiveAmbitions } from './ambitions';
import { getActiveMemory, getIdentity, retrieveSimilarMemory } from './memory';

const log = createLogger('relevance');

interface AmbitionRecord {
  id: string;
  title: string;
  description: string | null;
  horizon: string | null;
  geography: string | null;
  priority: number;
  updated_at: string;
}

type DevelopmentRecord = DevelopmentView;

// Raised whenever the assessment prompt or schema changes, so older cached judgements are redone.
const ASSESSMENT_VERSION = 7;
// Earlier versions judged assumptions with a looser rule; a stricter rule cannot turn "no impact" into an impact, so those stay valid.
const PREVIOUS_VERSIONS = [2, 3, 4, 5, 6];

interface CachedAssessment extends AmbitionAssessment {
  version?: number;
  language?: string;
  ambitionId: string;
  ambitionUpdatedAt: string;
  assumptionsKey?: string;
  interestsKey?: string;
}

export interface UserRelevanceContext {
  userId: string;
  memory: MemoryRow[];
  identity: Record<string, string>;
  reportLanguage: string;
  ambitions: Map<string, AmbitionRecord>;
  assumptions: Map<string, AssumptionRow[]>;
  // Topics the user explicitly said they follow. Interests inferred from questions are not included.
  interests: string[];
}

export interface EvaluatedDevelopment {
  developmentId: string;
  storyId: string;
  decision: RelevanceDecision;
  ambitionTitle: string | null;
  /** The model called this a challenge to an assumption, but too weakly to flag it alone (indirect, or low confidence). Relate's evidence thread can still promote it. */
  weakChallenge: { assumptionId: string; reason: string } | null;
}

export function explicitInterests(memory: MemoryRow[]): string[] {
  return [
    ...new Set(
      memory
        .filter((m) => (m.memory_type === 'interest' || m.memory_type === 'temporary_interest') && m.source !== 'inferred')
        .map((m) => (m.topic ?? '').trim())
        .filter((topic) => topic.length > 1 && !/^(story|development|source):/.test(topic)),
    ),
  ].slice(0, 12);
}

export async function loadUserContext(userId: string): Promise<UserRelevanceContext> {
  const [memory, identity, profile, ambitionRows, assumptionRows] = await Promise.all([
    getActiveMemory(userId),
    getIdentity(userId),
    supabase.from('user_intelligence_profiles').select('report_language').eq('user_id', userId).maybeSingle<{ report_language: string | null }>(),
    listActiveAmbitions(userId),
    listAssumptions(userId),
  ]);
  const assumptions = new Map<string, AssumptionRow[]>();
  for (const row of assumptionRows) assumptions.set(row.ambition_id, [...(assumptions.get(row.ambition_id) ?? []), row]);
  return {
    userId,
    memory,
    identity,
    reportLanguage: unwrapMaybe('profile.language', profile)?.report_language?.trim() || 'English',
    ambitions: new Map((ambitionRows as AmbitionRecord[]).map((a) => [a.id, a])),
    assumptions,
    interests: explicitInterests(memory),
  };
}

function toFacts(dev: DevelopmentRecord): DevelopmentFacts {
  const story = dev.story;
  return {
    developmentId: dev.id,
    storyId: dev.storyId,
    storyTitle: story?.title ?? '',
    geography: story?.geography ?? null,
    entities: story?.entities ?? [],
    text: `${dev.headline} ${dev.whatChanged}`,
    worldSignificance: dev.worldSignificance ?? 0,
    occurredAt: dev.occurredAt,
    publishers: dev.sources.map((x) => x.publisher ?? '').filter(Boolean),
  };
}

function loadCachedAssessment(userId: string, developmentId: string): CachedAssessment | null {
  const reasons = decisions.get(userId, [developmentId]).get(developmentId)?.reasons;
  return (reasons?.assessment as CachedAssessment | null | undefined) ?? null;
}

async function runAssessment(
  ctx: UserRelevanceContext,
  dev: DevelopmentRecord,
  ambition: AmbitionRecord,
  assumptions: AssumptionRow[],
): Promise<CachedAssessment> {
  const history = corpus.developmentsOfStory(dev.storyId, { newestFirst: true, limit: 4 }).filter((h) => h.id !== dev.id).slice(0, 3);
  const result = await assessRelevance({
    ambition: {
      title: ambition.title,
      description: ambition.description,
      horizon: ambition.horizon,
      geography: ambition.geography,
    },
    identity: ctx.identity,
    story: { title: dev.story?.title ?? '', category: dev.story?.category ?? null, geography: dev.story?.geography ?? null },
    development: { headline: dev.headline, whatChanged: dev.whatChanged, continuity: dev.continuity, occurredAt: dev.occurredAt },
    recentHistory: history.map((h) => ({ occurredAt: h.occurredAt, headline: h.headline })),
    assumptions: assumptions.map((a) => ({ id: a.id, statement: a.statement })),
    interests: ctx.interests,
    language: ctx.reportLanguage,
  });
  const impact = result.assumption_impact;
  const assumptionImpact: AssumptionImpact | null =
    impact.assumption_id && impactAccepted(impact, result.confidence, assumptions.map((a) => a.id))
      ? { assumptionId: impact.assumption_id, effect: impact.effect, reason: impact.reason.trim(), reconsider: impact.effect === 'challenges' ? impact.reconsider.trim() : '' }
      : null;
  return {
    ambitionId: ambition.id,
    ambitionUpdatedAt: ambition.updated_at,
    relation: result.relation,
    confidence: result.confidence,
    whyItMatters: result.why_it_matters.trim(),
    couldChange: result.could_change.trim(),
    assumptionImpact,
    version: ASSESSMENT_VERSION,
    assumptionsKey: assumptionsKey(assumptions),
    interestsKey: ctx.interests.join('|'),
    language: ctx.reportLanguage,
  };
}

export async function evaluateDevelopment(ctx: UserRelevanceContext, dev: DevelopmentRecord): Promise<EvaluatedDevelopment> {
  const facts = toFacts(dev);
  const hasSemanticMemory = ctx.memory.some((m) => m.topic && !/^(story|development|source):/.test(m.topic));

  const [similar, ambitionMatches] = await Promise.all([
    hasSemanticMemory && dev.embedding ? retrieveSimilarMemory(ctx.userId, dev.embedding, 50) : Promise.resolve([]),
    dev.embedding && ctx.ambitions.size > 0
      ? Promise.resolve(matchAmbitions(getRelate(), ctx.userId, dev.embedding, ctx.ambitions.size))
      : Promise.resolve([]),
  ]);
  const standing = readStanding(getRelate(), {
    userId: ctx.userId,
    storyId: dev.storyId,
    developmentId: dev.id,
    haystack: `${facts.storyTitle} ${facts.text} ${facts.entities.join(' ')}`.toLowerCase(),
    publishers: facts.publishers,
    similarities: similar.map((m) => ({ id: m.id, similarity: m.similarity })),
    now: new Date(),
  });
  // The graph decides first: does a path run from this development through a market factor to one of this person's assumptions?
  // If so, the ambition it ends at is the one to assess, even when another ambition is textually closer.
  const reached = findExposure(getRelate(), { developmentId: `dev_${dev.id}`, founderId: liveFounderId(ctx.userId) }).map((e) => e.ambitionId.replace(/^amb_/, ''));
  const match = ambitionMatches.find((m) => reached.includes(m.id)) ?? ambitionMatches[0];
  const graphReach = reached.length > 0 && ambitionMatches.some((m) => reached.includes(m.id));
  const candidate: AmbitionCandidate | null = match ? { id: match.id, title: match.title, priority: match.priority, similarity: match.similarity } : null;
  const ambition = candidate ? (ctx.ambitions.get(candidate.id) ?? null) : null;

  const base = {
    development: facts,
    standing,
    ambition: candidate,
    graphReach,
    identity: ctx.identity,
    now: new Date(),
  };

  const ambitionAssumptions = ambition ? (ctx.assumptions.get(ambition.id) ?? []) : [];
  let assessment: CachedAssessment | null = null;
  let decision = decideRelevance({ ...base, assessment: null });
  if (decision.needsAmbitionAssessment && ambition) {
    const cached = loadCachedAssessment(ctx.userId, dev.id);
    const usable = cached && (cached.version === ASSESSMENT_VERSION || (PREVIOUS_VERSIONS.includes(cached.version ?? 0) && !cached.assumptionImpact)) && cached.ambitionId === ambition.id && cached.ambitionUpdatedAt === ambition.updated_at && typeof cached.couldChange === 'string' && cached.language === ctx.reportLanguage && cached.assumptionsKey === assumptionsKey(ambitionAssumptions) && cached.interestsKey === ctx.interests.join('|');
    assessment = usable ? cached : null;
    if (!assessment) assessment = await runAssessment(ctx, dev, ambition, ambitionAssumptions);
    // Only an assumption recorded before the development happened can be challenged by it.
    const recorded = ambitionAssumptions.find((a) => a.id === assessment?.assumptionImpact?.assumptionId);
    const dated = recorded && new Date(recorded.updated_at).getTime() < new Date(dev.occurredAt).getTime() ? assessment : { ...assessment, assumptionImpact: null };
    decision = decideRelevance({ ...base, assessment: dated });
    const impact = decision.assumption;
    if (!impact || impact.effect === 'none') await retractSignals(ctx.userId, dev.id);
    if (impact && impact.effect !== 'none' && assessment) {
      await recordSignal(ctx.userId, impact.assumptionId, {
        developmentId: dev.id,
        effect: impact.effect,
        reason: impact.reason,
        reconsider: impact.reconsider?.trim() || null,
        confidence: assessment.confidence,
        publisherCount: independentSourceCount(dev.sources),
        occurredAt: dev.occurredAt,
      });
    }
  }

  decisions.save(ctx.userId, dev.id, {
    worldSignificance: dev.worldSignificance,
    significanceReason: dev.significanceReason,
    personalRelevance: decision.personalRelevance,
    reasons: { version: 1, factors: decision.factors, assessment, suppressedMemoryId: decision.suppressedMemoryId },
    basis: decision.basis,
    ambitionId: decision.ambitionId,
    suppressed: decision.suppressed,
    suppressedReason: decision.suppressedReason,
    shown: decision.show,
    attention: decision.attention,
  });

  log.debug('development evaluated', {
    userId: ctx.userId,
    developmentId: dev.id,
    show: decision.show,
    basis: decision.basis,
    score: decision.personalRelevance,
  });
  const raw = assessment?.assumptionImpact;
  const weakChallenge = raw && raw.effect === 'challenges' && !decision.assumption && ambitionAssumptions.some((x) => x.id === raw.assumptionId) ? { assumptionId: raw.assumptionId, reason: raw.reason } : null;
  return {
    developmentId: dev.id,
    storyId: dev.storyId,
    decision,
    ambitionTitle: decision.ambitionId ? (ctx.ambitions.get(decision.ambitionId)?.title ?? null) : null,
    weakChallenge,
  };
}

export function loadDevelopments(filter: { since?: Date; until?: Date | null; ids?: string[]; storyId?: string; limit?: number }): DevelopmentRecord[] {
  return corpus.developments({ ...filter, limit: filter.limit ?? 100 });
}

// Concurrency is small on purpose: each evaluation may call the model and the embedding RPCs.
export async function evaluateMany(
  ctx: UserRelevanceContext,
  devs: DevelopmentRecord[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ evaluated: EvaluatedDevelopment[]; failed: number }> {
  const evaluated: EvaluatedDevelopment[] = [];
  let failed = 0;
  let done = 0;
  const queue = [...devs];
  const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
    for (let dev = queue.shift(); dev; dev = queue.shift()) {
      try {
        evaluated.push(await evaluateDevelopment(ctx, dev));
      } catch (err) {
        failed += 1;
        log.error('development evaluation failed', { userId: ctx.userId, developmentId: dev.id, err });
      }
      done += 1;
      onProgress?.(done, devs.length);
    }
  });
  await Promise.all(workers);
  return { evaluated, failed };
}

export type { DevelopmentRecord };
