import crypto from 'crypto';
import { adviseAction, type ActionAdvice, type AdviceOutcome } from '../ai/tasks';
import { errors } from '../lib/errors';
import { getRelate } from '../lib/relate';
import { listAmbitions } from './ambitions';
import { listCommitments } from './commitments';
import { backingStatus, createAction, updateAction } from './actionStore';
import { getBeliefLedger, type LedgerAssumption, type LedgerEvent } from './beliefLedger';
import { actionProvenance, actionsByAssumption, isOpenStatus } from './graphActions';
import { resolveFounderByUserId } from './realityGraph';
import { relateSuggestionStore, type SuggestionStore } from './suggestionStore';
import { checkSuggestion } from './claimCheck';
import { createLogger } from '../lib/logger';

const log = createLogger('action-loop');

/**
 * Finding -> next action -> daily follow-up -> ambition stage.
 *
 * An assumption that needs action (the independent evidence is against it, or split) is analysed by the model, which
 * sees the person's ambition and the merged evidence events and proposes one concrete action, or declines when the
 * evidence is too weak to justify one. Assumptions that are holding up, or have not been tested, get no suggestion.
 * The person accepts it in one click or writes their own; both become ordinary commitments, followed up daily.
 * Method background: Assumption-Based Planning (Dewar, RAND): act on the load-bearing assumptions the world is moving against.
 */

export const FOLLOW_UP_HOURS = 24;
const strip = (id: string) => id.replace(/^(amb|assm|dev|act)_/, '');

export interface Suggestion {
  key: string;
  assumptionId: string;
  ambitionId: string;
  title: string;
  whyNow: string;
  firstStep: string;
  expectedOutcome: string;
  priority: 'medium' | 'high' | 'urgent';
  dueInDays: number;
  developmentId: string | null;
}

export const needsAction = (v: LedgerAssumption['verdict']) => v === 'under_pressure' || v === 'mixed';

/**
 * A suggestion follows the highlighted item: any assumption with a challenging report gets one, even while the ledger still says
 * "holding" because only one outlet has reported it. Without this the briefing says "needs your attention" and offers nothing to do.
 */
export const adviceWanted = (a: LedgerAssumption) => needsAction(a.verdict) || a.events.some((e) => e.effect === 'challenges');

/**
 * How many independent events on an assumption were first reported after an action was added. Not "the evidence changed": it is only a count of
 * later events, whatever their effect, so the person can re-check an action that was chosen on older evidence. Pure.
 */
export function newEvidenceSince(events: LedgerEvent[], actionCreatedAt: string): number {
  const added = Date.parse(actionCreatedAt);
  return Number.isNaN(added) ? 0 : events.filter((e) => Date.parse(e.firstReported) > added).length;
}

/** What the person already did about one assumption, in their own words: the context the next suggestion is built on. */
export interface Outcome extends AdviceOutcome { id: string; at: string }
const OUTCOME_STATUSES = new Set(['completed', 'blocked', 'dismissed', 'superseded']);
type CommitmentView = Awaited<ReturnType<typeof listCommitments>>['commitments'][number];

/** Finished, blocked or dropped actions on one assumption, newest first. Pure. */
export function outcomesFor(commitments: CommitmentView[], assumptionId: string): Outcome[] {
  return commitments
    .filter((c) => c.assumptionId === assumptionId && OUTCOME_STATUSES.has(c.status))
    .map((c) => ({
      id: c.id,
      title: c.title,
      status: c.status,
      result: c.resolutionReason ?? c.updates.find((u) => u.note)?.note ?? null,
      blocker: c.updates.find((u) => u.blocker)?.blocker ?? null,
      expected: c.expectedOutcome,
      expectation: c.updates.find((u) => u.expectation)?.expectation ?? null,
      at: c.resolvedAt ?? c.updatedAt,
    }))
    .sort((x, y) => y.at.localeCompare(x.at));
}

