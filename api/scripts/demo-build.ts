/**
 * Builds the zero-install demo (demo/): exports the committed graph-store/ to demo/graph.json and copies the Relate WASM engine
 * into demo/vendor/. The page then rebuilds the graph in memory in the browser and runs the Cypher on it; nothing leaves the page.
 *   npm run demo:build     (needs the `relate` CLI on PATH; the committed store is never written)
 *   npm run demo:serve     (http://localhost:8080)
 * Embeddings are left out on purpose: they are only used for free-text search, which needs a model key and is off in the demo.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { useScratchCopy } from './graphStore';

const demo = path.resolve(__dirname, '../../demo');
const copy = useScratchCopy();
const rows = <T>(q: string): T[] =>
  (JSON.parse(execFileSync('relate', ['-d', copy, '--json', '--max-rows', '0', q], { encoding: 'utf8', maxBuffer: 1 << 28 })) as { data: T[] }).data;

type Props = Record<string, unknown>;
const strip = ({ embedding: _embedding, ...rest }: Props): Props => rest;

// Actions are left out: the one in the store was proposed by the system, not taken by a person.
const nodes = rows<{ label: string; p: Props }>('MATCH (n) WHERE NOT n:Action RETURN labels(n)[0] AS label, properties(n) AS p').map((n) => ({ label: n.label, props: strip(n.p) }));
const edges = rows<{ type: string; from: string; to: string; fromId: unknown; toId: unknown; p: Props }>(
  'MATCH (a)-[r]->(b) WHERE NOT a:Action AND NOT b:Action RETURN type(r) AS type, labels(a)[0] AS from, labels(b)[0] AS to, a.id AS fromId, b.id AS toId, properties(r) AS p',
).map((e) => ({ type: e.type, from: e.from, to: e.to, a: e.fromId, b: e.toId, props: e.p }));

const withoutId = nodes.filter((n) => typeof n.props.id !== 'string');
if (withoutId.length) throw new Error(`${withoutId.length} node(s) have no id, the demo cannot link them`);

fs.mkdirSync(path.join(demo, 'vendor'), { recursive: true });
fs.writeFileSync(path.join(demo, 'graph.json'), JSON.stringify({ nodes, edges }));
const pkg = path.resolve(__dirname, '../node_modules/@relate/relate-wasm');
for (const f of ['relate.js', 'relate_bg.wasm', 'LICENSE']) if (fs.existsSync(path.join(pkg, f))) fs.copyFileSync(path.join(pkg, f), path.join(demo, 'vendor', f));
fs.cpSync(path.join(pkg, 'snippets'), path.join(demo, 'vendor', 'snippets'), { recursive: true });
console.log(`demo/graph.json: ${nodes.length} nodes, ${edges.length} relationships`);
