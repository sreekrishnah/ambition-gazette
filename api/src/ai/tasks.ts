import { z } from 'zod';
import { UNTRUSTED_NOTICE, sanitizeUntrusted, untrusted } from './guard';
import { generateStructured } from '../lib/gemini';
import { CONTINUITY } from '../domain/types';
import { aboutThePerson } from '../domain/assumptionText';

// All model prompts live here, away from business logic. Every task returns schema-validated data.

const GROUNDING =
  'Rules: use only the facts given below. Never invent facts, dates, sources, numbers, names or relationships. If the input does not support a statement, leave it out.';

// ---------------------------------------------------------------
// Ambition profile
// ---------------------------------------------------------------
const AmbitionProfileSchema = z.object({
  sector: z.string(),
  geography: z.array(z.string()),
  target_market: z.string(),
  time_horizon: z.string(),
  goals: z.array(z.string()).max(6),
  search_concepts: z.array(z.string().min(3)).min(2).max(5),
});
export type AmbitionProfile = z.infer<typeof AmbitionProfileSchema>;

export function extractAmbitionProfile(input: {
  ambition: string;
  role: string;
  activity: string;
  geography: string;
  assumptions?: string[];
}): Promise<AmbitionProfile> {
  return generateStructured(
    'extractAmbitionProfile',
    `You prepare a news-monitoring profile for one person's ambition.
${GROUNDING}
Return search_concepts: 3 to 5 short news search queries that would surface real-world developments affecting this ambition. News search requires every word to appear, so keep each query to 1 or 2 plain words (a third only for a proper name or place) and use the words headlines actually use: "tech layoffs" and "AI jobs" find many articles, "software engineer salary trends" finds almost none. Cover the person's own field and the forces around it (market, policy, technology, funding). No operators or quotes.
When assumptions are listed, at least one query must cover what one of them depends on, so a development that could break it can be found.

Role: ${input.role}
Current activity: ${input.activity}
Ambition: ${input.ambition}
Geography: ${input.geography || 'not specified'}
Assumptions the plan depends on: ${input.assumptions && input.assumptions.length > 0 ? JSON.stringify(input.assumptions) : 'none stated'}`,
    AmbitionProfileSchema,
  );
}

// ---------------------------------------------------------------
// Story resolution: does a new article belong to an existing story?
// ---------------------------------------------------------------
export const STORY_CATEGORIES = [
  'technology',
  'business',
  'economy',
  'policy',
  'geopolitics',
  'science',
  'career',
  'markets',
  'other',
] as const;

const StoryResolutionSchema = z.object({
  relationship: z.enum(['same_story', 'new_story']),
  story_id: z.string().nullable(),
  title: z.string().min(3),
  summary: z.string().min(3),
  category: z.enum(STORY_CATEGORIES),
  geography: z.string(),
  entities: z.array(z.string()).max(8),
});
export type StoryResolution = z.infer<typeof StoryResolutionSchema>;

export interface StoryCandidate {
  id: string;
  title: string;
  summary: string | null;
  latestState: string | null;
}

export function resolveStory(
  article: { title: string; snippet: string | null; publisher: string },
  candidates: StoryCandidate[],
): Promise<StoryResolution> {
  return generateStructured(
    'resolveStory',
    `You decide whether a news article continues an existing real-world story or starts a new one.
${GROUNDING}
Choose same_story only when the article is about the same specific event or storyline as a candidate (same actors and subject), not merely the same broad topic. When same_story, set story_id to the candidate's id and repeat its title. When new_story, set story_id to null and write a neutral title and a one-sentence summary that restate only what the headline and description say.
geography is a country or region name, or "Global".
${UNTRUSTED_NOTICE}

${untrusted('article', sanitizeUntrusted(JSON.stringify({ headline: article.title, description: article.snippet ?? 'none provided', publisher: article.publisher }), 1200))}

Candidate stories (news content): ${untrusted('candidates', sanitizeUntrusted(JSON.stringify(candidates), 2400))}`,
    StoryResolutionSchema,
    { temperature: 0.1 },
  );
}

