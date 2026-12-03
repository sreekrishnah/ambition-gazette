/**
 * Packs the committed graph-store/ directory into one portable Relate file, graph-store.rl, at the repository root.
 *   npm run graph:pack            (needs the `relate` CLI on PATH; the committed store is never written)
 * The directory stays the primary store (the app writes to it); the .rl is the single-file copy for judges, MCP and the CLI:
 *   relate -d graph-store.rl "MATCH (a:Assumption) RETURN a.statement"
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { useScratchCopy } from './graphStore';

const out = path.resolve(__dirname, '../../graph-store.rl');
const copy = useScratchCopy();
const relate = (...args: string[]) => execFileSync('relate', args, { encoding: 'utf8' });

// A fresh clone cannot be opened read-only, so open it once writable (checkpoints the snapshot), then clone.
relate('-d', copy, 'RETURN 1 AS ok');
fs.rmSync(out, { force: true });
relate('clone', copy, out);
const count = (q: string) => Number(JSON.parse(relate('-d', out, '--json', q)).data[0].n);
console.log(`${path.basename(out)}: ${(fs.statSync(out).size / 1024).toFixed(0)} KB, ${count('MATCH (n) RETURN count(n) AS n')} nodes, ${count('MATCH ()-[r]->() RETURN count(r) AS n')} relationships`);
