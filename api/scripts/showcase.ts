/**
 * Showcase helper for the two judge accounts (Founder = mery, Switcher = joe), through the running API. Safe to run again.
 *   npm run showcase                  prints what each account sees (verdicts, evidence, suggested next steps) as Markdown
 *   npm run showcase -- --accept      first accepts the model's suggested action for the most pressured assumption of each account (at most one each)
 * Needs the API running (E2E_API_URL, default http://localhost:5000) and the accounts seeded by `npm run seed:demo -- mery` and `-- joe`.
 */
const BASE = process.env.E2E_API_URL ?? 'http://localhost:5000';
const PASSWORD = 'Gazette-Demo-2026';
const ACCOUNTS = [
  { role: 'Founder', email: 'mery.george@ambitiongazette.demo' },
  { role: 'Switcher', email: 'joe.bradski@ambitiongazette.demo' },
] as const;

interface Event { headline: string; firstReported: string; effect: string; outlets: Array<{ publisher: string }>; articles: number }
interface Assumption {
  id: string; statement: string; verdict: string; headline: string; signals: number; events: Event[];
  open: Array<{ id: string; title: string; status: string }>;
  suggestion: { key: string; title: string; whyNow: string; firstStep: string; expectedOutcome: string; dueInDays: number } | null;
}
interface Loop { ambitions: Array<{ id: string; title: string; stageLabel: string; why: string; assumptions: Assumption[] }> }

async function call<T>(method: string, path: string, token: string | null, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as T };
}

const day = (iso: string) => iso.slice(0, 10);

async function main(): Promise<void> {
  const accept = process.argv.includes('--accept');
  for (const account of ACCOUNTS) {
    const session = await call<{ token?: string }>('POST', '/auth/login', null, { email: account.email, password: PASSWORD });
    if (!session.json.token) throw new Error(`Could not sign in ${account.email} (status ${session.status}).`);
    const token = session.json.token;
    let loop = (await call<Loop>('GET', '/graph/action-loop', token)).json;

    if (accept) {
      const all = loop.ambitions.flatMap((g) => g.assumptions);
      const already = all.some((a) => a.open.length > 0);
      const target = all.filter((a) => a.suggestion && (a.verdict === 'under_pressure' || a.verdict === 'mixed')).sort((a, b) => b.signals - a.signals)[0];
      if (!already && target?.suggestion) {
        const r = await call<{ error?: { message?: string } }>('POST', '/graph/action-loop/actions', token, { assumptionId: target.id, key: target.suggestion.key });
        console.error(`${account.role}: accepted "${target.suggestion.title}" -> ${r.status}${r.json.error ? ` (${r.json.error.message})` : ''}`);
        loop = (await call<Loop>('GET', '/graph/action-loop', token)).json;
      } else console.error(`${account.role}: nothing to accept (${already ? 'an action is already open' : 'no pressured assumption with a suggestion'})`);
    }

    console.log(`\n## ${account.role}\n`);
    for (const g of loop.ambitions) {
      console.log(`### ${g.title}\nStage: ${g.stageLabel}. ${g.why}\n`);
      for (const a of g.assumptions) {
        console.log(`- **${a.statement}**: ${a.verdict} (${a.signals} article${a.signals === 1 ? '' : 's'}, ${a.events.length} independent event${a.events.length === 1 ? '' : 's'}). ${a.headline}`);
        for (const e of a.events.slice(0, 3)) console.log(`  - ${e.effect}: ${e.headline} (${day(e.firstReported)}, ${e.outlets.map((o) => o.publisher).slice(0, 3).join(', ')})`);
        for (const o of a.open) console.log(`  - ACTION ${o.status}: ${o.title}`);
        if (a.suggestion) console.log(`  - SUGGESTED (${a.suggestion.dueInDays}d): ${a.suggestion.title}\n    why now: ${a.suggestion.whyNow}\n    first step: ${a.suggestion.firstStep}\n    you get: ${a.suggestion.expectedOutcome}`);
      }
    }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