// ---------------------------------------------------------------
// Development extraction: what changed relative to the story's history?
// ---------------------------------------------------------------
const DevelopmentSchema = z.object({
  is_meaningful_change: z.boolean(),
  continuity: z.enum(CONTINUITY),
  headline: z.string().min(3),
  summary: z.string().min(3),
  what_changed: z.string().min(3),
  previous_state: z.string().min(1),
  new_state: z.string().min(3),
  world_significance: z.number().min(0).max(1),
  significance_reason: z.string(),
  source_urls: z.array(z.string()).min(1),
});
export type DevelopmentExtraction = z.infer<typeof DevelopmentSchema>;

export function extractDevelopment(input: {
  storyTitle: string;
  storySummary: string | null;
  history: Array<{ occurredAt: string; headline: string; newState: string }>;
  articles: Array<{ url: string; title: string; snippet: string | null; text?: string | null; publisher: string; publishedAt: string }>;
}): Promise<DevelopmentExtraction> {
  return generateStructured(
    'extractDevelopment',
    `You record developments in an ongoing real-world story and classify how each one relates to the story's history.
${GROUNDING}
Each article has a headline and, when it could be read, the opening of its full text; otherwise a short description. State only what they support and do not add detail. Prefer the text over the headline: say whether a rule, price or decision is decided, only proposed, or reported without confirmation, and copy figures, dates and names exactly as written.
continuity: new (first report of the story), updated (new information), confirmed (independent confirmation of something already recorded), contradicted (conflicts with something recorded), escalated (the situation intensified), resolved (the matter concluded), consequence (a downstream effect of an earlier development). Use "new" only when the history is empty. Do not claim continuity the headlines do not support.
is_meaningful_change is false when the articles add nothing beyond the recorded history.
previous_state is the story state before this development (use the latest recorded state, or "No prior reports" when the history is empty). new_state is the state after it.
world_significance (0 to 1) estimates general importance to the public, independent of any individual. significance_reason is one short sentence.
source_urls must be copied exactly from the provided articles.
${UNTRUSTED_NOTICE}

Story: ${untrusted('story', sanitizeUntrusted(`${input.storyTitle}${input.storySummary ? ` - ${input.storySummary}` : ''}`, 600))}
Recorded history (oldest first): ${untrusted('history', sanitizeUntrusted(JSON.stringify(input.history), 2400))}
New articles (urls are data you must copy exactly): ${untrusted('articles', JSON.stringify(input.articles.map((a) => ({ url: a.url, title: sanitizeUntrusted(a.title, 300), snippet: sanitizeUntrusted(a.snippet, 700), text: sanitizeUntrusted(a.text, 2500), publisher: sanitizeUntrusted(a.publisher, 80), publishedAt: a.publishedAt }))))}`,
    DevelopmentSchema,
    { temperature: 0.1 },
  );
}

// ---------------------------------------------------------------
// Personal relevance: why does this development matter to this person?
// ---------------------------------------------------------------
const RelevanceSchema = z.object({
  relation: z.enum(['direct', 'indirect', 'none']),
  confidence: z.number().min(0).max(1),
  why_it_matters: z.string(),
  could_change: z.string(),
  ambition_aspect: z.string(),
  assumption_impact: z.object({
    assumption_id: z.string().nullable(),
    // Decided first on purpose: stating the direction of the change before choosing an effect stops good news being read as a threat.
    direction: z.enum(['worsens', 'improves', 'none']),
    effect: z.enum(['challenges', 'supports', 'opportunity', 'none']),
    reason: z.string(),
    reconsider: z.string(),
  }),
});
export type RelevanceAssessment = z.infer<typeof RelevanceSchema>;

