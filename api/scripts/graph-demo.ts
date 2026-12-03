/**
 * Keyless judge demo: serves a throwaway copy of the committed Relate store (../graph-store, which stays untouched) through the real
 * graph router. No Supabase, Gemini or news keys needed. The frontend's /demo page signs in as the owner of one of the
 * store's starter plans through POST /api/demo/session, which exists only in this script.
 */
import crypto from 'crypto';
import { GRAPH_STORE, useScratchCopy } from './graphStore';

// The shared config module validates keys the graph router never uses; placeholders satisfy it. Real values in the environment win.
process.env.AUTH_SECRET ??= crypto.randomBytes(32).toString('hex');
for (const k of ['GEMINI_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) process.env[k] ??= 'graph-demo-unused';
process.env.SUPABASE_URL ??= 'https://graph-demo.invalid';

async function main() {
  const [{ default: express }, { default: cors }, { initRelate }, { default: graphRouter }, { errorHandler, notFound }, { signToken }, { env }] =
    await Promise.all([
      import('express'), import('cors'), import('../src/lib/relate'), import('../src/routes/graph'),
      import('../src/http/middleware'), import('../src/lib/tokens'), import('../src/config/env'),
    ]);

  const source = GRAPH_STORE;
  // A fresh clone cannot be opened read-only, so serve a disposable copy and leave the committed store untouched.
  const store = useScratchCopy();
  const relate = initRelate({ dbPath: store });
  process.on('SIGINT', () => process.exit(0));
  const owner = relate.query<{ owner: string }>('MATCH (f:Founder)-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(:Assumption)<-[t:TESTS]-(:Development) WHERE f.ownerUserId IS NOT NULL RETURN f.ownerUserId AS owner, count(t) AS n ORDER BY n DESC, owner LIMIT 1')[0]?.owner;
  if (!owner) throw new Error('The store has no founder to sign in as. Rebuild it with npm run graph:real.');
  const health = await relate.healthCheck();
  if (!health.ok) throw new Error(`Relate store at ${store} is not healthy: ${health.error}`);

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', mode: 'graph-demo', graph: health }));
  app.post('/api/demo/session', (_req, res) => res.json({ token: signToken(owner, 'session', 3600 * 8, env.AUTH_SECRET) }));
  // The explorer asks for Action Center commitments; the demo has none, and an empty list is the honest answer.
  app.get('/api/commitments', (_req, res) => res.json({ success: true, commitments: [], dueCount: 0 }));
  app.use('/api/graph', graphRouter);
  app.use(notFound);
  app.use(errorHandler);

  const port = Number(process.env.PORT ?? 5000);
  app.listen(port, '127.0.0.1', () => {
    console.log(`Graph demo API on http://127.0.0.1:${port} (copy of ${source}, ${health.nodeCount} nodes, ${health.relationshipCount} relationships)`);
    console.log('Now run "npm run dev" in app/ and open http://localhost:3000/demo');
  });
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
