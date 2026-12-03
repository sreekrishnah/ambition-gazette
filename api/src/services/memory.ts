import { MemoryRow, MemorySource, MemoryType } from '../domain/types';
import { embedText } from '../lib/gemini';
import { createLogger } from '../lib/logger';
import { errors } from '../lib/errors';
import { memoryStore, MemoryMatch } from './memoryStore';

export type { MemoryMatch };

const log = createLogger('memory');

// Topics with these prefixes are matched by exact id/domain, so they carry no embedding.
const EXACT_PREFIXES = ['story:', 'development:', 'source:'] as const;

export function normalizeTopic(topic: string): string {
  return topic.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isExactTopic(topic: string): boolean {
  return EXACT_PREFIXES.some((p) => topic.startsWith(p));
}

export interface RememberInput {
  userId: string;
  type: MemoryType;
  topic: string;
  content?: string;
  strength?: number;
  confidence?: number;
  source: MemorySource;
  validUntil?: Date | null;
  structured?: Record<string, unknown>;
  priority?: number;
  // Pass when the caller already embedded the topic (batch onboarding) to avoid extra calls.
  embedding?: number[];
}

/**
 * Creates or updates the single active memory for (user, type, topic) as a Memory node in Relate. Semantic topics are embedded;
 * if embedding fails nothing is written.
 */
export async function remember(input: RememberInput): Promise<MemoryRow> {
  const topic = input.type === 'identity' ? input.topic.trim().toLowerCase() : normalizeTopic(input.topic);
  const content = input.content?.trim() || topic;
  const existing = memoryStore.find(input.userId, input.type, topic);

  const needsEmbedding = !isExactTopic(topic) && input.type !== 'identity';
  const embedding = needsEmbedding ? (input.embedding ?? (await embedText(topic, 'query'))) : undefined;
  const fields = {
    content,
    strength: input.strength,
    confidence: input.confidence,
    source: input.source,
    valid_until: input.validUntil ? input.validUntil.toISOString() : null,
    structured_value: input.structured ?? null,
    priority: input.priority,
    embedding,
  };

  if (existing) {
    const row = memoryStore.update(input.userId, existing.id, fields);
    if (!row) throw errors.notFound('Memory item');
    memoryStore.addEvent(input.userId, row.id, { type: 'UPDATE', oldValue: existing.content, newValue: content, source: input.source });
    log.info('memory updated', { userId: input.userId, type: input.type, topic });
    return row;
  }

  const row = memoryStore.insert(input.userId, input.type, topic, fields);
  memoryStore.addEvent(input.userId, row.id, { type: 'CREATE', oldValue: null, newValue: content, source: input.source });
  log.info('memory created', { userId: input.userId, type: input.type, topic });
  return row;
}

function isLive(row: MemoryRow, now = new Date()): boolean {
  return row.status === 'active' && (!row.valid_until || new Date(row.valid_until) > now);
}

export async function listMemory(userId: string, types?: MemoryType[]): Promise<MemoryRow[]> {
  return memoryStore.list(userId, types);
}

// Active, unexpired memory. A single user's memory is small, so it is loaded whole for rule evaluation.
export async function getActiveMemory(userId: string): Promise<MemoryRow[]> {
  const now = new Date();
  return memoryStore.list(userId).filter((r) => isLive(r, now));
}

export async function retrieveSimilarMemory(userId: string, embedding: number[], limit = 10): Promise<MemoryMatch[]> {
  return memoryStore.match(userId, embedding, limit);
}

export async function getIdentity(userId: string): Promise<Record<string, string>> {
  const rows = (await getActiveMemory(userId)).filter((r) => r.memory_type === 'identity');
  const identity: Record<string, string> = {};
  for (const row of rows) if (row.topic) identity[row.topic] = row.content;
  return identity;
}

export async function setMemoryStatus(userId: string, id: string, status: 'active' | 'archived'): Promise<MemoryRow> {
  const row = memoryStore.setStatus(userId, id, status);
  if (!row) throw errors.notFound('Memory item');
  memoryStore.addEvent(userId, row.id, { type: status === 'active' ? 'RESTORE' : 'ARCHIVE', oldValue: null, newValue: null, source: 'explicit' });
  return row;
}

export async function deleteMemory(userId: string, id: string): Promise<void> {
  if (!memoryStore.remove(userId, id)) throw errors.notFound('Memory item');
}

// Marks expired temporary memory as archived so listings stay accurate.
export async function archiveExpiredMemory(): Promise<number> {
  return memoryStore.expire();
}

export function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}
