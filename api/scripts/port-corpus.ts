// One-off: copies the news corpus (stories, developments, outlets and articles) of the last N days, plus memory, ambitions and profiles, from the old Postgres tables into Relate.
// Reads DATABASE_URL, writes RELATE_DATABASE_PATH (stop the API first: Relate has one writer). Safe to run again: anything already copied is skipped.
// Usage: npm run port:corpus [-- --days 20] [--dry-run]
import dotenv from 'dotenv';
import { Client } from 'pg';
import { EMBEDDING_DIMENSIONS } from '../src/config/env';
import { MemorySource } from '../src/domain/types';
import { NewsArticle } from '../src/lib/news';
import { getRelate } from '../src/lib/relate';
import { corpus } from '../src/services/corpus';
import { ensureUserSynced, parseVector } from '../src/services/graphSync';
import { supabase } from '../src/lib/supabase';
import { memoryStore } from '../src/services/memoryStore';

dotenv.config();

type Row = Record<string, unknown>;
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const iso = (v: unknown): string => new Date(v as string).toISOString();

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const days = Number(args[args.indexOf('--days') + 1]) || 20;
  const dryRun = args.includes('--dry-run');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');
  const since = new Date(Date.now() - days * 86_400_000).toISOString();

  const pg = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await pg.connect();
  try {
    const devs = (await pg.query<Row>('SELECT * FROM developments WHERE occurred_at >= $1 ORDER BY occurred_at', [since])).rows;
    const storyIds = [...new Set(devs.map((d) => d.story_id as string))];
    const stories = (await pg.query<Row>('SELECT * FROM stories WHERE id = ANY($1::uuid[])', [storyIds])).rows;
    const sources = (
      await pg.query<Row>(
        `SELECT ss.story_id, ss.development_id, ss.url, ss.title, ss.publisher, ss.published_at, ss.snippet,
                a.language, a.source_country, a.image_url, a.gdelt_query
         FROM story_sources ss LEFT JOIN articles a ON a.id = ss.article_id
         WHERE ss.story_id = ANY($1::uuid[]) AND (ss.development_id IS NULL OR ss.development_id = ANY($2::uuid[]))`,
        [storyIds, devs.map((d) => d.id)],
      )
    ).rows;
    console.log(`since ${since}: ${stories.length} stories, ${devs.length} developments, ${sources.length} article links in Postgres`);
    if (dryRun) return;

    const relate = getRelate();
    const known = (label: string, key: string, value: string): boolean => relate.query(`MATCH (n:${label} {${key}: $v}) RETURN n.id AS id LIMIT 1`, { v: value }).length > 0;
    const storyIdByOld = new Map<string, string>();
    let newStories = 0;
    let newDevs = 0;
    let skipped = 0;

    for (const s of stories) {
      const vector = parseVector(s.embedding as string | null);
      if (!vector || vector.length !== EMBEDDING_DIMENSIONS) { skipped += 1; continue; }
      const existing = relate.query<{ id: string }>('MATCH (n:Story {canonicalKey: $v}) RETURN n.id AS id LIMIT 1', { v: s.canonical_key as string })[0];
      if (existing) { storyIdByOld.set(s.id as string, existing.id.replace(/^story_/, '')); continue; }
      const created = corpus.createStory({
        canonicalKey: s.canonical_key as string,
        title: s.title as string,
        summary: str(s.summary),
        category: str(s.category),
        geography: str(s.geography),
        entities: Array.isArray(s.entities_json) ? (s.entities_json as string[]) : [],
        firstSeenAt: iso(s.first_seen_at),
        embedding: vector,
      });
      corpus.touchStory(created.id, { summary: str(s.summary), lastUpdatedAt: iso(s.last_updated_at), embedding: vector });
      storyIdByOld.set(s.id as string, created.id);
      newStories += 1;
    }

    const devIdByOld = new Map<string, string>();
    for (const d of devs) {
      const storyId = storyIdByOld.get(d.story_id as string);
      const vector = parseVector(d.embedding as string | null);
      if (!storyId || !vector || vector.length !== EMBEDDING_DIMENSIONS) { skipped += 1; continue; }
      const existing = relate.query<{ id: string }>('MATCH (n:Development {canonicalEventKey: $v}) RETURN n.id AS id LIMIT 1', { v: d.canonical_event_key as string })[0];
      if (existing) { devIdByOld.set(d.id as string, existing.id.replace(/^dev_/, '')); continue; }
      devIdByOld.set(
        d.id as string,
        corpus.addDevelopment({
          storyId,
          canonicalEventKey: d.canonical_event_key as string,
          headline: d.headline as string,
          summary: str(d.summary),
          developmentType: str(d.development_type, 'UPDATED'),
          continuity: str(d.continuity, 'updated'),
          occurredAt: iso(d.occurred_at),
          worldSignificance: Number(d.world_significance ?? 0),
          significanceReason: str(d.significance_reason),
          whatChanged: str(d.what_changed, str(d.summary)),
          previousState: str(d.previous_state) || null,
          newState: str(d.new_state, str(d.summary)),
          embedding: vector,
        }),
      );
      newDevs += 1;
    }

    let links = 0;
    for (const r of sources) {
      const storyId = storyIdByOld.get(r.story_id as string);
      if (!storyId || !r.url || !r.title) continue;
      const devId = r.development_id ? devIdByOld.get(r.development_id as string) ?? null : null;
      if (r.development_id && !devId) continue;
      const article: NewsArticle = {
        url: r.url as string,
        title: r.title as string,
        snippet: str(r.snippet) || null,
        publisher: str(r.publisher, 'Unknown'),
        publishedAt: new Date((r.published_at as string) ?? since),
        language: str(r.language) || null,
        country: str(r.source_country) || null,
        imageUrl: str(r.image_url) || null,
        query: str(r.gdelt_query),
      };
      corpus.addSource(article);
      corpus.attachSource(storyId, devId, article);
      links += 1;
    }
    console.log(`copied ${newStories} stories, ${newDevs} developments, ${links} article links (${skipped} skipped: no embedding)`);

    // What each person told the system they care about moves too, as Memory nodes.
    const memories = (await pg.query<Row>("SELECT * FROM user_memory WHERE status = 'active' AND (valid_until IS NULL OR valid_until > now())")).rows;
    let moved = 0;
    for (const m of memories) {
      const userId = m.user_id as string;
      const topic = m.topic as string | null;
      if (!topic || memoryStore.find(userId, m.memory_type as string, topic)) continue;
      const embedding = parseVector(m.embedding as string | null) ?? undefined;
      memoryStore.insert(userId, m.memory_type as string, topic, {
        content: m.content as string,
        strength: m.strength === null ? undefined : Number(m.strength),
        confidence: m.confidence === null ? undefined : Number(m.confidence),
        source: (m.source as MemorySource | null) ?? undefined,
        valid_until: m.valid_until ? iso(m.valid_until) : null,
        structured_value: (m.structured_value as Record<string, unknown> | null) ?? null,
        priority: m.priority === null ? undefined : Number(m.priority),
        embedding,
      });
      moved += 1;
    }
    console.log(`copied ${moved} memories`);

    // Ambitions, their context and each person's profile are the rest of the core data that still sat in Postgres.
    for (const table of ['ambition_context', 'user_intelligence_profiles']) {
      const rows = (await pg.query<Row>(`SELECT * FROM ${table}`)).rows;
      if (rows.length === 0) continue;
      const { error } = await supabase.from(table).upsert(rows, { onConflict: 'id' });
      if (error) throw new Error(`${table}: ${error.message}`);
      console.log(`copied ${rows.length} rows of ${table}`);
    }
    for (const userId of new Set((await pg.query<{ user_id: string }>('SELECT DISTINCT user_id FROM user_intelligence_profiles')).rows.map((r) => r.user_id))) {
      await ensureUserSynced(userId, true);
    }
  } finally {
    await pg.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