export function assessRelevance(input: {
  ambition: { title: string; description: string | null; horizon: string | null; geography: string | null };
  identity: Record<string, string>;
  story: { title: string; category: string | null; geography: string | null };
  development: { headline: string; whatChanged: string; continuity: string | null; occurredAt: string };
  recentHistory: Array<{ occurredAt: string; headline: string }>;
  assumptions: Array<{ id: string; statement: string }>;
  interests?: string[];
  language: string;
}): Promise<RelevanceAssessment> {
  const clean = (value: string | null | undefined, max = 400) => sanitizeUntrusted(value, max);
  const ambition = {
    title: clean(input.ambition.title, 200),
    description: clean(input.ambition.description, 500),
    horizon: clean(input.ambition.horizon, 80),
    geography: clean(input.ambition.geography, 120),
  };
  return generateStructured(
    'assessRelevance',
    `You decide whether a real-world development genuinely matters to one person, using only the facts below.
${GROUNDING}
${UNTRUSTED_NOTICE}
relation: direct (it plausibly changes conditions the ambition depends on: market, rules, costs, demand, competition, funding, skills, supply or timing), indirect (a clear second-order effect that you can state in one concrete sentence), none (everything else). Topical overlap is not a link: the same industry, the same buzzwords or the same company names do not make a development matter. An article about an investment forum in another country does not matter to a software engineer's pay. Prefer "none" over a stretched connection.
When relation is not "none", why_it_matters is 2 or 3 plain sentences addressed to the person ("you"). The first states the specific fact in the development that matters. The next connect it to a specific part of their ambition, time horizon or situation and say what it could change and why. Never say that they asked to follow something, never offer their stated topics as the reason, and never write a generic line such as "this may affect your plans". If you cannot write it concretely from the facts given, relation is "none". It must not state outcomes as certain; say "could" or "may" for effects. When relation is "none", why_it_matters is an empty string.
could_change is one short sentence that opens with the equivalent of "This could" or "This may" in the output language that states the most plausible concrete consequence for the ambition, using only the facts given. It must not contain numbers, prices or dates that are not in the input, and must not recommend an action. When relation is "none", could_change is an empty string.
Write why_it_matters and could_change in ${input.language}. Every other rule still applies in that language.
ambition_aspect is the short phrase from the ambition that the development touches, or an empty string.
assumption_impact checks the development against the person's stated assumptions (listed below with ids). First set direction for the one assumption the development bears on most: "worsens" when what it reports removes, ends, delays, reduces or makes less likely the condition the assumption states; "improves" when it extends, confirms, keeps, strengthens or makes more likely that condition; "none" when it does not report a change to that condition. Effect "challenges" requires direction "worsens"; effect "supports" requires direction "improves". Use effect "challenges" only when the development itself reports a change in the specific condition the assumption states (the rule, price, availability, policy, number or deadline it names, or a concrete step that makes such a change likely); a general trend, an adjacent study, an opinion or a second-order effect is not enough, so use "none". The development must report something that has happened or been formally decided or scheduled: a forecast, expectation, warning, analyst view, commentary, or a statement that something may or could happen is not a change, so use "none" even when it sounds alarming. Direction matters: a development that extends, confirms, keeps or improves the condition never "challenges" it (that is "supports"); "challenges" is only for a change that removes, delays, reduces or worsens the condition. The development must concern the same country, market, rule or party that the assumption names: a rule change in another country does not challenge an assumption about this one. Use "supports" only when the development reports that same condition holding or improving, never for loosely related good news. Use "opportunity" when it reports a new scheme, product, funding source or market that this ambition could concretely use or sell into, and that the assumptions did not account for; set assumption_id to the closest assumption. Otherwise use "none". When effect is not "none", name the condition in the reason; when effect is not "none", set assumption_id to the id of that one assumption (copied exactly) and write reason as one plain sentence in ${input.language} naming what changed. When effect is "challenges", reconsider is one short question in ${input.language} naming the part of the plan the person may want to revisit (for example "Does your pricing still hold if ...?"); it must be a question, must not recommend an action and must not contain numbers that are not in the input. Otherwise reconsider is an empty string. When there are no assumptions, relation is "none", or the link is only topical, use effect "none", assumption_id null, an empty reason and an empty reconsider.

Ambition: ${JSON.stringify(ambition)}
Known facts about the person: ${JSON.stringify(input.identity)}
Topics the person said they follow (context only; matching a topic is not enough): ${JSON.stringify((input.interests ?? []).map((i) => clean(i, 80)))}
Story and development (news content): ${untrusted('story', clean(JSON.stringify(input.story), 600))}
${untrusted('development', clean(JSON.stringify(input.development), 1600))}
Earlier developments in this story: ${untrusted('history', clean(JSON.stringify(input.recentHistory), 900))}
Person's stated assumptions (JSON): ${JSON.stringify(input.assumptions.map((a) => ({ id: a.id, statement: clean(a.statement, 240) })))}`,
    RelevanceSchema,
    { temperature: 0.1 },
  );
}

