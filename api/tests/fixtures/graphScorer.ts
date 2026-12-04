import { closeRelate, initRelate } from '../../src/lib/relate';
import { RelevanceInput } from '../../src/domain/relevance';
import { scoreInGraph } from '../../src/services/graphScoring';

/**
 * Gives a decideRelevance input the real scorer: the development and the ambition are written to an in-memory Relate store, because the
 * score reads Ambition.priorityRank and Development.occurredAt from the nodes.
 */
export function withScorer(input: Omit<RelevanceInput, 'scorer'>): RelevanceInput {
  closeRelate();
  const relate = initRelate({ dbPath: ':memory:' });
  relate.executeWrite('MERGE (d:Development {id: $id}) SET d.occurredAt = $at', { id: `dev_${input.development.developmentId}`, at: input.development.occurredAt });
  if (input.ambition) relate.executeWrite('MERGE (a:Ambition {id: $id}) SET a.priorityRank = $rank', { id: `amb_${input.ambition.id}`, rank: input.ambition.priority });
  return { ...input, scorer: (args) => scoreInGraph(relate, args) };
}