/** Changes whenever the evidence or the person's own results change, so a stale suggestion is never reused and a finished action can be followed by a new one. */
export function evidenceKey(a: LedgerAssumption, outcomes: Outcome[] = []): string {
  const basis = [a.id, a.verdict, ...a.events.map((e) => `${e.developmentId}:${e.effect}:${e.outlets.length}`).sort(), ...outcomes.map((o) => `outcome:${o.id}:${o.status}`).sort()].join('|');
  return crypto.createHash('sha1').update(basis).digest('hex').slice(0, 20);
}

export interface AmbitionContext { title: string; description: string | null; horizon: string | null; geography: string | null }
type Advisor = typeof adviseAction;

// The ledger cannot tell a proposal from a decision, so the model's "urgent" is capped at high.
// Suggestions are saved in the Relate graph (suggestionStore.ts); tests swap the store.
let store: SuggestionStore = relateSuggestionStore();
export function useSuggestionStore(next: SuggestionStore): void { store = next; }
// Two requests for the same evidence state share one model call.
const inFlight = new Map<string, Promise<Suggestion | null>>();

const titleWords = (title: string) => new Set((title.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2));

/** The note sent back to the model when its proposal repeats something the person already did. */
export function repeatNote(proposedTitle: string, o: Outcome): string {
  const said = (t: string) => t.replace(/\s+/g, ' ').slice(0, 160);
  return `Your previous proposal "${said(proposedTitle)}" repeats an action the person already did ("${said(o.title)}", ${o.status}). Propose a different next step that builds on what they learned, or decline.`;
}

/** Pure. The finished, blocked or dropped action a proposed title is in effect repeating (title words overlap by 60% or more), if any. */
export function repeatedOutcome(title: string, outcomes: Outcome[]): Outcome | undefined {
  const mine = titleWords(title);
  return outcomes.find((o) => {
    const theirs = titleWords(o.title);
    const shared = [...mine].filter((w) => theirs.has(w)).length;
    return shared > 0 && shared / (mine.size + theirs.size - shared) >= 0.6;
  });
}