// ---------------------------------------------------------------
// Unavoidable world events: important to everyone, but only shown with a concrete effect on this person
// ---------------------------------------------------------------
const MustKnowSchema = z.object({
  events: z.array(
    z.object({
      index: z.number().int().min(1),
      must_know: z.boolean(),
      why_it_matters: z.string(),
      could_change: z.string(),
    }),
  ),
});
export type MustKnowVerdict = z.infer<typeof MustKnowSchema>['events'][number];

export async function assessMustKnowEvents(input: {
  ambitions: Array<{ title: string; description: string | null; horizon: string | null; geography: string | null }>;
  identity: Record<string, string>;
  events: Array<{ headline: string; whatChanged: string; why: string | null }>;
  language: string;
}): Promise<MustKnowVerdict[]> {
  const clean = (value: string | null | undefined, max: number) => sanitizeUntrusted(value, max);
  const ambitions = input.ambitions.map((a) => ({ title: clean(a.title, 200), description: clean(a.description, 400), horizon: clean(a.horizon, 80), geography: clean(a.geography, 120) }));
  const events = input.events.map((e, i) => untrusted(`event ${i + 1}`, clean(JSON.stringify({ headline: e.headline, what_changed: e.whatChanged, why_significant: e.why }), 900)));
  const result = await generateStructured(
    'assessMustKnowEvents',
    `You decide which world events are unavoidable for one specific person: events that an informed person in their position cannot responsibly ignore because they change the economy, jobs and pay, safety, law, the technology everyone depends on, or the markets their plan operates in.
${GROUNDING}
${UNTRUSTED_NOTICE}
For each numbered event, must_know is true only when you can state a concrete, specific effect on THIS person's situation (their role, region or ambition) in two or three sentences. World importance alone is not enough; "this is big news" is not a reason. At most three events may be true. For events that are false, why_it_matters and could_change are empty strings.
why_it_matters for a true event is 2 or 3 plain sentences addressed to the person ("you"): the specific fact first, then the specific effect on their situation. Never say they asked to follow anything and never write a generic line.
could_change is one short hedged sentence ("This could..." or "This may...", in the output language) with no numbers that are not in the input.
Write both in ${input.language}.

Person's ambitions: ${JSON.stringify(ambitions)}
Known facts about the person: ${JSON.stringify(input.identity)}
Events:
${events.join('\n')}`,
    MustKnowSchema,
    { temperature: 0.1 },
  );
  return result.events;
}

// ---------------------------------------------------------------
// Spoken briefing script: what the voice agent says, written once per refresh
// ---------------------------------------------------------------
const ChapterScriptSchema = z.object({
  facts: z.string().min(1),
  sides: z.string().min(1),
  for_you: z.string().min(1),
});
export type ChapterScriptParts = z.infer<typeof ChapterScriptSchema>;

export interface ScriptListener {
  name: string;
  role: string | null;
  activity: string | null;
  geography: string | null;
  ambitions: Array<{ title: string; description: string | null; horizon: string | null; geography: string | null }>;
}

