import { EMBEDDING_DIMENSIONS } from '../../src/config/env';
import type { RelateService } from '../../src/lib/relate';
import { writeAction } from '../../src/services/actionNodes';
import { liveFounderId, parseVector, writeUserGraph as writeGraph, type ActionRow, type SyncInput as GraphInput, type SyncSummary } from '../../src/services/graphSync';

/** A plan to seed in a test. In the app an ambition is created by onboarding (services/ambitions.ts), not by sync, so the fixture writes the node itself. */
export interface SeedAmbition {
  id: string;
  title: string;
  horizon?: string | null;
  description?: string | null;
  geography?: string | null;
  status?: string;
  priority?: number;
  created_at?: string;
  updated_at?: string | null;
  expires_at?: string | null;
  embedding?: string | number[] | null;
}
export type SyncInput = GraphInput & { ambitions?: SeedAmbition[]; actions?: ActionRow[] };

/** Writes the person and their ambition nodes. */
export function seedAmbitions(relate: RelateService, userId: string, ambitions: SeedAmbition[], name = 'You'): void {
  const fid = liveFounderId(userId);
  relate.executeWrite(`MERGE (f:Founder {id: $fid}) SET f.ownerUserId = $uid, f.name = $name, f.industry = 'Your plan'`, { fid, uid: userId, name });
  for (const x of ambitions) {
    relate.executeWrite(
      `MATCH (f:Founder {id: $fid})
       MERGE (a:Ambition {id: $id})
       SET a.title = $title, a.description = $description, a.horizon = $horizon, a.geography = $geography, a.status = $status, a.priorityRank = $rank,
           a.priority = 'normal', a.createdAt = $created, a.updatedAt = $updated, a.ownerUserId = $owner, a.expiresAt = $expires
       MERGE (f)-[:PURSUES]->(a)`,
      {
        fid, id: `amb_${x.id}`, title: x.title, description: x.description ?? '', horizon: x.horizon ?? '', geography: x.geography ?? '', status: x.status ?? 'active',
        rank: x.priority ?? 2, created: x.created_at ?? '', updated: x.updated_at ?? x.created_at ?? '', owner: userId, expires: x.expires_at ?? '',
      },
    );
    const vec = parseVector(x.embedding);
    if (vec) relate.executeWrite(`MATCH (a:Ambition {id: $id}) SET a.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`, { id: `amb_${x.id}`, v: vec });
  }
}

/** Writes the person, their ambition nodes and then the rest of the user graph, as a test fixture. */
export function writeUserGraph(relate: RelateService, input: SyncInput): SyncSummary {
  const { ambitions = [], actions = [], ...rest } = input;
  seedAmbitions(relate, input.userId, ambitions, input.name);
  const summary = writeGraph(relate, rest);
  relate.transaction((tx) => { for (const a of actions) writeAction(tx, a, input.userId); return null; });
  return summary;
}
