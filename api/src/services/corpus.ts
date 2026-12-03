import crypto from 'crypto';
import { independentSourceCount } from '../domain/sources';
import { EMBEDDING_DIMENSIONS } from '../config/env';
import { getRelate, RelateService } from '../lib/relate';
import { NewsArticle } from '../lib/news';
import { STORY_INDEX } from './graphRetrieval';

/**
 * The news corpus lives in Relate as a graph, not as rows:
 *
 *   (Source)-[:ABOUT]->(Story)<-[:PART_OF]-(Development)-[:CITED_BY]->(Source)
 *
 * A Source is one article (its address is its identity). A Story is a persistent real-world event, a Development is one meaningful update to
 * it. This is the same shape the analysis layer (ledger, exposure, what-if) already reads, so nothing has to be copied into it. Callers use
 * plain uuids; the graph ids are `story_<uuid>`, `dev_<uuid>` and `src_<hash of the address>`.
 */

const STORY = 'story_';
const DEV = 'dev_';
const MAX_NEIGHBOURS = 4;

const evidenceStrength = (publishers: number): string => (publishers >= 3 ? 'widely_reported' : publishers === 2 ? 'corroborated' : 'single_source');
const sourceId = (url: string): string => `src_${crypto.createHash('sha1').update(url).digest('hex').slice(0, 16)}`;
const strip = (id: string, prefix: string): string => (id.startsWith(prefix) ? id.slice(prefix.length) : id);

export interface StoryRecord {
  id: string;
  title: string;
  summary: string | null;
  category: string | null;
  geography: string | null;
  status: string;
  entities: string[];
  firstSeenAt: string;
  lastUpdatedAt: string;
  embedding: number[] | null;
}

export interface DevelopmentRecord {
  id: string;
  storyId: string;
  headline: string;
  summary: string | null;
  whatChanged: string;
  previousState: string | null;
  newState: string | null;
  continuity: string | null;
  occurredAt: string;
  worldSignificance: number | null;
  significanceReason: string | null;
  evidenceStrength: string | null;
  sourceCount: number;
  independentSourceCount: number;
  embedding: number[] | null;
}

export interface SourceRecord {
  developmentId: string | null;
  storyId: string;
  url: string;
  title: string | null;
  publisher: string | null;
  publishedAt: string | null;
  imageUrl: string | null;
}

/** A development with the story it belongs to and the outlets that reported it. */
export interface DevelopmentView extends DevelopmentRecord {
  story: StoryRecord | null;
  sources: Array<{ publisher: string | null; title: string | null }>;
}

export interface NewStory {
  canonicalKey: string;
  title: string;
  summary: string;
  category: string;
  geography: string;
  entities: string[];
  firstSeenAt: string;
  embedding: number[];
}

export interface NewDevelopment {
  storyId: string;
  canonicalEventKey: string;
  headline: string;
  summary: string;
  developmentType: string;
  continuity: string;
  occurredAt: string;
  worldSignificance: number;
  significanceReason: string;
  whatChanged: string;
  previousState: string | null;
  newState: string;
  embedding: number[];
}

type Row = Record<string, unknown>;

function vector(value: unknown): number[] | null {
  const raw = Array.isArray(value) ? value : (value as { values?: unknown } | null)?.values;
  return Array.isArray(raw) ? (raw as number[]) : null;
}

function checkVector(v: number[], what: string): void {
  if (v.length !== EMBEDDING_DIMENSIONS) throw new Error(`${what} has ${v.length} dimensions, expected ${EMBEDDING_DIMENSIONS}`);
}

const cosine = (a: number[], b: number[]): number => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

const toStory = (p: Row): StoryRecord => ({
  id: strip(String(p.id), STORY),
  title: String(p.title ?? ''),
  summary: (p.summary as string) || null,
  category: (p.category as string) || null,
  geography: (p.geography as string) || null,
  status: String(p.status ?? 'active'),
  entities: typeof p.entities === 'string' ? (JSON.parse(p.entities) as string[]) : [],
  firstSeenAt: String(p.firstSeenAt ?? ''),
  lastUpdatedAt: String(p.lastUpdatedAt ?? ''),
  embedding: vector(p.embedding),
});

