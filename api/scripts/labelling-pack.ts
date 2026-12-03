/**
 * Writes the BLIND labelling pack for a person who is not an author: real articles from the committed store with no model output shown.
 * Authors must not fill it in; the point is agreement between the model and someone else. The model's answers are read from the store at
 * scoring time (labelling-score.ts), so no answer key is ever committed next to the questions.
 *   npm run eval:labels-pack
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { useScratchCopy } from './graphStore';
import { toCsv } from './csv';
import { closeRelate, getRelate } from '../src/lib/relate';
import { GENERAL_FACTORS } from '../src/services/marketFactors';

const OUT = path.resolve(__dirname, '../eval/labelling');
const FACTOR_ARTICLES = 30;
const VERDICT_PAIRS = 20;
const order = (id: string) => crypto.createHash('sha1').update(id).digest('hex'); // a fixed shuffle: the same pack every time

useScratchCopy();
const relate = getRelate();

const seen = new Set<string>();
const articles = relate.query<{ id: string; h: string; pub: string | null; url: string | null; at: string | null }>(
  `MATCH (d:Development) WHERE d.headline IS NOT NULL AND d.headline <> ''
   OPTIONAL MATCH (d)-[:CITED_BY]->(s:Source) RETURN d.id AS id, d.headline AS h, s.publisher AS pub, s.url AS url, d.publishedAt AS at`
).filter((r) => (seen.has(r.id) ? false : seen.add(r.id))).sort((a, b) => order(a.id).localeCompare(order(b.id))).slice(0, FACTOR_ARTICLES);
fs.writeFileSync(path.join(OUT, 'factors-pack.csv'), toCsv([
  ['article_id', 'headline', 'publisher', 'url', 'published', 'factors (ids separated by ;  or  none  or  other: your words)', 'notes'],
  ...articles.map((a) => [a.id, a.h, a.pub ?? '', a.url ?? '', a.at ?? '', '', '']),
]));

const pairs = relate.query<{ did: string; h: string; aid: string; statement: string; ambition: string }>(
  `MATCH (d:Development)-[:TESTS]->(a:Assumption)<-[:DEPENDS_ON]-(amb:Ambition)
   RETURN d.id AS did, d.headline AS h, a.id AS aid, a.statement AS statement, amb.title AS ambition`
).sort((a, b) => order(a.did + a.aid).localeCompare(order(b.did + b.aid))).slice(0, VERDICT_PAIRS);
fs.writeFileSync(path.join(OUT, 'verdicts-pack.csv'), toCsv([
  ['pair_id', 'headline', 'plan', 'assumption', 'effect (challenges | supports | none)', 'notes'],
  ...pairs.map((p) => [`${p.did}|${p.aid}`, p.h, p.ambition, p.statement, '', '']),
]));

fs.writeFileSync(path.join(OUT, 'factor-list.txt'), GENERAL_FACTORS.map((f) => `${f.id}\t${f.name}`).join('\n') + '\n');
console.log(`Wrote ${articles.length} articles and ${pairs.length} verdict pairs to ${OUT}`);
closeRelate();