export function writeChapterScript(input: {
  listener: ScriptListener;
  language: string;
  wordsPerPart: number;
  kind: 'ambition' | 'world';
  headline: string;
  summary: string | null;
  whatChanged: string | null;
  continuity: string | null;
  date: string;
  outlets: string[];
  history: Array<{ date: string; headline: string; whatChanged: string }>;
  why: string | null;
  couldChange: string | null;
  assumption: { statement: string; note: string } | null;
  nextTitle: string | null;
  // The ambition is named once per briefing: the first story may, later stories avoid it, and a retry hides it.
  ambition: 'may_name' | 'avoid' | 'hidden';
}): Promise<ChapterScriptParts> {
  const clean = (value: string | null | undefined, max: number) => sanitizeUntrusted(value, max);
  const listener = {
    name: clean(input.listener.name, 60),
    role: clean(input.listener.role, 100),
    activity: clean(input.listener.activity, 200),
    geography: clean(input.listener.geography, 100),
    ambitions: input.ambition === 'hidden' ? [] : input.listener.ambitions.map((a) => ({ title: clean(a.title, 200), description: clean(a.description, 400), horizon: clean(a.horizon, 80), geography: clean(a.geography, 100) })),
  };
  const story = {
    kind: input.kind === 'world' ? 'an unavoidable world event, not about their field' : "a development linked to the person's ambition",
    headline: clean(input.headline, 240),
    reported_summary: clean(input.summary, 700),
    what_changed: clean(input.whatChanged, 700),
    development_type: input.continuity,
    date: input.date,
    reported_by: input.outlets.map((o) => clean(o, 60)),
    earlier_history: input.history.map((h) => ({ date: h.date, headline: clean(h.headline, 160), what_changed: clean(h.whatChanged, 300) })),
    stored_assessment_of_why_it_matters: clean(input.why, 600),
    stored_possible_effect: clean(input.couldChange, 400),
    stated_assumption_it_challenges: input.assumption ? { statement: clean(input.assumption.statement, 240), note: clean(input.assumption.note, 300) } : null,
  };
  return generateStructured(
    'writeChapterScript',
    `You write one story of a personal, spoken daily briefing, in plain, friendly spoken English, for a single listener. A host will perform your text aloud, so write for the ear: natural flowing sentences, no lists, no headings, no markdown, no links, no stage directions. Use short sentences and everyday words, with no jargon, buzzwords or fancy phrases; if a technical term is needed, explain it in a few simple words.
${GROUNDING}
${UNTRUSTED_NOTICE}
Return three parts, each about ${input.wordsPerPart} words:
facts: what happened, when, and who reported it (name the outlets from reported_by). If earlier_history is present, say how the story has evolved and what is new compared with before. Then explain how the thing actually works in plain words with one concrete example or analogy. Mark general background knowledge as such ("in general", "typically") so it is never confused with what was reported.
sides: both sides, argued properly. First the strongest case that this works in the listener's favour, with reasoning, then the strongest case for concern or caution, with reasoning. Say where the evidence is thin and what would settle it.
for_you: what it means for this listener. Tie it to their own situation (role, region, time horizon): what it could change in their plan, which decision it could influence soon, and what to watch next (signals, dates, who to follow). If a stated assumption is challenged, say which. ${input.ambition === 'may_name' ? 'You may name their overall ambition once, briefly.' : 'Do not name, quote or paraphrase their ambition, business or goal anywhere, and do not begin for_you with "For your plan to" or "Your plan to": open with the concrete effect (a decision, price, deadline or number) and say "your plan" if you must refer to it.'} Never write a vague "this might affect you"; predictions are hedged ("could", "may"). Never invent an assumption the listener did not state. End with a natural bridge to the next story${input.nextTitle ? ` ("${clean(input.nextTitle, 120)}"), linking the two only where they genuinely connect` : ' only if there is one; this is the last story, so close it without a bridge'}.
Address the listener as "you". Write in ${input.language}.

Listener: ${JSON.stringify(listener)}
Story (news content): ${untrusted('story', JSON.stringify(story))}`,
    ChapterScriptSchema,
    { temperature: 0.4, maxOutputTokens: 3000 },
  );
}

const ClosingScriptSchema = z.object({ synthesis: z.string().min(1) });

export async function writeClosingScript(input: {
  listener: ScriptListener;
  language: string;
  stories: Array<{ title: string; why: string | null }>;
}): Promise<string> {
  const stories = input.stories.map((s) => ({ title: sanitizeUntrusted(s.title, 160), why: sanitizeUntrusted(s.why, 400) }));
  const result = await generateStructured(
    'writeClosingScript',
    `You write the closing of a personal, spoken daily briefing for one listener, about 150 words, written for the ear (no lists, no markdown, no links).
${GROUNDING}
${UNTRUSTED_NOTICE}
Name the two or three things from today's stories that matter most for the listener's ambition and why, then the one thing to watch this week. Use only the stories and assessments below. Do not recite the wording of their ambition, and do not end with a question: a separate step asks for feedback. Address the listener as "you". Write in ${input.language}.

Listener's ambitions: ${JSON.stringify(input.listener.ambitions.map((a) => ({ title: sanitizeUntrusted(a.title, 200), horizon: sanitizeUntrusted(a.horizon, 80) })))}
Today's stories: ${untrusted('stories', JSON.stringify(stories))}`,
    ClosingScriptSchema,
    { temperature: 0.4, maxOutputTokens: 1200 },
  );
  return result.synthesis;
}

const PeriodSummarySchema = z.object({ summary: z.string().min(1) });