const toDevelopment = (p: Row, storyId: string): DevelopmentRecord => ({
  id: strip(String(p.id), DEV),
  storyId: strip(storyId, STORY),
  headline: String(p.headline ?? ''),
  summary: (p.summary as string) || null,
  whatChanged: String(p.whatChanged ?? ''),
  previousState: (p.previousState as string) || null,
  newState: (p.newState as string) || null,
  continuity: (p.continuity as string) || null,
  occurredAt: String(p.occurredAt ?? ''),
  worldSignificance: typeof p.worldSignificance === 'number' ? p.worldSignificance : null,
  significanceReason: (p.significanceReason as string) || null,
  evidenceStrength: (p.evidenceTier as string) || null,
  sourceCount: Number(p.sourceCount ?? 0),
  independentSourceCount: Number(p.independentSourceCount ?? 0),
  embedding: vector(p.embedding),
});

export function createCorpus(relate: () => RelateService = getRelate) {
  const read = <T = Row>(cypher: string, params?: Record<string, never> | Record<string, unknown>): T[] => relate().query<T>(cypher, params as Record<string, never>);
  const write = (cypher: string, params?: Record<string, unknown>): void => void relate().executeWrite(cypher, params as Record<string, never>);

  const properties = (cypher: string, params: Record<string, unknown>): Row[] => read<{ p: Row }>(cypher, params).map((r) => r.p);

  return {
    // ---------------------------------------------------------------- articles (sources)

    /** Which of these addresses are already stored. */
    knownUrls(urls: string[]): Set<string> {
      if (urls.length === 0) return new Set();
      return new Set(read<{ url: string }>('MATCH (s:Source) WHERE s.url IN $urls RETURN s.url AS url', { urls }).map((r) => r.url));
    },

    /** Stores one article once; the same address returns the same id. */
    addSource(article: NewsArticle): string {
      const id = sourceId(article.url);
      write(
        `MERGE (s:Source {id: $id})
         SET s.url = $url, s.title = $title, s.snippet = $snippet, s.publisher = $publisher, s.publishedAt = $at, s.language = $language,
             s.country = $country, s.imageUrl = $image, s.query = $query`,
        { id, url: article.url, title: article.title, snippet: article.snippet ?? '', publisher: article.publisher, at: article.publishedAt.toISOString(),
          language: article.language ?? '', country: article.country ?? '', image: article.imageUrl ?? '', query: article.query ?? '' },
      );
      return id;
    },

    /** Forgets an article that could not be processed, so the next run tries it again. */
    removeSource(url: string): void {
      write('MATCH (s:Source {id: $id}) DETACH DELETE s', { id: sourceId(url) });
    },

    // ---------------------------------------------------------------- stories

    createStory(input: NewStory): StoryRecord {
      checkVector(input.embedding, 'story embedding');
      const id = crypto.randomUUID();
      write(
        `CREATE (s:Story {id: $id, canonicalKey: $key, title: $title, summary: $summary, category: $category, geography: $geography,
                          entities: $entities, status: 'active', firstSeenAt: $first, lastUpdatedAt: $first})
         SET s.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`,
        { id: `${STORY}${id}`, key: input.canonicalKey, title: input.title, summary: input.summary, category: input.category, geography: input.geography,
          entities: JSON.stringify(input.entities), first: input.firstSeenAt, v: input.embedding },
      );
      return this.story(id)!;
    },

    story(id: string): StoryRecord | null {
      const [p] = properties('MATCH (s:Story {id: $id}) RETURN properties(s) AS p', { id: `${STORY}${id}` });
      return p ? toStory(p) : null;
    },

    /** The story the person is looking at, or the ones behind a list of developments. */
    stories(ids: string[]): Map<string, StoryRecord> {
      if (ids.length === 0) return new Map();
      const rows = properties('MATCH (s:Story) WHERE s.id IN $ids RETURN properties(s) AS p', { ids: ids.map((i) => `${STORY}${i}`) });
      return new Map(rows.map((p) => [strip(String(p.id), STORY), toStory(p)]));
    },

    /** Stories closest to a vector and updated since the cutoff, with the state their latest development reports. */
    matchStories(query: number[], limit: number, since: Date): Array<{ id: string; title: string; summary: string | null; latestState: string | null; similarity: number }> {
      checkVector(query, 'query vector');
      const hits = read<{ p: Row; score: number }>(
        `CALL db.index.vector.queryNodes('${STORY_INDEX}', $k, $v) YIELD node, score
         WHERE node.lastUpdatedAt >= $since
         RETURN properties(node) AS p, score ORDER BY score DESC LIMIT $limit`,
        { k: limit * MAX_NEIGHBOURS, v: query, since: since.toISOString(), limit },
      );
      return hits.map(({ p, score }) => {
        const story = toStory(p);
        const latest = this.latestDevelopment(story.id);
        return { id: story.id, title: story.title, summary: story.summary, latestState: latest?.newState ?? null, similarity: 2 * score - 1 };
      });
    },

    /** The story now describes its latest state, so later articles are matched against what is current. */
    touchStory(id: string, patch: { summary: string; lastUpdatedAt: string; embedding: number[] }): void {
      checkVector(patch.embedding, 'story embedding');
      write(
        `MATCH (s:Story {id: $id}) SET s.summary = $summary, s.lastUpdatedAt = $at, s.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`,
        { id: `${STORY}${id}`, summary: patch.summary, at: patch.lastUpdatedAt, v: patch.embedding },
      );
    },

    // ---------------------------------------------------------------- developments

    addDevelopment(input: NewDevelopment): string {
      checkVector(input.embedding, 'development embedding');
      const id = crypto.randomUUID();
      write(
        `MATCH (s:Story {id: $sid})
         CREATE (d:Development {id: $id, canonicalEventKey: $key, headline: $headline, summary: $summary, developmentType: $type, continuity: $continuity,
                                occurredAt: $at, publishedAt: $at, firstReportedAt: $now, worldSignificance: $sig, significanceReason: $reason,
                                whatChanged: $changed, previousState: $prev, newState: $next, sourceCount: 0, independentSourceCount: 0,
                                evidenceTier: 'single_source'})
         SET d.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)
         CREATE (d)-[:PART_OF]->(s)`,
        { sid: `${STORY}${input.storyId}`, id: `${DEV}${id}`, key: input.canonicalEventKey, headline: input.headline, summary: input.summary,
          type: input.developmentType, continuity: input.continuity, at: input.occurredAt, now: new Date().toISOString(), sig: input.worldSignificance,
          reason: input.significanceReason, changed: input.whatChanged, prev: input.previousState ?? '', next: input.newState, v: input.embedding },
      );
      return id;
    },

    /** The development of this story whose meaning is closest to the vector (cosine), for spotting the same event reported again. */
    closestDevelopment(query: number[], storyId: string): { id: string; similarity: number } | null {
      checkVector(query, 'query vector');
      let best: { id: string; similarity: number } | null = null;
      for (const d of this.developmentsOfStory(storyId, { embeddings: true })) {
        if (!d.embedding) continue;
        const similarity = cosine(query, d.embedding);
        if (!best || similarity > best.similarity) best = { id: d.id, similarity };
      }
      return best;
    },

    /** A story's developments, oldest first unless newestFirst; `limit` keeps that many from the chosen end. */
    developmentsOfStory(storyId: string, options: { newestFirst?: boolean; limit?: number; embeddings?: boolean } = {}): DevelopmentRecord[] {
      const order = options.newestFirst ? 'DESC' : 'ASC';
      const rows = properties(
        `MATCH (d:Development)-[:PART_OF]->(:Story {id: $sid}) RETURN properties(d) AS p, d.occurredAt AS at ORDER BY at ${order} LIMIT $limit`,
        { sid: `${STORY}${storyId}`, limit: options.limit ?? 10_000 },
      );
      return rows.map((p) => toDevelopment(options.embeddings ? p : { ...p, embedding: null }, storyId));
    },

    latestDevelopment(storyId: string): DevelopmentRecord | null {
      return this.developmentsOfStory(storyId, { newestFirst: true, limit: 1 })[0] ?? null;
    },

    /** Developments with their story and outlets, newest first. Everything the briefing decides on is here. */
    developments(filter: { since?: Date; until?: Date | null; ids?: string[]; storyId?: string; limit?: number } = {}): DevelopmentView[] {
      const where: string[] = [];
      const params: Record<string, unknown> = { limit: filter.limit ?? 100 };
      if (filter.since) { where.push('d.occurredAt >= $since'); params.since = filter.since.toISOString(); }
      if (filter.until) { where.push('d.occurredAt <= $until'); params.until = filter.until.toISOString(); }
      if (filter.ids) { where.push('d.id IN $ids'); params.ids = filter.ids.map((i) => `${DEV}${i}`); }
      if (filter.storyId) { where.push('s.id = $sid'); params.sid = `${STORY}${filter.storyId}`; }
      const rows = read<{ p: Row; sid: string; sp: Row }>(
        `MATCH (d:Development)-[:PART_OF]->(s:Story) ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         RETURN properties(d) AS p, s.id AS sid, properties(s) AS sp ORDER BY d.occurredAt DESC LIMIT $limit`,
        params,
      );
      const sources = this.sourcesOfDevelopments(rows.map((r) => strip(String(r.p.id), DEV)));
      return rows.map((r) => {
        const dev = toDevelopment(r.p, r.sid);
        return { ...dev, story: toStory(r.sp), sources: (sources.get(dev.id) ?? []).map((s) => ({ publisher: s.publisher, title: s.title })) };
      });
    },

    // ---------------------------------------------------------------- evidence for a development

    /**
     * Records that an article reports on a story, and on a development of it when there is one. The development's outlet count and evidence
     * strength follow: a wire story reprinted by many outlets is one origin, not many.
     */
    attachSource(storyId: string, developmentId: string | null, article: NewsArticle): void {
      const sid = sourceId(article.url);
      relate().transaction((tx) => {
        tx.query('MATCH (s:Source {id: $sid}), (st:Story {id: $story}) MERGE (s)-[:ABOUT]->(st)', { sid, story: `${STORY}${storyId}` });
        if (!developmentId) return null;
        tx.query('MATCH (s:Source {id: $sid}), (d:Development {id: $dev}) MERGE (d)-[:CITED_BY]->(s)', { sid, dev: `${DEV}${developmentId}` });
        const cited = tx.query('MATCH (:Development {id: $dev})-[:CITED_BY]->(s:Source) RETURN s.publisher AS publisher, s.title AS title', { dev: `${DEV}${developmentId}` }).rows;
        const independent = independentSourceCount(cited.map((r) => ({ publisher: (r.publisher as string) || null, title: (r.title as string) || null })));
        tx.query('MATCH (d:Development {id: $dev}) SET d.sourceCount = $n, d.independentSourceCount = $i, d.evidenceTier = $tier', {
          dev: `${DEV}${developmentId}`, n: cited.length, i: independent, tier: evidenceStrength(independent),
        });
        return null;
      });
    },

    /** The articles behind each development, with the outlet and address. */
    sourcesOfDevelopments(ids: string[]): Map<string, SourceRecord[]> {
      const out = new Map<string, SourceRecord[]>();
      if (ids.length === 0) return out;
      const rows = read<{ dev: string; story: string; p: Row }>(
        `MATCH (d:Development)-[:CITED_BY]->(s:Source) WHERE d.id IN $ids
         MATCH (d)-[:PART_OF]->(st:Story)
         RETURN d.id AS dev, st.id AS story, properties(s) AS p ORDER BY s.publishedAt DESC`,
        { ids: ids.map((i) => `${DEV}${i}`) },
      );
      for (const r of rows) {
        const dev = strip(r.dev, DEV);
        const list = out.get(dev) ?? [];
        list.push(toSource(r.p, strip(r.story, STORY), dev));
        out.set(dev, list);
      }
      return out;
    },

    /** Every article about a story, including ones that added nothing new. */
    sourcesOfStory(storyId: string): SourceRecord[] {
      return read<{ dev: string | null; p: Row }>(
        `MATCH (s:Source)-[:ABOUT]->(:Story {id: $sid}) OPTIONAL MATCH (d:Development)-[:CITED_BY]->(s)
         RETURN d.id AS dev, properties(s) AS p ORDER BY s.publishedAt ASC`,
        { sid: `${STORY}${storyId}` },
      ).map((r) => toSource(r.p, storyId, r.dev ? strip(r.dev, DEV) : null));
    },
  };
}

const toSource = (p: Row, storyId: string, developmentId: string | null): SourceRecord => ({
  developmentId,
  storyId,
  url: String(p.url ?? ''),
  title: (p.title as string) || null,
  publisher: (p.publisher as string) || null,
  publishedAt: (p.publishedAt as string) || null,
  imageUrl: (p.imageUrl as string) || null,
});

export type Corpus = ReturnType<typeof createCorpus>;
export const corpus: Corpus = createCorpus();
