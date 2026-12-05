// Recreates the two fictional demo accounts (Mery, Joe) with their ambitions and assumptions through the public API, for hosts whose
// filesystem resets on every wake (see docs/DEPLOYMENT.md). Safe to re-run: existing accounts, ambitions and assumptions are kept.
// The persona text mirrors scripts/seed-demo.ts, which builds the full local demo (news, briefings) and needs the news providers.
// Usage: API_URL=http://127.0.0.1:5000/api node scripts/wake-seed.mjs
const BASE = process.env.API_URL || 'http://localhost:5000/api';
const PASSWORD = process.env.DEMO_PASSWORD || 'Gazette-Demo-2026';

const common = { depth: 'Detailed', bidiLang: 'English', reportLang: 'English' };
const PERSONAS = [
  {
    email: 'mery.george@ambitiongazette.demo', fullName: 'Mery George',
    base: { role: 'Founder', activity: 'Founder of SunRoof Labs in Bengaluru, a former energy consultant planning a rooftop solar installation company', geography: 'India', ...common },
    ambitions: [
      { ambition: 'Launch a rooftop solar installation business for small commercial buildings in India', direction: 'Win the first twenty commercial rooftops in Karnataka and Tamil Nadu, then expand', timeline: '2 years', categories: ['Solar energy', 'Energy policy', 'Startup funding'] },
      { ambition: 'Raise a seed round of INR 5 crore for SunRoof Labs', direction: 'Close the round with climate-focused investors in India', timeline: '12 months', categories: ['Startup funding', 'Climate investing'] },
    ],
    assumptions: ['PM Surya Ghar subsidies continue through 2027', 'Import duty on solar modules does not rise sharply', 'Net metering rules stay favourable for commercial buildings'],
  },
  {
    email: 'joe.bradski@ambitiongazette.demo', fullName: 'Joe Bradski',
    base: { role: 'Banking operations manager', activity: 'Nine years in retail banking operations in Mumbai, completing a machine learning certification in the evenings', geography: 'India', ...common },
    ambitions: [
      { ambition: 'Land a product manager role at an AI company within nine months', direction: 'Move from banking operations into AI product management, using fintech as the bridge', timeline: '9 months', categories: ['AI hiring', 'Product management', 'Fintech', 'Tech layoffs'] },
      { ambition: 'Complete an AI and machine learning certification while working full time', direction: 'Finish a recognised programme and a shipped capstone project', timeline: '6 months', categories: ['AI education', 'Certifications'] },
    ],
    assumptions: ['Hiring for AI product roles in India keeps growing', 'Employers accept non-engineers who can show a shipped project', 'Banking and fintech remain a bridge sector into AI product work, not a dead end'],
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, token, body) {
  const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
// Ambition creation calls the model; retry a few times so a rate limit does not leave a demo account without a plan.
async function withRetry(method, path, token, body) {
  let res = await call(method, path, token, body);
  for (let i = 1; i <= 4 && res.status >= 500; i += 1) { await sleep(i * 15_000); res = await call(method, path, token, body); }
  return res;
}

async function waitForApi() {
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(BASE + '/health')).ok) return; } catch { /* not up yet */ }
    await sleep(2000);
  }
  throw new Error('API did not become healthy in 120 s');
}

async function seed(p) {
  const reg = await call('POST', '/auth/register', null, { email: p.email, password: PASSWORD, fullName: p.fullName });
  const session = reg.status === 201 ? reg : await call('POST', '/auth/login', null, { email: p.email, password: PASSWORD });
  const token = session.json.token;
  if (!token) throw new Error(`${p.email}: could not sign in (${session.status})`);
  console.log(`${p.fullName}: account ready`);
  const existing = (await call('GET', '/ambition', token)).json.ambitions ?? [];
  let firstId;
  for (const [i, a] of p.ambitions.entries()) {
    const found = existing.find((x) => x.title === a.ambition);
    if (found) { if (i === 0) firstId = found.id; continue; }
    const created = await withRetry('POST', '/ambition', token, { ...p.base, ...a });
    if (created.status >= 400 || !created.json.ambitionId) { console.warn(`  ambition "${a.ambition}" not created (${created.status}): the model may be unavailable`); continue; }
    if (i === 0) firstId = created.json.ambitionId;
  }
  if (!firstId) return;
  const have = new Set(((await call('GET', `/ambition/${firstId}/assumptions`, token)).json.assumptions ?? []).map((x) => x.statement));
  for (const statement of p.assumptions.filter((s) => !have.has(s))) {
    const res = await withRetry('POST', `/ambition/${firstId}/assumptions`, token, { statement });
    if (res.status >= 400) console.warn(`  assumption not added (${res.status}): ${statement}`);
  }
  console.log(`  profile ready for ${p.fullName}`);
}

(async () => {
  await waitForApi();
  for (const p of PERSONAS) await seed(p);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
