import crypto from 'crypto';
import { extractFactors, proposeFactorLinks, type ExtractedFactor } from '../ai/tasks';
import { embedText } from '../lib/gemini';
import { createLogger } from '../lib/logger';
import type { RelateService } from '../lib/relate';
import { embeddingText, rankFactors, setEmbedding } from './graphRetrieval';

const log = createLogger('factor-extraction');

/**
 * Market factors grown from real text. The 12 curated factors stay as the backbone; the model names the broad conditions an article
 * or an assumption is about, each name is resolved to an existing factor by embedding (merge) or becomes a new node.
 *
 *   Development -AFFECTS{source:'llm'}-> MarketFactor <-COVERS{source:'llm'}- Assumption
 *   MarketFactor -PROPAGATES_TO{source:'llm', reviewed:false, weight:LLM_EDGE_WEIGHT}-> MarketFactor   (proposed only for new factors)
 */

// Chosen from `npm run eval:extract` (eval/extraction-results.json), free-wording condition, 17 names, author labels: 0.92 gave the most correct
// outcomes (76.5%, no duplicates, 23.5% wrong merges); 0.90 over-merged (41% wrong), 0.94 made duplicates (35%). A category-match rule only made it worse.
// shortcut: n is tiny and the labels are ours; re-run the sweep when the embedding model or the factor set changes.
export const MERGE_FLOOR = 0.92;
/** Model-proposed propagation never outweighs a curated edge (curated weights are 0.5 to 0.85). */
export const LLM_EDGE_WEIGHT = 0.4;
/** The model gives no calibrated confidence; a fixed value keeps these edges below judged TESTS evidence. */
export const LLM_AFFECTS_CONFIDENCE = 0.7;
const MAX_DEVELOPMENTS_PER_RUN = 20;

export interface FactorDeps {
  extract: typeof extractFactors;
  propose: typeof proposeFactorLinks;
  embed: (text: string) => Promise<number[]>;
}
export const defaultFactorDeps: FactorDeps = { extract: extractFactors, propose: proposeFactorLinks, embed: (t) => embedText(t, 'document') };

const factorId = (name: string) => `mf_x_${crypto.createHash('sha1').update(name.trim().toLowerCase()).digest('hex').slice(0, 12)}`;

/** Merges a named factor into the existing node it matches, or creates a new embedded node. */
export async function resolveFactor(relate: RelateService, f: ExtractedFactor, deps: Pick<FactorDeps, 'embed'> = defaultFactorDeps): Promise<{ id: string; created: boolean }> {
  const vector = await deps.embed(embeddingText({ name: f.name, category: f.category }));
  const best = rankFactors(relate, vector)[0];
  if (best && best.score >= MERGE_FLOOR) return { id: best.id, created: false };
  const id = factorId(f.name);
  relate.executeWrite(
    "MERGE (m:MarketFactor {id: $id}) ON CREATE SET m.name = $name, m.category = $category, m.source = 'extracted'",
    { id, name: f.name.trim(), category: f.category.trim().toLowerCase().replace(/\s+/g, '_') }
  );
  setEmbedding(relate, 'MarketFactor', id, vector);
  return { id, created: true };
}

/** Unreviewed model proposals for a new factor. Only exact names of existing factors count; an existing edge (curated or not) is never overwritten. */
async function linkNewFactor(relate: RelateService, id: string, name: string, deps: Pick<FactorDeps, 'propose'>): Promise<void> {
  const others = relate.query<{ id: string; name: string }>('MATCH (m:MarketFactor) WHERE m.id <> $id RETURN m.id AS id, m.name AS name', { id });
  const byName = new Map(others.map((o) => [o.name, o.id]));
  for (const l of await deps.propose({ factor: name, others: others.map((o) => o.name) })) {
    const other = byName.get(l.other);
    if (!other) continue;
    const [from, to] = l.direction === 'moves_other' ? [id, other] : [other, id];
    relate.executeWrite(
      `MATCH (s:MarketFactor {id: $from}), (t:MarketFactor {id: $to})
       MERGE (s)-[r:PROPAGATES_TO]->(t)
       ON CREATE SET r.mechanism = $mechanism, r.weight = $w, r.evidenceTier = 'model_proposed', r.source = 'llm', r.reviewed = false`,
      { from, to, mechanism: l.mechanism, w: LLM_EDGE_WEIGHT }
    );
  }
}

/** Names, resolves and (for new factors) proposes links. Returns each distinct factor once with the model's mechanism. */
export async function extractAndResolve(relate: RelateService, kind: 'article' | 'assumption', text: string, deps: FactorDeps = defaultFactorDeps): Promise<Array<{ id: string; mechanism: string }>> {
  const known = relate.query<{ name: string }>('MATCH (m:MarketFactor) RETURN m.name AS name ORDER BY m.name').map((r) => r.name);
  const out = new Map<string, string>();
  for (const f of await deps.extract({ kind, text, knownFactors: known })) {
    const { id, created } = await resolveFactor(relate, f, deps);
    if (created) await linkNewFactor(relate, id, f.name.trim(), deps).catch((err) => log.warn('could not propose factor links', { factor: f.name, err }));
    if (!out.has(id)) out.set(id, f.mechanism);
  }
  return [...out].map(([id, mechanism]) => ({ id, mechanism }));
}

/** Writes Development -AFFECTS-> factor for every real development not yet processed, those a person is shown first, then the newest. A failure is logged and retried on the next run. */
async function extractDevelopmentFactors(relate: RelateService, deps: FactorDeps): Promise<number> {
  const rows = relate.query<{ id: string; headline: string; summary: string | null }>(
    `MATCH (d:Development) WHERE d.factorsExtractedAt IS NULL AND d.headline IS NOT NULL AND d.headline <> ''
     OPTIONAL MATCH (:Founder)-[seen:SAW {shown: true}]->(d)
     WITH d, count(seen) AS shown
     RETURN d.id AS id, d.headline AS headline, d.summary AS summary ORDER BY shown DESC, d.publishedAt DESC LIMIT ${MAX_DEVELOPMENTS_PER_RUN}`
  );
  let written = 0;
  for (const d of rows) {
    try {
      // The model-written summary (from the article's full text, when it could be read) says more than the headline alone.
      const factors = await extractAndResolve(relate, 'article', d.summary ? `${d.headline}. ${d.summary}` : d.headline, deps);
      relate.transaction((tx) => {
        for (const f of factors) {
          tx.query(
            `MATCH (d:Development {id: $id}), (m:MarketFactor {id: $f})
             MERGE (d)-[r:AFFECTS]->(m)
             ON CREATE SET r.mechanism = $mechanism, r.confidence = $c, r.evidenceTier = 'inferred_consequence', r.effect = 'unknown', r.source = 'llm'`,
            { id: d.id, f: f.id, mechanism: f.mechanism, c: LLM_AFFECTS_CONFIDENCE }
          );
        }
        tx.query('MATCH (d:Development {id: $id}) SET d.factorsExtractedAt = $now', { id: d.id, now: new Date().toISOString() });
        return null;
      });
      written += factors.length;
    } catch (err) {
      log.warn('could not extract factors for a development', { developmentId: d.id, err });
    }
  }
  return written;
}

let running: Promise<number> | null = null;
/** One run at a time: every sync triggers this in the background, and two overlapping runs would extract the same article twice. */
export function backfillDevelopmentFactors(relate: RelateService, deps: FactorDeps = defaultFactorDeps): Promise<number> {
  running ??= extractDevelopmentFactors(relate, deps).finally(() => { running = null; });
  return running;
}