/** One short, actionable note for the user about what happened to an ambition over a day, week, month or year. */
export async function summarizePeriod(input: {
  ambition: string;
  periodLabel: string;
  language: string;
  entries: Array<{ date: string; headline: string; why: string | null }>;
}): Promise<string> {
  const entries = input.entries.map((e) => ({
    date: e.date,
    headline: sanitizeUntrusted(e.headline, 200),
    why_it_matters: sanitizeUntrusted(e.why, 400),
  }));
  const result = await generateStructured(
    'summarizePeriod',
    `You write one entry of a personal history for a single user's ambition, covering ${input.periodLabel}.
${GROUNDING}
${UNTRUSTED_NOTICE}
All the developments below were delivered to the user in that period. Write one combined note of at most 3 short sentences that covers the whole set: what changed overall for this ambition, then the one thing the user should do or watch next. Do not list the developments one by one. Use only the developments below; if they do not support a concrete action, say what to keep watching instead. No lists, no markdown, no links. Address the user as "you". Write in ${input.language}.

Ambition: ${sanitizeUntrusted(input.ambition, 200)}
Developments (news content): ${untrusted('developments', JSON.stringify(entries))}`,
    PeriodSummarySchema,
    { temperature: 0.2, maxOutputTokens: 600 },
  );
  return result.summary;
}