/** The model's analysis for one assumption, saved per evidence state. Null when no action is justified. Throws when the model fails (nothing is saved then). */
export function adviseFor(a: LedgerAssumption, ambition: AmbitionContext, advisor: Advisor = adviseAction, outcomes: Outcome[] = []): Promise<Suggestion | null> {
  if (!adviceWanted(a)) return Promise.resolve(null);
  const key = evidenceKey(a, outcomes);
  const saved = store.get(key);
  if (saved !== undefined) return Promise.resolve(saved);
  const running = inFlight.get(key);
  if (running) return running;
  const challenge = [...a.events].sort((x, y) => Number(y.effect === 'challenges') - Number(x.effect === 'challenges') || y.outlets.length - x.outlets.length)[0];
  const input = {
    ambition,
    assumption: a.statement,
    verdict: a.verdict === 'under_pressure' || a.verdict === 'mixed' ? a.verdict : 'early_signal' as const,
    outcomes,
    events: a.events.map((e) => ({ headline: e.headline, effect: e.effect, reason: e.reason, outlets: e.outlets.length, articles: e.articles, firstReported: e.firstReported, confidence: e.confidence })),
    language: 'English',
  };
  const value = (async (): Promise<ActionAdvice | null> => {
    let r = await advisor(input);
    const repeated = r && repeatedOutcome(r.title, outcomes);
    if (r && repeated) {
      // The model ignored what the person already did: say so once. If it still repeats, offering nothing beats offering it again.
      r = await advisor({ ...input, extraNote: repeatNote(r.title, repeated) });
      if (r && repeatedOutcome(r.title, outcomes)) r = null;
    }
    return r;
  })().then((r: ActionAdvice | null): Suggestion | null => {
    const proposed: Suggestion | null = r && {
      key, assumptionId: strip(a.id), ambitionId: strip(a.ambitionId), title: r.title, whyNow: r.why_now, firstStep: r.first_step,
      expectedOutcome: r.expected_outcome, priority: r.priority === 'urgent' ? 'high' : r.priority, dueInDays: r.due_in_days, developmentId: challenge ? strip(challenge.developmentId) : null,
    };
    // A suggestion that claims more than its evidence shows is not shown; the person sees "too thin" instead of an overstated reason.
    const problems = proposed ? checkSuggestion(proposed, a) : [];
    if (problems.length > 0) log.warn('suggestion dropped by the claim check', { assumptionId: strip(a.id), problems });
    const s = problems.length > 0 ? null : proposed;
    store.put(key, strip(a.id), s);
    return s;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, value);
  return value;
}

export type Stage = 'planning' | 'needs_action' | 'acting' | 'on_track';
export const STAGE_LABEL: Record<Stage, string> = { planning: 'Planning', needs_action: 'Needs action', acting: 'Acting on it', on_track: 'On track' };

/** Pure. The ambition's stage follows from evidence and action together, so it moves when either does. */
export function ambitionStage(items: Array<{ verdict: LedgerAssumption['verdict']; open: number }>): { stage: Stage; why: string } {
  if (items.length === 0) return { stage: 'planning', why: 'No assumptions yet. Add the things this ambition relies on.' };
  const exposed = items.filter((i) => needsAction(i.verdict) && i.open === 0).length;
  if (exposed > 0) return { stage: 'needs_action', why: `${exposed} assumption${exposed === 1 ? ' is' : 's are'} under pressure or unclear with no action yet.` };
  if (items.some((i) => i.open > 0)) return { stage: 'acting', why: 'Every challenged assumption has an action in progress.' };
  return { stage: 'on_track', why: 'Nothing in the news is currently threatening this plan.' };
}

export async function ambitionContexts(userId: string): Promise<Map<string, AmbitionContext>> {
  const rows = await listAmbitions(userId); // from the graph, with Supabase as its own fallback
  return new Map(rows.map((r) => [r.id, { title: r.title, description: r.description, horizon: r.horizon, geography: r.geography }]));
}

export async function getActionLoop(userId: string) {
  // Forced sync: what the person just did (an action added or finished) must show up in the graph the stage is read from.
  const ledger = await getBeliefLedger(userId, true);
  const founder = resolveFounderByUserId(userId);
  if (!ledger || !founder) return null;
  // Open actions and the stage come from the graph (Action -ADDRESSES-> Assumption); Supabase is the backing and supplies only the due count.
  const graphActions = actionsByAssumption(getRelate(), founder.id);
  // "Which evidence led to this action?": one traversal, attached to each open action below.
  const evidenceBy = new Map(actionProvenance(getRelate(), founder.id).map((p) => [p.actionId, p.evidence]));
  const [{ dueCount, commitments }, contexts] = await Promise.all([listCommitments(userId), ambitionContexts(userId)]);
  const byAmbition = new Map<string, { id: string; title: string; assumptions: LedgerAssumption[] }>();
  for (const a of ledger) {
    const g = byAmbition.get(a.ambitionId) ?? { id: strip(a.ambitionId), title: a.ambition, assumptions: [] };
    g.assumptions.push(a);
    byAmbition.set(a.ambitionId, g);
  }
  const ambitions = await Promise.all([...byAmbition.values()].map(async (g) => {
    const ctx = contexts.get(g.id) ?? { title: g.title, description: null, horizon: null, geography: null };
    const rows = await Promise.all(g.assumptions.map(async (a) => {
      const mine = graphActions.get(a.id) ?? [];
      const open = mine.filter((x) => isOpenStatus(x.status)).map((x) => ({ id: strip(x.id), title: x.title, status: x.status, priority: x.priority, reviewAt: x.reviewAt || null, newEvidence: newEvidenceSince(a.events, x.createdAt), why: evidenceBy.get(x.id) ?? [] }));
      let suggestion: Suggestion | null = null;
      let adviceUnavailable = false;
      if (open.length === 0) {
        try { suggestion = await adviseFor(a, ctx, undefined, outcomesFor(commitments, strip(a.id))); } catch { adviceUnavailable = adviceWanted(a); }
      }
      return { ...a, id: strip(a.id), open, done: mine.filter((x) => x.status === 'completed').length, suggestion, adviceUnavailable };
    }));
    const { stage, why } = ambitionStage(rows.map((r) => ({ verdict: r.verdict, open: r.open.filter((x) => x.status !== 'proposed').length })));
    return { id: g.id, title: g.title, stage, stageLabel: STAGE_LABEL[stage], why, assumptions: rows };
  }));
  return { dueCount, backing: backingStatus(userId), ambitions };
}

/** The step for one assumption, for a caller that has no loop page open (the voice agent): what is already on the list, or the current suggestion (null when none is justified). */
export async function nextStepFor(userId: string, assumptionId: string): Promise<{ onList: string } | { suggestion: Suggestion | null }> {
  const ledger = await getBeliefLedger(userId);
  const a = ledger?.find((x) => strip(x.id) === assumptionId);
  if (!a) throw errors.notFound('Assumption');
  const founder = resolveFounderByUserId(userId);
  const open = founder ? (actionsByAssumption(getRelate(), founder.id).get(a.id) ?? []).filter((x) => isOpenStatus(x.status)) : [];
  if (open.length > 0) return { onList: open[0].title };
  const [{ commitments }, contexts] = await Promise.all([listCommitments(userId), ambitionContexts(userId)]);
  const ctx = contexts.get(strip(a.ambitionId)) ?? { title: a.ambition, description: null, horizon: null, geography: null };
  return { suggestion: await adviseFor(a, ctx, undefined, outcomesFor(commitments, assumptionId)) };
}

/** Creates and accepts a commitment from a suggestion; the first follow-up is the next day. Used by the page and by the email link. */
export async function acceptSuggestion(userId: string, s: Suggestion) {
  const now = Date.now();
  const reviewAt = new Date(now + FOLLOW_UP_HOURS * 3_600_000).toISOString();
  const created = await createAction(userId, {
    ambitionId: s.ambitionId,
    assumptionId: s.assumptionId,
    developmentId: s.developmentId ?? undefined,
    title: s.title,
    expectedOutcome: s.expectedOutcome,
    rationale: `${s.whyNow} First step: ${s.firstStep}`.slice(0, 1200),
    priority: s.priority,
    dueAt: new Date(now + s.dueInDays * 86_400_000).toISOString(),
    reviewAt,
    idempotencyKey: `loop:${s.assumptionId}:${s.key}`,
  });
  return created.status === 'proposed' ? updateAction(userId, created.id, { kind: 'accepted', reviewAt }) : created;
}

/** One click: accept the shown suggestion (by key), or add the user's own action (title). */
export async function addLoopAction(userId: string, input: { assumptionId: string; title?: string; key?: string }) {
  const ledger = await getBeliefLedger(userId);
  const a = ledger?.find((x) => strip(x.id) === input.assumptionId);
  if (!a) throw errors.notFound('Assumption');
  const custom = input.title?.trim();
  if (custom) {
    const reviewAt = new Date(Date.now() + FOLLOW_UP_HOURS * 3_600_000).toISOString();
    const created = await createAction(userId, {
      ambitionId: strip(a.ambitionId), assumptionId: input.assumptionId, title: custom, rationale: 'Added by you from the Evidence Ledger.', priority: 'medium', reviewAt,
    });
    return created.status === 'proposed' ? updateAction(userId, created.id, { kind: 'accepted', reviewAt }) : created;
  }
  const [{ commitments }, contexts] = await Promise.all([listCommitments(userId), ambitionContexts(userId)]);
  const outcomes = outcomesFor(commitments, input.assumptionId);
  const outOfDate = errors.validation('That suggestion is out of date because the evidence changed. Refresh the page to see the current one.');
  if (!input.key || input.key !== evidenceKey(a, outcomes)) throw outOfDate;
  // The shown step is read back from the graph by its key, so a restart between seeing it and clicking it does not break the click.
  const ctx = contexts.get(strip(a.ambitionId)) ?? { title: a.ambition, description: null, horizon: null, geography: null };
  const s = await adviseFor(a, ctx, undefined, outcomes);
  if (!s || s.key !== input.key) throw outOfDate;
  return acceptSuggestion(userId, s);
}