// ---------------------------------------------------------------
// Voice session summary
// ---------------------------------------------------------------
const SessionSummarySchema = z.object({
  summary: z.string(),
  key_points: z.array(z.string()).max(6),
  next_steps: z
    .array(z.object({ title: z.string(), description: z.string(), priority: z.enum(['high', 'medium', 'next']) }))
    .max(5),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export function summarizeSession(transcript: Array<{ role: 'user' | 'agent'; text: string }>): Promise<SessionSummary> {
  const lines = transcript.map((t) => `${t.role === 'user' ? 'User' : 'Agent'}: ${t.text}`).join('\n');
  return generateStructured(
    'summarizeSession',
    `Summarize this voice conversation between a user and the Ambition Gazette briefing agent.
${GROUNDING}
Only include key points and next steps that were actually discussed or explicitly agreed in the conversation. If nothing actionable was discussed, return an empty next_steps array. summary is 2 to 3 sentences.

Conversation:
${lines}`,
    SessionSummarySchema,
    { temperature: 0.1 },
  );
}

// ---------------------------------------------------------------
// "What must stay true?": candidate assumptions the person may accept. Never stored without their action.
// ---------------------------------------------------------------
export const ASSUMPTION_AREAS = ['market', 'cost', 'competition', 'regulation', 'timing', 'funding', 'skills'] as const;

const AssumptionSuggestionsSchema = z.object({
  suggestions: z
    .array(z.object({ area: z.enum(ASSUMPTION_AREAS), statement: z.string().min(5).max(300) }))
    .max(6),
});
export type AssumptionSuggestion = z.infer<typeof AssumptionSuggestionsSchema>['suggestions'][number];

export async function suggestAssumptions(input: {
  ambition: { title: string; description: string | null; horizon: string | null; geography: string | null };
  existing: string[];
  language: string;
}): Promise<AssumptionSuggestion[]> {
  const clean = (value: string | null | undefined, max: number) => sanitizeUntrusted(value, max);
  const result = await generateStructured(
    'suggestAssumptions',
    `You help one person state what must stay true for their plan to work, so that real-world news can later be tested against it.
${GROUNDING}
${UNTRUSTED_NOTICE}
Return 4 to 6 candidate assumptions, each in a different area (${ASSUMPTION_AREAS.join(', ')}). Each statement is one plain sentence in ${input.language} describing a condition in the outside world that the plan quietly depends on and that is outside the person's control: a rule or policy, a price or cost, demand or hiring, competition, funding, or availability of something they need. A news report must be able to confirm it or show it has changed. Write it as a fact about the world ("Employers in India keep hiring junior engineers", "Rooftop solar subsidies continue through 2027"), never as something the person will do, learn, achieve or feel. Never write about the person's own skills, effort, grades, results or timeline ("I will graduate", "I will outperform other candidates", "I will get the job in 12 months" are wrong because no news can ever contradict them). Do not state numbers, prices or dates that are not in the input. Do not repeat or rephrase an existing assumption. These are candidates for the person to accept or edit, not facts.

Ambition: ${JSON.stringify({ title: clean(input.ambition.title, 200), description: clean(input.ambition.description, 500), horizon: clean(input.ambition.horizon, 80), geography: clean(input.ambition.geography, 120) })}
Existing assumptions (JSON): ${JSON.stringify(input.existing.map((e) => clean(e, 240)))}`,
    AssumptionSuggestionsSchema,
    { temperature: 0.4 },
  );
  // The prompt asks for conditions in the world; this drops any statement that still slips through about the person themselves.
  return result.suggestions.filter((s) => !aboutThePerson(s.statement));
}

// ---------------------------------------------------------------
// "What should I do about it?": one concrete next action for an assumption the evidence is pressing on.
// The model may decline (needs_action false); the caller shows nothing then. Never stored without the person's click.
// ---------------------------------------------------------------
const ActionAdviceSchema = z.object({
  needs_action: z.boolean(),
  title: z.string().min(5).max(160),
  why_now: z.string().min(5).max(400),
  first_step: z.string().min(5).max(300),
  expected_outcome: z.string().min(5).max(300),
  priority: z.enum(['medium', 'high', 'urgent']),
  due_in_days: z.number().int().min(1).max(14),
});
export type ActionAdvice = z.infer<typeof ActionAdviceSchema>;

export interface AdviceOutcome { title: string; status: string; result: string | null; blocker: string | null; expected?: string | null; expectation?: 'met' | 'partly' | 'not_met' | null }
const EXPECTATION_TEXT = { met: 'met', partly: 'partly', not_met: 'not met' } as const;

/** The part of the advisor prompt that shows the person's own results; empty without any. Shared with the replay script so they cannot drift. */
export function outcomesPromptSection(outcomes: AdviceOutcome[] | undefined): string {
  if (!outcomes?.length) return '';
  const shown = outcomes.slice(0, 5).map((o) => ({
    action: sanitizeUntrusted(o.title, 160), status: o.status, result: sanitizeUntrusted(o.result, 300), blocker: sanitizeUntrusted(o.blocker, 200),
    ...(o.expectation ? { person_expected: sanitizeUntrusted(o.expected, 300), turned_out: EXPECTATION_TEXT[o.expectation] } : {}),
  }));
  return `
What this person already did about this assumption, in their own words, newest first. Build on what they learned. Do not propose again an action they completed unless the evidence above is clearly newer than it. Do not repeat an approach that was blocked or dropped unless its blocker is gone. Where person_expected and turned_out are given, the person expected that result and says it turned out as stated; learn from any gap. Propose the next step that follows from their result: ${untrusted('outcomes', sanitizeUntrusted(JSON.stringify(shown), 1800))}`;
}

export async function adviseAction(input: {
  ambition: { title: string; description: string | null; horizon: string | null; geography: string | null };
  assumption: string;
  verdict: 'under_pressure' | 'mixed' | 'early_signal';
  events: Array<{ headline: string; effect: string; reason: string; outlets: number; articles: number; firstReported: string; confidence: number }>;
  /** What the person already did about this assumption, in their own words (newest first). */
  outcomes?: AdviceOutcome[];
  /** A fixed extra instruction appended to the prompt; used only by the outcome A/B evaluation. */
  extraNote?: string;
  language: string;
}): Promise<ActionAdvice | null> {
  const clean = (value: string | null | undefined, max: number) => sanitizeUntrusted(value, max);
  const result = await generateStructured(
    'adviseAction',
    `You advise one person whose plan depends on an assumption that real news is now pressing on. Propose the single most useful next action for THEM, specific to their ambition, doable within the stated days.
${GROUNDING}
${UNTRUSTED_NOTICE}
Set needs_action to false when the evidence is too weak, too general or too far from this ambition to justify any action (for example one outlet, an opinion, or a topic that only sounds related); then fill the other fields with a short placeholder. Otherwise: title is an imperative action ("Ask two installers whether..."), why_now is one or two plain sentences in ${input.language} that cite what was reported (name the change and the evidence, not generalities), first_step is the very first thing to do today, expected_outcome is the decision or fact the action produces. The action must be something the person does in their own business or plan (ask a customer, supplier or expert a specific question, re-run their own pricing or numbers, test an option, change a commitment); reading, reviewing or monitoring the news is NOT an action, they already have the evidence. Name the concrete thing (who to ask, which figure to recompute, which option to compare). Do not recommend giving up the ambition. Do not state numbers, dates, rules or prices that are not in the input. Prefer an action that checks or tests the assumption before one that changes the plan, unless several independent outlets report a firm decision. verdict "under_pressure" means the independent evidence mostly challenges the assumption; "mixed" means it is split; "early_signal" means a challenging report that independent outlets have not yet confirmed, so propose only a cheap check of the assumption (a question to ask, a figure to recompute), never a change to the plan, and decline if even that is not justified. priority urgent only for a formally decided change reported by three or more outlets.

Ambition: ${JSON.stringify({ title: clean(input.ambition.title, 200), description: clean(input.ambition.description, 500), horizon: clean(input.ambition.horizon, 80), geography: clean(input.ambition.geography, 120) })}
Assumption: ${JSON.stringify(clean(input.assumption, 300))}
Verdict: ${input.verdict}
Independent evidence events (JSON; each is one event, echoes already merged): ${untrusted('events', clean(JSON.stringify(input.events.slice(0, 5).map((e) => ({ ...e, headline: clean(e.headline, 200), reason: clean(e.reason, 300) }))), 2400))}${outcomesPromptSection(input.outcomes)}${input.extraNote ? `\n${input.extraNote}` : ''}`,
    ActionAdviceSchema,
    { temperature: 0.3 },
  );
  return result.needs_action ? result : null;
}

// ---------------------------------------------------------------
// Market factors: extracted from real text instead of curated by hand
// ---------------------------------------------------------------
const ExtractedFactorsSchema = z.object({
  factors: z.array(z.object({
    name: z.string().min(3).max(100),
    category: z.string().min(3).max(40),
    mechanism: z.string().min(5).max(200),
  })).max(3),
});
export type ExtractedFactor = z.infer<typeof ExtractedFactorsSchema>['factors'][number];

/**
 * Names the 1-3 broad external conditions (market factors) a piece of text is about or depends on: "Import duties and tariffs",
 * not "India raises duty on solar cells". Known factor names are passed so the model reuses them word for word; the caller still
 * resolves every name by embedding, so a differently worded duplicate merges instead of creating a second node.
 */
export async function extractFactors(input: { kind: 'article' | 'assumption'; text: string; knownFactors: string[] }): Promise<ExtractedFactor[]> {
  const result = await generateStructured(
    'extractFactors',
    `Name the broad external market conditions that the ${input.kind} below is about${input.kind === 'assumption' ? ' or depends on' : ''}. A factor is a reusable condition that many different articles and plans could share (for example "Import duties, tariffs and customs rules", "Interest rates and access to credit"), never a single event, company or number. Return 1 to 3 factors, fewer when only one is clear, and none when the text names no external condition.
${GROUNDING}
${UNTRUSTED_NOTICE}
Prefer a name from the known list, copied exactly. Only invent a new name when none fits. category is one lowercase word or two joined by an underscore (trade_policy, input_costs, demand). mechanism is one plain sentence on how the ${input.kind === 'article' ? 'development moves the factor' : 'assumption rests on the factor'}.

Known factors: ${JSON.stringify(input.knownFactors.slice(0, 60))}
Text: ${untrusted('text', sanitizeUntrusted(input.text, 1200))}`,
    ExtractedFactorsSchema,
    { temperature: 0 },
  );
  return result.factors;
}

const FactorLinksSchema = z.object({
  links: z.array(z.object({ other: z.string(), direction: z.enum(['moves_other', 'moved_by_other']), mechanism: z.string().min(5).max(200) })).max(2),
});

/**
 * For a newly created factor, proposes up to two causal links to factors already in the graph. The caller keeps only links whose
 * `other` is an exact existing name, stores them as unreviewed model proposals, and gives them a low fixed weight.
 */
export async function proposeFactorLinks(input: { factor: string; others: string[] }): Promise<z.infer<typeof FactorLinksSchema>['links']> {
  const result = await generateStructured(
    'proposeFactorLinks',
    `Does the market factor "${sanitizeUntrusted(input.factor, 100)}" directly and plainly move, or get moved by, any of the listed factors? Propose at most two links, and none when you are not sure; a wrong causal link is worse than a missing one. other must be copied exactly from the list. direction moves_other means the first factor changes the other; moved_by_other means the other changes the first.
${GROUNDING}
Other factors: ${JSON.stringify(input.others.slice(0, 60))}`,
    FactorLinksSchema,
    { temperature: 0 },
  );
  return result.links;
}
